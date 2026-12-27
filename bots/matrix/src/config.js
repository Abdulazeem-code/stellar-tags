'use strict';

const path = require('path');

const DEFAULT_API_BASE = 'https://stellar-tags.onrender.com';
const DEFAULT_STORAGE_PATH = path.join(__dirname, '..', 'storage', 'matrix-bot.json');

/**
 * Validates that a URL uses http: or https: and strips trailing slashes.
 * @param {string} rawUrl
 * @param {string} name
 * @returns {string}
 */
function normalizeHttpUrl(rawUrl, name) {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    throw new Error(`${name} is required.`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${name} must be a valid HTTP(S) URL (got "${trimmed}").`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${name} must use http or https protocol (got "${parsed.protocol}").`);
  }

  return trimmed.replace(/\/+$/, '');
}

/**
 * Loads and normalizes Matrix bot configuration from environment variables.
 * Never reads or stores Stellar secret keys.
 * @param {NodeJS.ProcessEnv} [env=process.env]
 * @returns {object}
 */
function getConfig(env = process.env) {
  const homeserverRaw = (env.MATRIX_HOMESERVER_URL || '').trim();
  const homeserverUrl = homeserverRaw
    ? normalizeHttpUrl(homeserverRaw, 'MATRIX_HOMESERVER_URL')
    : '';

  const apiBase = normalizeHttpUrl(
    env.STELLAR_TAGS_API_BASE || DEFAULT_API_BASE,
    'STELLAR_TAGS_API_BASE',
  );

  const apiOrigin = new URL(apiBase).origin;
  const payPageRaw = (env.PAY_PAGE_URL || env.STELLAR_TAGS_PAY_URL || '').trim();
  const payBaseUrl = payPageRaw
    ? normalizeHttpUrl(payPageRaw, 'PAY_PAGE_URL')
    : apiOrigin;

  const domainRaw = (env.STELLAR_TAGS_DOMAIN || '').trim();
  const domain = domainRaw || new URL(apiBase).hostname;

  const network = (env.NETWORK || 'testnet').trim().toLowerCase();
  if (network !== 'testnet' && network !== 'public') {
    throw new Error(`NETWORK must be "testnet" or "public" (got "${network}").`);
  }

  const storagePathRaw = env.MATRIX_STORAGE_PATH !== undefined
    ? env.MATRIX_STORAGE_PATH.trim()
    : DEFAULT_STORAGE_PATH;

  const autojoinRaw = (env.MATRIX_AUTOJOIN || 'true').trim().toLowerCase();
  const autojoin = autojoinRaw !== 'false' && autojoinRaw !== '0' && autojoinRaw !== 'no';

  return {
    homeserverUrl,
    accessToken: (env.MATRIX_ACCESS_TOKEN || '').trim(),
    userId: (env.MATRIX_USER_ID || '').trim(),
    storagePath: storagePathRaw,
    autojoin,
    apiBase,
    payBaseUrl,
    domain: domain.toLowerCase(),
    network,
  };
}

/**
 * Validates required runtime configuration before starting the Matrix client.
 * @param {object} config
 */
function validateRuntimeConfig(config) {
  if (!config.homeserverUrl) {
    throw new Error('MATRIX_HOMESERVER_URL is not set.');
  }
  if (!config.accessToken) {
    throw new Error('MATRIX_ACCESS_TOKEN is not set.');
  }
}

module.exports = {
  DEFAULT_API_BASE,
  getConfig,
  normalizeHttpUrl,
  validateRuntimeConfig,
};
