'use strict';

const crypto = require('crypto');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
process.env.JWT_PRIVATE_KEY = privateKey;
process.env.JWT_PUBLIC_KEY = publicKey;

const OWNER = `G${'A'.repeat(55)}`;
const OTHER = `G${'B'.repeat(55)}`;
const NEW_ADDRESS = `G${'C'.repeat(55)}`;
const MUXED = `M${'A'.repeat(55)}`;
const ISSUER = 'https://auth.example.com/auth';
const HOME_DOMAIN = 'example.com';

jest.mock('../src/logger', () => ({ logger: require('pino')({ level: 'silent' }) }));

jest.mock('@stellar/stellar-sdk', () => ({
  Keypair: { fromPublicKey: jest.fn(() => ({})) },
  StrKey: {
    isValidEd25519PublicKey: (v) => typeof v === 'string' && /^G[A-Z0-9]{55}$/.test(v),
    isValidMed25519PublicKey: (v) => typeof v === 'string' && /^M[A-Z0-9]{55}$/.test(v),
    decodeMed25519PublicKey: () => {
      const raw = Buffer.alloc(40);
      raw.writeBigUInt64BE(42n, 32);
      return raw;
    },
    encodeEd25519PublicKey: () => `G${'A'.repeat(55)}`,
  },
}));

jest.mock('../src/config/sep10', () => ({
  getSep10Config: () => ({
    enabled: true,
    webAuthEndpoint: 'https://auth.example.com/auth',
    homeDomain: 'example.com',
  }),
}));

jest.mock('../prismaClient', () => ({
  prisma: {
    user: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    webhook: { findMany: jest.fn() },
    activityLog: { count: jest.fn(), findMany: jest.fn() },
  },
  isPrismaConnectionError: () => false,
}));

jest.mock('../src/services/signedMessage', () => ({ verifySignedMessage: jest.fn(() => true) }));
jest.mock('../src/multisigner-verifier', () => ({
  verifyMultiSignerThreshold: jest.fn(() => ({ success: true })),
}));
jest.mock('../src/db', () => ({ poolGet: jest.fn() }));
jest.mock('../src/cache', () => ({ lookupCached: jest.fn(), invalidateFederationCache: jest.fn() }));

const request = require('supertest');
const express = require('express');
const { prisma } = require('../prismaClient');
const { signToken } = require('../src/utils/jwt');
const { buildErrorHandler } = require('../src/middleware/errorHandler');
const userRoutes = require('../src/routes/v1/userRoutes');
const webhookRoutes = require('../src/routes/v1/webhookRoutes');

const app = express();
app.use(express.json());
app.use('/', userRoutes);
app.use('/', webhookRoutes(null));
app.use(buildErrorHandler(() => false));

const USERNAME = 'ada*localhost';
const sep10Token = (sub, { claims, ...options } = {}) =>
  signToken({ sub, iss: ISSUER, home_domain: HOME_DOMAIN, ...claims }, options);

const ROUTES = {
  activity: {
    send: (req) => request(app).get(`/users/${USERNAME}/activity`).set(req),
    legacy: (r) => r.set('X-Stellar-Signature', 'sig').set('X-Stellar-Signer', OWNER),
    ok: 200,
  },
  unregister: {
    send: (req) => request(app).delete(`/register/${USERNAME}`).set(req),
    legacy: (r) => r.set('X-Stellar-Signature', 'sig').set('X-Stellar-Signer', OWNER),
    ok: 200,
  },
  transfer: {
    send: (req) =>
      request(app)
        .post(`/users/${USERNAME}/transfer`)
        .set(req)
        .send({ oldAddress: OWNER, newAddress: NEW_ADDRESS, newSignature: 'new', ...req.body }),
    legacy: (r) => r.send({ oldSignature: 'old' }),
    ok: 200,
  },
  'POST /webhooks': {
    send: (req) =>
      request(app).post('/webhooks').set(req).send({ username: USERNAME, url: 'https://hook.test/x' }),
    legacy: (r) => r.send({ signature: 'sig', signerAddress: OWNER }),
    ok: 201,
  },
  'GET /webhooks': {
    send: (req) => request(app).get('/webhooks').set(req).send({ username: USERNAME }),
    legacy: (r) => r.send({ username: USERNAME, signature: 'sig', signerAddress: OWNER }),
    ok: 200,
  },
  'DELETE /webhooks/:id': {
    send: (req) => request(app).delete('/webhooks/abc').set(req).send({ username: USERNAME }),
    legacy: (r) => r.send({ username: USERNAME, signature: 'sig', signerAddress: OWNER }),
    ok: 200,
  },
};

const withBearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeEach(() => {
  jest.clearAllMocks();
  const row = { username: USERNAME, address: OWNER, deletedAt: null };
  prisma.user.findFirst.mockResolvedValue(row);
  prisma.user.findUnique.mockResolvedValue(row);
  prisma.user.update.mockResolvedValue({ username: USERNAME, address: NEW_ADDRESS });
  prisma.webhook.findMany.mockResolvedValue([]);
  prisma.webhook.create = jest.fn(async ({ data }) => data);
  prisma.webhook.deleteMany = jest.fn(async () => ({ count: 1 }));
  prisma.activityLog.count.mockResolvedValue(0);
  prisma.activityLog.findMany.mockResolvedValue([]);
});

describe.each(Object.entries(ROUTES))('%s', (name, route) => {
  const call = (headers = {}) => route.send(headers);

  test('allows a SEP-10 token for the owner', async () => {
    const res = await call(withBearer(sep10Token(OWNER)));
    expect(res.status).toBe(route.ok);
  });

  test('allows a SEP-10 token with a memo or muxed subject', async () => {
    expect((await call(withBearer(sep10Token(`${OWNER}:123`)))).status).toBe(route.ok);
    expect((await call(withBearer(sep10Token(MUXED)))).status).toBe(route.ok);
  });

  test('rejects a SEP-10 token for a different account', async () => {
    const res = await call(withBearer(sep10Token(OTHER)));
    expect(res.status).toBe(403);
  });

  test('rejects an expired token', async () => {
    const res = await call(withBearer(sep10Token(OWNER, { expiresIn: -10 })));
    expect(res.status).toBe(401);
  });

  test('rejects an email-flow token', async () => {
    const token = signToken({ sub: 'ada@example.com', email: 'ada@example.com' });
    const res = await call(withBearer(token));
    expect(res.status).toBe(401);
  });

  test.each([
    ['issuer', { iss: 'https://evil.example/auth' }],
    ['home domain', { home_domain: 'evil.example' }],
  ])('rejects a token with the wrong %s', async (_label, claims) => {
    const res = await call(withBearer(sep10Token(OWNER, { claims })));
    expect(res.status).toBe(401);
  });

  test('rejects a malformed token', async () => {
    expect((await call(withBearer('not-a-jwt'))).status).toBe(401);
  });

  test('still accepts the legacy signature headers', async () => {
    const pending = route.send({});
    const res = await route.legacy(pending);
    expect(res.status).toBe(route.ok);
  });

  test('still requires credentials when no token is sent', async () => {
    const res = await call();
    expect([400, 401]).toContain(res.status);
  });
});
