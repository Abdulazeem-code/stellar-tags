'use strict';

const dns = require('dns');
const { createTomlServer } = require('./helpers/tomlServer');

const mockToml = createTomlServer();
jest.mock('https', () => ({ get: (...args) => mockToml.get(...args) }));

const {
  fetchStellarToml,
  guardedLookup,
  isBlockedAddress,
  resolveClientSigningKey,
  assertClientDomainAllowed,
  CACHE_KEY_PREFIX,
  CACHE_TTL_SECONDS,
} = require('../src/services/sep10ClientDomain');

const KEY = `G${'D'.repeat(55)}`;
const DOMAIN = 'wallet.example.com';
const sdk = { StrKey: { isValidEd25519PublicKey: (key) => /^G[A-Z2-7]{55}$/.test(key) } };

const makeRedis = () => {
  const store = new Map();
  return {
    get: jest.fn(async (key) => store.get(key) ?? null),
    set: jest.fn(async (key, value) => store.set(key, value)),
  };
};

beforeEach(() => mockToml.reset());

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1', '10.1.2.3', '172.16.0.9', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', 'not-an-ip',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111'])('allows %s', (address) => {
    expect(isBlockedAddress(address)).toBe(false);
  });
});

describe('guardedLookup', () => {
  const lookupWith = (addresses) =>
    jest.spyOn(dns, 'lookup').mockImplementation((_host, _opts, cb) => cb(null, addresses));
  afterEach(() => jest.restoreAllMocks());

  it('rejects a host when any resolved address is private', (done) => {
    lookupWith([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }]);
    guardedLookup('evil.example', {}, (err) => {
      expect(err.message).toMatch(/publicly routable/);
      done();
    });
  });

  it('returns the validated address for public hosts', (done) => {
    lookupWith([{ address: '93.184.216.34', family: 4 }]);
    guardedLookup('ok.example', {}, (err, address, family) => {
      expect(err).toBeNull();
      expect([address, family]).toEqual(['93.184.216.34', 4]);
      done();
    });
  });
});

describe('fetchStellarToml', () => {
  it('fetches the well-known path over HTTPS', async () => {
    mockToml.serveToml(DOMAIN, KEY);
    await expect(fetchStellarToml(DOMAIN)).resolves.toContain(KEY);
    expect(mockToml.get.mock.calls[0][0].href).toBe(`https://${DOMAIN}/.well-known/stellar.toml`);
  });

  it('follows a single redirect but not a second one', async () => {
    mockToml.serve('a.example.com', { status: 301, location: 'https://b.example.com/x.toml' });
    mockToml.serveToml('b.example.com', KEY);
    await expect(fetchStellarToml('a.example.com')).resolves.toContain(KEY);

    mockToml.serve('b.example.com', { status: 302, location: 'https://c.example.com/x.toml' });
    await expect(fetchStellarToml('a.example.com')).rejects.toThrow(/redirects/);
  });

  it('refuses redirects to plain HTTP or IP literals', async () => {
    mockToml.serve('a.example.com', { status: 302, location: 'http://b.example.com/x.toml' });
    await expect(fetchStellarToml('a.example.com')).rejects.toThrow(/HTTPS/);

    mockToml.serve('a.example.com', { status: 302, location: 'https://169.254.169.254/x' });
    await expect(fetchStellarToml('a.example.com')).rejects.toThrow(/HTTPS/);
  });

  it('rejects non-200 responses', async () => {
    mockToml.serve('a.example.com', { status: 404, body: 'nope' });
    await expect(fetchStellarToml('a.example.com')).rejects.toThrow(/status 404/);
  });
});

describe('resolveClientSigningKey', () => {
  it('returns the SIGNING_KEY and caches it with a short TTL', async () => {
    const redis = makeRedis();
    mockToml.serveToml(DOMAIN, KEY);

    await expect(resolveClientSigningKey(DOMAIN, redis, sdk)).resolves.toBe(KEY);
    expect(redis.set).toHaveBeenCalledWith(`${CACHE_KEY_PREFIX}${DOMAIN}`, KEY, {
      EX: CACHE_TTL_SECONDS,
    });

    await resolveClientSigningKey(DOMAIN, redis, sdk);
    expect(mockToml.get).toHaveBeenCalledTimes(1);
  });

  it('rejects a stellar.toml without a valid SIGNING_KEY', async () => {
    mockToml.serveToml(DOMAIN, null);
    await expect(resolveClientSigningKey(DOMAIN, makeRedis(), sdk)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/SIGNING_KEY/),
    });

    mockToml.serve(DOMAIN, { body: 'SIGNING_KEY="nope"' });
    await expect(resolveClientSigningKey(DOMAIN, makeRedis(), sdk)).rejects.toThrow(/SIGNING_KEY/);
  });

  it('rejects when the fetch times out', async () => {
    mockToml.serve(DOMAIN, { hang: true });
    await expect(resolveClientSigningKey(DOMAIN, makeRedis(), sdk)).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/unavailable/),
    });
  });

  it('still works when the cache is down', async () => {
    const down = jest.fn().mockRejectedValue(new Error('down'));
    mockToml.serveToml(DOMAIN, KEY);
    await expect(resolveClientSigningKey(DOMAIN, { get: down, set: down }, sdk)).resolves.toBe(KEY);
  });
});

describe('assertClientDomainAllowed', () => {
  it('allows everything when the list is empty and rejects others when set', () => {
    expect(() => assertClientDomainAllowed('any.example', { clientDomainsAllowed: [] })).not.toThrow();
    expect(() => assertClientDomainAllowed('lobstr.co', { clientDomainsAllowed: ['lobstr.co'] })).not.toThrow();
    expect(() => assertClientDomainAllowed('evil.example', { clientDomainsAllowed: ['lobstr.co'] })).toThrow(
      /not allowed/,
    );
  });
});
