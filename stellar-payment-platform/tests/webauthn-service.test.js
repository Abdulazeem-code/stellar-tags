const crypto = require('crypto');

const mockDb = { credentials: [], challenges: [] };

jest.mock('../src/logger', () => ({
  logger: { info: jest.fn(), error: jest.fn(), warn: jest.fn() },
}));
jest.mock('../prismaClient', () => ({
  prisma: {
    webAuthnCredential: {
      findMany: jest.fn(async ({ where }) => mockDb.credentials.filter((c) => c.userId === where.userId)),
      findUnique: jest.fn(async ({ where }) =>
        mockDb.credentials.find((c) => c.credentialId === where.credentialId) || null),
      create: jest.fn(async ({ data }) => {
        const row = { id: `cred-${mockDb.credentials.length}`, ...data };
        mockDb.credentials.push(row);
        return row;
      }),
      update: jest.fn(async ({ where, data }) =>
        Object.assign(mockDb.credentials.find((c) => c.id === where.id), data)),
    },
    webAuthnChallenge: {
      create: jest.fn(async ({ data }) => {
        const row = { id: `chal-${mockDb.challenges.length}`, used: false, ...data };
        mockDb.challenges.push(row);
        return row;
      }),
      findFirst: jest.fn(async ({ where }) =>
        mockDb.challenges.find((c) => c.challenge === where.challenge && c.type === where.type && !c.used) || null),
      update: jest.fn(async ({ where, data }) =>
        Object.assign(mockDb.challenges.find((c) => c.id === where.id), data)),
    },
  },
}));

const service = require('../src/services/webauthnService');

const ORIGIN = 'http://localhost:5001';
const USER = 'alice@example.com';
const b64u = (value) => Buffer.from(value).toString('base64url');
const sha256 = (value) => crypto.createHash('sha256').update(value).digest();

// Minimal CBOR encoder: only the types an attestation object and COSE key use.
function cbor(value) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 0xff]);
  };
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)]);
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value]);
  return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])]);
}

// Software passkey (ES256, "none" attestation).
function createAuthenticator() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const credentialId = crypto.randomBytes(32);
  const id = b64u(credentialId);
  const USER_PRESENT_AND_VERIFIED = 0x05;
  const ATTESTED_DATA = 0x40;

  const authData = (flags, counter, extra = Buffer.alloc(0)) => {
    const count = Buffer.alloc(4);
    count.writeUInt32BE(counter);
    return Buffer.concat([sha256('localhost'), Buffer.from([flags]), count, extra]);
  };
  const clientData = (type, challenge) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));

  return {
    id,
    register(challenge) {
      const cose = cbor(new Map([
        [1, 2], [3, -7], [-1, 1],
        [-2, Buffer.from(jwk.x, 'base64url')],
        [-3, Buffer.from(jwk.y, 'base64url')],
      ]));
      const attested = Buffer.concat([Buffer.alloc(16), Buffer.from([0, credentialId.length]), credentialId, cose]);
      const attestationObject = cbor(new Map([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData(USER_PRESENT_AND_VERIFIED | ATTESTED_DATA, 0, attested)],
      ]));
      return {
        id,
        rawId: id,
        type: 'public-key',
        clientExtensionResults: {},
        response: {
          challenge,
          clientDataJSON: b64u(clientData('webauthn.create', challenge)),
          attestationObject: b64u(attestationObject),
          transports: ['internal'],
        },
      };
    },
    authenticate(challenge, counter, key = privateKey) {
      const data = authData(USER_PRESENT_AND_VERIFIED, counter);
      const client = clientData('webauthn.get', challenge);
      return {
        id,
        rawId: id,
        type: 'public-key',
        challenge,
        clientExtensionResults: {},
        response: {
          authenticatorData: b64u(data),
          clientDataJSON: b64u(client),
          signature: b64u(crypto.sign('sha256', Buffer.concat([data, sha256(client)]), key)),
        },
      };
    },
  };
}

async function registerPasskey() {
  const passkey = createAuthenticator();
  const options = await service.generateRegistrationChallenge(USER, 'alice');
  const result = await service.verifyRegistration(USER, passkey.register(options.challenge));
  return { passkey, options, result };
}

describe('webauthnService', () => {
  beforeEach(() => {
    mockDb.credentials.length = 0;
    mockDb.challenges.length = 0;
  });

  it('registers a passkey and stores its id and public key', async () => {
    const { passkey, options, result } = await registerPasskey();

    expect(Buffer.from(options.user.id, 'base64url').toString()).toBe(USER);
    expect(result).toMatchObject({ verified: true, credentialId: passkey.id });
    expect(mockDb.credentials[0]).toMatchObject({ credentialId: passkey.id, counter: 0n, transports: ['internal'] });
    expect(mockDb.challenges[0].used).toBe(true);
  });

  it('logs in with a registered passkey and advances the counter', async () => {
    const { passkey } = await registerPasskey();
    const options = await service.generateAuthenticationChallenge(USER);

    expect(options.allowCredentials).toEqual([expect.objectContaining({ id: passkey.id, type: 'public-key' })]);
    const result = await service.verifyAuthentication(passkey.authenticate(options.challenge, 1));
    expect(result).toMatchObject({ verified: true, userId: USER, credentialId: passkey.id });
    expect(mockDb.credentials[0].counter).toBe(1n);
  });

  it('excludes existing passkeys from a new registration', async () => {
    const { passkey } = await registerPasskey();
    const options = await service.generateRegistrationChallenge(USER, 'alice');

    expect(options.excludeCredentials).toEqual([expect.objectContaining({ id: passkey.id })]);
  });

  it('rejects a login signed by a different key', async () => {
    const { passkey } = await registerPasskey();
    const options = await service.generateAuthenticationChallenge(USER);
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });

    await expect(service.verifyAuthentication(passkey.authenticate(options.challenge, 1, privateKey)))
      .rejects.toThrow('Authentication verification failed');
    expect(mockDb.credentials[0].counter).toBe(0n);
  });
});
