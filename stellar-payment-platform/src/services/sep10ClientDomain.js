'use strict';

const dns = require('dns');
const https = require('https');
const net = require('net');
const { parse } = require('smol-toml');
const { ApiError } = require('../errors');
const { logger } = require('../logger');

const CACHE_KEY_PREFIX = 'sep10:client_domain:';
const CACHE_TTL_SECONDS = 300;
const FETCH_TIMEOUT_MS = 3000;
const MAX_TOML_BYTES = 100 * 1024;
const MAX_REDIRECTS = 1;

const blocked = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
].forEach(([addr, prefix]) => blocked.addSubnet(addr, prefix, 'ipv4'));
[
  ['::', 128], ['::1', 128], ['64:ff9b::', 96],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
].forEach(([addr, prefix]) => blocked.addSubnet(addr, prefix, 'ipv6'));

const isBlockedAddress = (address) => {
  const ip = address.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  const family = net.isIP(ip);
  return family === 0 || blocked.check(ip, family === 4 ? 'ipv4' : 'ipv6');
};

// Validating inside the connection's own lookup pins the checked address, so a
// second DNS answer cannot redirect the request to an internal host.
const guardedLookup = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (addresses.some(({ address }) => isBlockedAddress(address))) {
      return callback(new Error('Address is not publicly routable'));
    }
    const [first] = addresses;
    return options.all
      ? callback(null, addresses)
      : callback(null, first.address, first.family);
  });
};

const requestOnce = (url) =>
  new Promise((resolve, reject) => {
    const req = https.get(
      url,
      { lookup: guardedLookup, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) },
      (res) => {
        const { statusCode, headers } = res;
        if (statusCode >= 300 && statusCode < 400 && headers.location) {
          res.resume();
          return resolve({ location: new URL(headers.location, url) });
        }
        if (statusCode !== 200) {
          res.resume();
          return reject(new Error(`Unexpected status ${statusCode}`));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_TOML_BYTES) return req.destroy(new Error('stellar.toml is too large'));
          return chunks.push(chunk);
        });
        res.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8') }));
        return res.on('error', reject);
      },
    );
    req.on('error', reject);
  });

async function fetchStellarToml(domain) {
  let url = new URL(`https://${domain}/.well-known/stellar.toml`);
  for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
    if (url.protocol !== 'https:' || net.isIP(url.hostname.replace(/^\[|\]$/g, ''))) {
      throw new Error('Only HTTPS hostnames are allowed');
    }
    const { body, location } = await requestOnce(url);
    if (body !== undefined) return body;
    url = location;
  }
  throw new Error('Too many redirects');
}

const unavailable = (cause) =>
  new ApiError('INVALID_INPUT', 'client_domain stellar.toml is unavailable', { cause });

async function readCache(redisClient, key) {
  try {
    return await redisClient.get(key);
  } catch (err) {
    logger.warn({ err: err.message }, 'sep10 client_domain cache read failed');
    return null;
  }
}

/**
 * Resolves the SIGNING_KEY a client domain publishes in its stellar.toml,
 * cached in Redis for a few minutes.
 */
async function resolveClientSigningKey(domain, redisClient, sdk) {
  const cacheKey = `${CACHE_KEY_PREFIX}${domain}`;
  const cached = await readCache(redisClient, cacheKey);
  if (cached) return cached;

  let signingKey;
  try {
    signingKey = parse(await fetchStellarToml(domain)).SIGNING_KEY;
  } catch (err) {
    logger.warn({ domain, err: err.message }, 'sep10 client_domain stellar.toml fetch failed');
    throw unavailable(err);
  }
  if (typeof signingKey !== 'string' || !sdk.StrKey.isValidEd25519PublicKey(signingKey)) {
    throw new ApiError('INVALID_INPUT', 'client_domain stellar.toml has no valid SIGNING_KEY');
  }

  try {
    await redisClient.set(cacheKey, signingKey, { EX: CACHE_TTL_SECONDS });
  } catch (err) {
    logger.warn({ err: err.message }, 'sep10 client_domain cache write failed');
  }
  return signingKey;
}

function assertClientDomainAllowed(domain, config) {
  if (config.clientDomainsAllowed.length && !config.clientDomainsAllowed.includes(domain)) {
    throw new ApiError('INVALID_INPUT', 'client_domain is not allowed');
  }
}

module.exports = {
  resolveClientSigningKey,
  assertClientDomainAllowed,
  fetchStellarToml,
  guardedLookup,
  isBlockedAddress,
  CACHE_KEY_PREFIX,
  CACHE_TTL_SECONDS,
};
