'use strict';

const { StrKey } = require('@stellar/stellar-sdk');
const { ApiError } = require('../errors');
const { getSep10Config } = require('../config/sep10');
const { verifyToken } = require('../utils/jwt');

const MUXED_ID_OFFSET = 32;

const unauthenticated = (message, cause) =>
  new ApiError('UNAUTHENTICATED', message, cause ? { cause } : {});

const bearerToken = (req) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  return scheme === 'Bearer' ? token : undefined;
};

function parseSubject(sub) {
  if (typeof sub !== 'string') return null;

  if (sub.startsWith('M')) {
    if (!StrKey.isValidMed25519PublicKey(sub)) return null;
    const raw = StrKey.decodeMed25519PublicKey(sub);
    return {
      account: StrKey.encodeEd25519PublicKey(raw.subarray(0, MUXED_ID_OFFSET)),
      memo: raw.readBigUInt64BE(MUXED_ID_OFFSET).toString(),
    };
  }

  const [account, memo] = sub.split(':');
  return StrKey.isValidEd25519PublicKey(account) ? { account, memo } : null;
}

function authenticate(req, { required }) {
  const token = bearerToken(req);
  if (!token) {
    if (required) throw unauthenticated('Authentication required');
    return;
  }

  const config = getSep10Config();
  let claims;
  try {
    claims = verifyToken(token);
  } catch (err) {
    throw unauthenticated(
      err.name === 'TokenExpiredError' ? 'Token has expired' : 'Invalid token',
      err,
    );
  }

  const subject =
    config.enabled &&
    claims.iss === config.webAuthEndpoint &&
    claims.home_domain === config.homeDomain &&
    parseSubject(claims.sub);
  if (!subject) throw unauthenticated('Invalid token');

  req.stellarAccount = subject.account;
  req.stellarMemo = subject.memo;
}

const sep10Middleware = (options) => (req, _res, next) => {
  try {
    authenticate(req, options);
    next();
  } catch (err) {
    next(err);
  }
};

const optionalSep10 = () => sep10Middleware({ required: false });
const requireSep10 = () => sep10Middleware({ required: true });

module.exports = { optionalSep10, requireSep10 };
