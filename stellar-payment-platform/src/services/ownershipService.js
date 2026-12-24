'use strict';

/**
 * Proves that a caller controls the Stellar account behind a username.
 *
 * The caller signs `${operation}:${username}` with the account key. Either a
 * Freighter-style signed message or a multi-signer threshold is accepted, the
 * same two paths the webhook endpoints have always used. Extracted here so the
 * webhook routes and the activity endpoint share one implementation.
 */

const { Keypair, StrKey } = require('@stellar/stellar-sdk');
const { verifySignedMessage } = require('./signedMessage');
const { prisma } = require('../../prismaClient');
const { verifyMultiSignerThreshold } = require('../multisigner-verifier');
const { poolGet } = require('../db');
const { normalizeNameTag, shouldFallbackToLocalRegistry } = require('../utils');

const httpError = (message, statusCode) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
};

const verifyFreighterSignedMessage = ({ message, signature, signerAddress, publicKey }) => {
  const claimedSigner = signerAddress || publicKey;

  if (!StrKey.isValidEd25519PublicKey(claimedSigner)) {
    throw httpError('Invalid signer address format.', 400);
  }

  const keypair = Keypair.fromPublicKey(claimedSigner);

  // Same wallet formats as registration (see signedMessage.js).
  if (!verifySignedMessage(keypair, message, signature)) {
    throw httpError('Signature verification failed.', 401);
  }

  if (claimedSigner !== publicKey) {
    throw httpError('Signer address does not match the registered account.', 401);
  }

  return claimedSigner;
};

const assertAccountOwns = (userRecord, stellarAccount) => {
  if (userRecord.address !== stellarAccount) {
    throw httpError('Authenticated account does not own this username.', 403);
  }
};

const findUserRecord = async (username) => {
  try {
    // A soft-deleted account must not authenticate, so the lookup is scoped to
    // live rows (the legacy pool fallback below applies the same predicate).
    return await prisma.user.findFirst({
      where: { username, deletedAt: null },
      select: { username: true, address: true },
    });
  } catch (err) {
    if (!shouldFallbackToLocalRegistry(err)) throw err;
    const localRow = await poolGet(
      'SELECT username, address FROM username_registry WHERE username = $1 AND deleted_at IS NULL LIMIT 1',
      [username],
    );
    return localRow ? { username: localRow.username, address: localRow.address } : null;
  }
};

/**
 * @param {object} params
 * @param {boolean} [params.allowPublicKeySignature=true] accept a bare signer
 *   public key as the "signature" (multi-signer threshold path). That path only
 *   checks the key is a signer on the account; it proves nothing cryptographically,
 *   and account public keys are public. Pass false for destructive operations so
 *   only a real signed message is accepted.
 * @param {string} [params.stellarAccount] G... address from a verified SEP-10
 *   token; when set it replaces the signature check.
 * @returns {Promise<{username: string, address: string}>} the authenticated user
 * @throws {Error} with `statusCode` set on any failure
 */
const authenticateUsernameOwner = async ({
  username: rawUsername,
  signature: rawSignature,
  signerAddress: rawSignerAddress,
  operation = 'webhook',
  allowPublicKeySignature = true,
  stellarAccount,
}) => {
  const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
  const signature = typeof rawSignature === 'string' ? rawSignature.trim() : '';
  const signerAddress =
    typeof rawSignerAddress === 'string' ? rawSignerAddress.trim() : undefined;

  if (!username) throw httpError('Missing required field: username.', 400);
  if (!signature && !stellarAccount) throw httpError('Missing required field: signature.', 400);

  const normalizedUsername = normalizeNameTag(username).toLowerCase();
  const userRecord = await findUserRecord(normalizedUsername);

  if (!userRecord) throw httpError('Username not registered.', 404);

  if (stellarAccount) {
    assertAccountOwns(userRecord, stellarAccount);
    return userRecord;
  }

  const message = `${operation}:${normalizedUsername}`;

  if (allowPublicKeySignature && StrKey.isValidEd25519PublicKey(signature) && !signerAddress) {
    const verificationResult = await verifyMultiSignerThreshold(
      userRecord.address,
      [signature],
      { operationType: 'management' },
    );
    if (!verificationResult.success) {
      throw httpError(verificationResult.errorMessage || 'Signature verification failed', 401);
    }
  } else {
    verifyFreighterSignedMessage({
      message,
      signature,
      signerAddress,
      publicKey: userRecord.address,
    });
  }

  return userRecord;
};

module.exports = {
  authenticateUsernameOwner,
  assertAccountOwns,
  verifyFreighterSignedMessage,
};
