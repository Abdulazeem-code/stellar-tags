const express = require('express');
const xss = require('xss');
const { StrKey } = require('@stellar/stellar-sdk');
const { prisma, isPrismaConnectionError } = require('../../../prismaClient');
const { getBalances } = require('../../services/ledgerService');
const { verifyMultiSignerThreshold } = require('../../multisigner-verifier');
const { logger } = require('../../logger');
const { transferAccount } = require('../../services/registrationService');
const { lookupCached, invalidateFederationCache } = require('../../cache');
const {
  paginatedResponse,
  parsePagination,
  parseCursorQuery,
  keysetWhereDesc,
  paginateByKeyset,
  cursorPaginatedResponse,
} = require('../../pagination');
const { authenticateUsernameOwner } = require('../../services/ownershipService');
const { listActivity, serializeActivity, ACTIVITY_ACTIONS, recordActivity } = require('../../services/activityService');
const { asyncHandler } = require('../../middleware/asyncHandler');
const {
  normalizeNameTag,
  validateMemo,
  RESERVED_NAMES,
  RESERVED_USERNAMES,
  MAX_USERNAMES_PER_ADDRESS,
  PRIMARY_USERNAME_ORDER,
} = require('../../utils');
const Filter = require('bad-words');
const profanityFilter = new Filter();
const { verifyFreighterRegistrationSignature } = require('../../services/signatureService');
const { validateSchema } = require('../../middleware/validateSchema');
const { ApiError } = require('../../errors');
const { requireJson } = require('../../middleware/requireJson');
const {
  registerBodySchema,
  lookupQuerySchema,
  usersQuerySchema,
  activityQuerySchema,
} = require('../../schemas');
const { optionalSep10 } = require('../../middleware/sep10Auth');
const { createSignatureRateLimiter } = require('../../middleware/signatureRateLimit');
const { idempotencyMiddleware } = require('../../../middleware/idempotency');

const buildUserSearchWhere = (search) => {
  if (!search) return {};
  return {
    deletedAt: null,
    OR: [
      { username: { contains: search, mode: 'insensitive' } },
      { address: { contains: search, mode: 'insensitive' } },
    ],
  };
};

const serializeUser = (user, balances = {}) => ({
  username: user.username,
  address: user.address,
  created_at: user.createdAt ? user.createdAt.toISOString() : undefined,
  balances,
});

function createUserRouter(redisClient) {
  const router = express.Router();
  const signatureRateLimiter = createSignatureRateLimiter(redisClient);
  const idempotency = idempotencyMiddleware(redisClient);

router.post('/register', signatureRateLimiter, idempotency, requireJson, validateSchema({ body: registerBodySchema }), asyncHandler(async (req, res, next) => {
  const safeUsername = xss(req.body.username);
  const username = normalizeNameTag(safeUsername);
  const { address, memo_type: memoType, memo, signature = '', signerAddress = '' } = req.body;

  if (address.toUpperCase().startsWith('S')) {
    return next(
      new ApiError(
        'INVALID_INPUT',
        'Never share your Secret Key. Please register using your Public Key (starts with G).',
      ),
    );
  }

  const usernameLocalPart = username.includes('*') ? username.split('*')[0] : username;

  if (profanityFilter.isProfane(usernameLocalPart)) {
    return next(new ApiError('INVALID_INPUT', 'Username contains restricted words'));
  }

  if (!StrKey.isValidEd25519PublicKey(address)) {
    const error = new Error('Invalid Stellar Public Key format.');
    error.statusCode = 400;
    return next(error);
  }

  const memoError = validateMemo(memoType, memo);
  if (memoError) {
    return next(new ApiError('INVALID_INPUT', memoError));
  }

  const normalizedUsername = username.toLowerCase();
  
  const normalizedLocalPart = normalizedUsername.includes('*') ? normalizedUsername.split('*')[0] : normalizedUsername;
  if (RESERVED_USERNAMES.includes(normalizedLocalPart)) {
    return res.status(403).json({ error: "Username is reserved." });
  }

  if (RESERVED_NAMES.includes(normalizedUsername)) {
    return next(new ApiError('FORBIDDEN', 'This username is reserved and cannot be registered.'));
  }

  try {
    let usernameCount = await prisma.user.count({
      where: { address, deletedAt: null },
    });

    if (usernameCount >= MAX_USERNAMES_PER_ADDRESS) {
      return next(
        new ApiError(
          'CONFLICT',
          `This address already has the maximum of ${MAX_USERNAMES_PER_ADDRESS} federation usernames.`,
        ),
      );
    }
    const isPrimary = usernameCount === 0;

    let verificationResult = null;
    if (signature) {
      const isLegacyPublicKeyFlow =
        StrKey.isValidEd25519PublicKey(signature) && !signerAddress;

      if (isLegacyPublicKeyFlow) {
        verificationResult = await verifyMultiSignerThreshold(address, [signature], {
          operationType: 'management',
        });

        if (!verificationResult.success) {
          const verificationError = new Error(
            verificationResult.errorMessage || 'Signature verification failed'
          );
          verificationError.statusCode = 401;
          throw verificationError;
        }
      } else {
        const claimedSigner = verifyFreighterRegistrationSignature({
          username: req.body.username,
          address: req.body.address,
          signature,
          signerAddress,
        });

        verificationResult = {
          success: true,
          accountId: claimedSigner,
          operationType: 'message',
          requiredThreshold: 1,
          totalWeight: 1,
          signatureCount: 1,
          uniqueSignerCount: 1,
          signatures: [
            {
              publicKey: claimedSigner,
              weight: 1,
              isValid: true,
            },
          ],
          thresholds: {
            low_threshold: 1,
            med_threshold: 1,
            high_threshold: 1,
          },
          signerCount: 1,
          errorMessage: null,
        };
      }
    }

    await prisma.user.create({
      data: {
        username: normalizedUsername,
        address,
        isPrimary,
        ...(memoType && { memoType, memo }),
      },
    });
    // Invalidate any stale federation cache entries for this username/address
    invalidateFederationCache(normalizedUsername, address);

    await recordActivity(prisma, {
      username: normalizedUsername,
      action: ACTIVITY_ACTIONS.USER_REGISTERED,
      metadata: {
        address,
        is_primary: isPrimary,
        ...(memoType && { memo_type: memoType }),
      },
      req,
    });

    return res.status(201).json({
      ok: true,
      username: normalizedUsername,
      address,
      is_primary: isPrimary,
      // normalizeNameTag already appended the domain, so the stored username is
      // the full federation address.
      federation_address: normalizedUsername,
      ...(verificationResult && {
        verification: {
          accountId: verificationResult.accountId,
          signerCount: verificationResult.signerCount,
          thresholdMet: verificationResult.success,
          requiredThreshold: verificationResult.requiredThreshold,
          providedWeight: verificationResult.totalWeight,
        },
      }),
      ...(memoType && { memo_type: memoType, memo }),
    });

  } catch (error) {
    if (
      error.code === '23505' ||
      error.code === 'P2002' ||
      (error.message && error.message.includes('UNIQUE'))
    ) {
      return next(
        new ApiError(
          'CONFLICT',
          'Username is already taken. Please choose another.',
        ),
      );
    }

    if (error.message && error.message.includes('Account not found')) {
      const notFoundError = new Error(
        `Account not found on Horizon: ${address}`,
      );
      notFoundError.statusCode = 404;
      return next(notFoundError);
    }

    if (
      error instanceof ApiError ||
      (error.statusCode && error.statusCode < 500) ||
      isPrismaConnectionError(error)
    ) {
      return next(error);
    }

    logger.error({ err: error.message }, 'Registration error:');
    const registrationError = new Error(
      `Registration verification failed: ${error.message}`,
      { cause: error },
    );
    registrationError.code = error.code;
    registrationError.statusCode = 500;
    return next(registrationError);
  }
}));

router.post('/users/:username/transfer', optionalSep10(), async (req, res, next) => {
  if (!req.is('application/json')) {
    return res.status(415).json({ error: "Unsupported Media Type. Please send application/json" });
  }

  const { username } = req.params;
  const { oldAddress, newAddress, oldSignature, newSignature } = req.body;

  try {
    const normalizedUsername = typeof username === 'string' ? username.toLowerCase().trim() : '';
    const updatedUser = await transferAccount(
      normalizedUsername,
      oldAddress,
      newAddress,
      oldSignature,
      newSignature,
      req.stellarAccount,
    );

    return res.status(200).json({
      ok: true,
      message: 'Account transferred successfully',
      username: updatedUser.username,
      new_address: updatedUser.address,
    });
  } catch (error) {
    const status = error.statusCode || 500;
    return res.status(status).json({ error: error.message || 'Transfer failed' });
  }
});

router.all('/register', (req, res, next) => next(new ApiError('METHOD_NOT_ALLOWED')));

// #18 — Soft-delete endpoint. Sets deleted_at to now() instead of running a
// hard DELETE so the row is preserved for historical auditing.
//
// The caller must prove they own the account behind the username by signing
// `unregister:<username*domain>` with its key (SEP-53 signed message), sent as
// `X-Stellar-Signature` / `X-Stellar-Signer` headers or `signature` /
// `signerAddress` in the JSON body. A bare public key is not accepted.
router.delete('/register/:username', optionalSep10(), signatureRateLimiter, asyncHandler(async (req, res, next) => {
  const username = normalizeNameTag(
    typeof req.params.username === 'string' ? req.params.username.trim() : '',
  ).toLowerCase();

  if (!username) {
    const error = new Error('Missing username parameter');
    error.statusCode = 400;
    return next(error);
  }

  const signature = req.get('x-stellar-signature') || req.body?.signature;
  const signerAddress = req.get('x-stellar-signer') || req.body?.signerAddress;

  try {
    const existing = await prisma.user.findFirst({
      where: { username, deletedAt: null },
    });

    if (!existing) {
      const notFoundError = new Error('Username not found or already deleted');
      notFoundError.statusCode = 404;
      return next(notFoundError);
    }

    if (!req.stellarAccount && (!signature || typeof signature !== 'string')) {
      return next(new ApiError(
        'UNAUTHENTICATED',
        `Sign "unregister:${username}" with the account key and send it as X-Stellar-Signature.`,
      ));
    }

    try {
      await authenticateUsernameOwner({
        username,
        signature,
        signerAddress,
        operation: 'unregister',
        allowPublicKeySignature: false,
        stellarAccount: req.stellarAccount,
      });
    } catch (authError) {
      if (authError.statusCode && authError.statusCode < 500) return next(authError);
      return next(new ApiError('UNAUTHENTICATED', 'Signature verification failed.', { cause: authError }));
    }

    await prisma.user.update({
      where: { username },
      data: { deletedAt: new Date() },
    });
    
    // Invalidate any stale federation cache entries
    invalidateFederationCache(username, existing.address);

    return res.status(200).json({ ok: true, username, deleted: true });
  } catch (error) {
    logger.error('Failed to unregister account:', error);
    const dbError = new Error('Failed to unregister account', { cause: error });
    dbError.statusCode = 500;
    return next(dbError);
  }
}));

router.get('/lookup', validateSchema({ query: lookupQuerySchema }), asyncHandler(async (req, res, next) => {
  const { address = '', search = '' } = req.query;

  if (address) {
    try {
      const result = await lookupCached(address, async () => {
        let row = await prisma.user.findFirst({
          where: { address, deletedAt: null },
          select: { username: true },
          orderBy: PRIMARY_USERNAME_ORDER,
        });
        if (!row) return null;
        const balances = await getBalances(row.username);
        return { username: row.username, address, balances };
      });

      if (!result) {
        const notFoundError = new Error('Username not found for this address');
        notFoundError.statusCode = 404;
        return next(notFoundError);
      }

      return res.json(result);
    } catch (error) {
      const dbError = new Error('Database lookup failed', { cause: error });
      dbError.statusCode = 500;
      return next(dbError);
    }
  }

  const { limit: cursorLimit, cursor, invalid: invalidCursor } = parseCursorQuery(req.query);
  const { page, limit, skip } = parsePagination(req.query);
  if (invalidCursor) {
    return next(new ApiError('INVALID_INPUT', 'Invalid cursor parameter'));
  }
  const where = buildUserSearchWhere(search);

  try {
    if (cursor) {
      // Keyset mode: seek straight past the cursor row instead of skipping
      // every preceding row, so deep pages cost the same as page one.
      const candidates = await prisma.user.findMany({
        where: { AND: [where, keysetWhereDesc(cursor)] },
        orderBy: [
          { createdAt: 'desc' },
          { username: 'desc' },
        ],
        take: cursorLimit + 1,
      });
      const { rows, hasMore, nextCursor } = paginateByKeyset(candidates, cursorLimit);
      const data = await Promise.all(rows.map(async (user) => {
        const balances = await getBalances(user.username);
        return {
          username: user.username,
          address: user.address,
          created_at: user.createdAt.toISOString(),
          balances,
        };
      }));
      return res.json(cursorPaginatedResponse(data, { limit: cursorLimit, nextCursor, hasMore }));
    }

    const [totalCount, rows] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: [
          { createdAt: 'desc' },
          { username: 'desc' },
        ],
        skip,
        take: limit,
      }),
    ]);

    const totalPages = Math.ceil(totalCount / limit);
    const data = await Promise.all(rows.map(async (user) => {
      const balances = await getBalances(user.username);
      return {
        username: user.username,
        address: user.address,
        created_at: user.createdAt.toISOString(),
        balances,
      };
    }));

    return res.json(paginatedResponse(data, totalCount, { page, limit }));
  } catch (error) {
    return next(error);
  }
}));

router.get('/users', validateSchema({ query: usersQuerySchema }), asyncHandler(async (req, res, next) => {
  const { limit: cursorLimit, cursor, invalid: invalidCursor } = parseCursorQuery(req.query);
  const { page, limit, skip } = parsePagination(req.query);
  if (invalidCursor) {
    return next(new ApiError('INVALID_INPUT', 'Invalid cursor parameter'));
  }
  const search = req.query.search ?? null;
  const where = search ? buildUserSearchWhere(search) : { deletedAt: null };

  try {
    if (cursor) {
      // Keyset mode: seek straight past the cursor row instead of skipping
      // every preceding row, so deep pages cost the same as page one.
      const candidates = await prisma.user.findMany({
        where: { AND: [where, keysetWhereDesc(cursor)] },
        orderBy: [
          { createdAt: 'desc' },
          { username: 'desc' },
        ],
        take: cursorLimit + 1,
      });
      const { rows, hasMore, nextCursor } = paginateByKeyset(candidates, cursorLimit);
      const data = await Promise.all(rows.map(async (user) => {
        const balances = await getBalances(user.username);
        return {
          username: user.username,
          address: user.address,
          created_at: user.createdAt ? user.createdAt.toISOString() : undefined,
          balances,
        };
      }));
      return res.json(cursorPaginatedResponse(data, { limit: cursorLimit, nextCursor, hasMore }));
    }

    const [totalCount, rows] = await prisma.$transaction([
      prisma.user.count({ where }),
      prisma.user.findMany({
        where,
        orderBy: [
          { createdAt: 'desc' },
          { username: 'desc' },
        ],
        skip,
        take: limit,
      }),
    ]);

    const totalPages = Math.ceil(totalCount / limit);
    const data = await Promise.all(rows.map(async (user) => {
      const balances = await getBalances(user.username);
      return {
        username: user.username,
        address: user.address,
        created_at: user.createdAt ? user.createdAt.toISOString() : undefined,
        balances,
      };
    }));

    res.json({
      data,
      meta: {
        total: totalCount,
        totalCount,
        page,
        currentPage: page,
        limit,
        totalPages,
      },
      totalCount,
      totalPages,
      currentPage: page,
    });
  } catch (error) {
    return next(error);
  }
}));



router.get(
  '/users/:username/activity',
  optionalSep10(),
  validateSchema({ query: activityQuerySchema }),
  asyncHandler(async (req, res, next) => {
    const rawUsername = typeof req.params.username === 'string' ? req.params.username : '';
    const username = normalizeNameTag(rawUsername);
    if (!username) {
      return next(new ApiError('INVALID_INPUT', 'Missing username parameter'));
    }

    let user;
    try {
      const signature = req.headers['x-stellar-signature'] || req.body?.signature;
      const signerAddress = req.headers['x-stellar-signer'] || req.body?.signerAddress;
      
      user = await authenticateUsernameOwner({
        username,
        signature,
        signerAddress,
        operation: 'activity',
        stellarAccount: req.stellarAccount,
      });
    } catch (err) {
      if (err.statusCode) return next(err);
      const e = new Error(err.message || 'Failed to authenticate');
      e.statusCode = 401;
      return next(e);
    }

    const { page, limit, skip } = parsePagination(req.query);
    const range = req.query.startDate || req.query.endDate ? {
      ...(req.query.startDate && { gte: new Date(req.query.startDate) }),
      ...(req.query.endDate && { lte: new Date(req.query.endDate) }),
    } : null;
    
    if (range && (
      (range.gte && isNaN(range.gte.getTime())) || 
      (range.lte && isNaN(range.lte.getTime())) ||
      (range.gte && range.lte && range.gte > range.lte)
    )) {
       const e = new Error('Invalid date range');
       e.statusCode = 400;
       return next(e);
    }

    try {
      const { rows, total } = await listActivity(prisma, {
        username: user.username,
        page,
        limit,
        range,
      });

      return res.status(200).json(
        paginatedResponse(rows.map(serializeActivity), total, { page, limit }),
      );
    } catch (err) {
      logger.error('[activity] error listing activity:', err);
      const e = new Error('Failed to load activity');
      e.statusCode = 500;
      return next(e);
    }
  }),
);

  return router;
}

const defaultRouter = createUserRouter(null);

function exportWrapper(arg) {
  if (arg && (arg.isOpen !== undefined || typeof arg.get === 'function' || typeof arg === 'object')) {
    return createUserRouter(arg);
  }
  return defaultRouter;
}

Object.setPrototypeOf(exportWrapper, defaultRouter);
Object.assign(exportWrapper, defaultRouter);

module.exports = new Proxy(exportWrapper, {
  get(target, prop) {
    if (prop in target) return target[prop];
    return defaultRouter[prop];
  },
  apply(target, thisArg, argArray) {
    if (argArray.length >= 2 && typeof argArray[1]?.send === 'function') {
      return defaultRouter(...argArray);
    }
    return target(...argArray);
  },
});
