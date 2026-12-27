'use strict';

const STELLAR_PUBKEY_REGEX = /^G[A-Z2-7]{55}$/;

/**
 * Checks whether a string is a valid 56-character Stellar Ed25519 G... address.
 * @param {string} value
 * @returns {boolean}
 */
function isStellarAddress(value) {
  return typeof value === 'string' && STELLAR_PUBKEY_REGEX.test(value.trim());
}

/**
 * Normalizes a Stellar Tag query. Appends `*<defaultDomain>` when no `*` is present.
 * @param {string} tag
 * @param {string} defaultDomain
 * @returns {string}
 */
function normalizeTag(tag, defaultDomain) {
  if (!tag || typeof tag !== 'string') return '';
  const trimmed = tag.trim().toLowerCase();
  if (!trimmed) return '';
  if (trimmed.includes('*')) {
    return trimmed;
  }
  return `${trimmed}*${String(defaultDomain || '').trim().toLowerCase()}`;
}

/**
 * Validates a normalized `name*domain` Stellar Tag.
 * @param {string} tag
 * @returns {boolean}
 */
function isValidTag(tag) {
  if (typeof tag !== 'string') return false;
  const trimmed = tag.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  const parts = trimmed.split('*');
  if (parts.length !== 2) return false;
  const [name, domain] = parts;
  return Boolean(name && domain && !domain.includes('/'));
}

/**
 * Shortens a Stellar public address for compact display (e.g. GABCDE...UVWXYZ).
 * @param {string} address
 * @returns {string}
 */
function shortenAddress(address) {
  if (!address || typeof address !== 'string') return '';
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}...${address.slice(-6)}`;
}

/**
 * Extracts error code and message from Stellar Tags API error responses
 * (`{ success: false, error: { code, message } }`) or SEP-0002 `{ detail }`.
 * @param {unknown} body
 * @returns {{ code: string, message: string }}
 */
function extractApiError(body) {
  if (body && typeof body === 'object') {
    if (body.error && typeof body.error === 'object') {
      return {
        code: typeof body.error.code === 'string' ? body.error.code : '',
        message: typeof body.error.message === 'string' ? body.error.message : '',
      };
    }
    if (typeof body.detail === 'string') {
      return { code: '', message: body.detail };
    }
    if (typeof body.message === 'string') {
      return { code: '', message: body.message };
    }
  }
  return { code: '', message: '' };
}

/**
 * Resolves a Stellar Tag (`name` or `name*domain`) or Stellar address (`G...`)
 * against the SEP-0002 federation endpoint (`GET /federation`).
 *
 * @param {string} tagOrAddress
 * @param {object} config
 * @param {string} config.apiBase
 * @param {string} config.domain
 * @param {typeof fetch} [fetchFn=fetch]
 * @returns {Promise<{ tag: string, accountId: string, stellarAddress: string, memo?: string, memoType?: string }>}
 */
async function resolveTag(tagOrAddress, config, fetchFn = fetch) {
  const rawInput = typeof tagOrAddress === 'string' ? tagOrAddress.trim() : '';
  if (!rawInput) {
    const error = new Error('Tag is required.');
    error.code = 'INVALID_TAG';
    throw error;
  }

  const isAddressLookup = isStellarAddress(rawInput);
  const query = isAddressLookup ? rawInput : normalizeTag(rawInput, config.domain);

  if (!isAddressLookup && !isValidTag(query)) {
    const error = new Error(`Invalid Stellar Tag format: "${rawInput}".`);
    error.code = 'INVALID_TAG';
    throw error;
  }

  const params = new URLSearchParams({
    q: query,
    type: isAddressLookup ? 'id' : 'name',
  });
  const base = String(config.apiBase || '').replace(/\/+$/, '');
  const url = `${base}/federation?${params.toString()}`;

  let response;
  try {
    response = await fetchFn(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });
  } catch (err) {
    const error = new Error(`Federation service is unreachable: ${err.message}`);
    error.code = 'SERVICE_UNAVAILABLE';
    error.cause = err;
    throw error;
  }

  let body = null;
  if (typeof response.text === 'function') {
    const rawText = await response.text();
    if (rawText) {
      try {
        body = JSON.parse(rawText);
      } catch {
        body = null;
      }
    }
  } else if (typeof response.json === 'function') {
    try {
      body = await response.json();
    } catch {
      body = null;
    }
  }

  const apiErr = extractApiError(body);

  if (response.status === 404 || apiErr.code === 'NOT_FOUND') {
    const error = new Error(`Tag "${rawInput}" was not found.`);
    error.code = 'TAG_NOT_FOUND';
    throw error;
  }

  if (response.status === 403 || apiErr.code === 'FORBIDDEN') {
    const error = new Error(`Tag "${rawInput}" is blocked or forbidden.`);
    error.code = 'TAG_BLOCKED';
    throw error;
  }

  if (!response.ok) {
    const detail = apiErr.message || `HTTP ${response.status}`;
    const error = new Error(`Federation lookup failed (${detail}).`);
    error.code = 'FEDERATION_ERROR';
    error.status = response.status;
    throw error;
  }

  if (!body || typeof body !== 'object') {
    const error = new Error('Invalid JSON response from federation service.');
    error.code = 'INVALID_RESPONSE';
    throw error;
  }

  const accountId = typeof body.account_id === 'string' && body.account_id.trim()
    ? body.account_id.trim()
    : (isStellarAddress(body.stellar_address) ? body.stellar_address.trim() : '');

  if (!accountId) {
    const error = new Error('Invalid response from federation service: missing account_id.');
    error.code = 'INVALID_RESPONSE';
    throw error;
  }

  const stellarAddress = typeof body.stellar_address === 'string' && body.stellar_address.trim()
    ? body.stellar_address.trim()
    : accountId;

  const resolvedTag = stellarAddress.includes('*')
    ? stellarAddress.toLowerCase()
    : (isAddressLookup ? '' : query);

  const memo = body.memo !== undefined && body.memo !== null && String(body.memo) !== ''
    ? String(body.memo)
    : undefined;
  const memoType = body.memo_type !== undefined && body.memo_type !== null && String(body.memo_type) !== ''
    ? String(body.memo_type)
    : undefined;

  return {
    tag: resolvedTag,
    accountId,
    stellarAddress,
    memo,
    memoType,
  };
}

module.exports = {
  isStellarAddress,
  normalizeTag,
  isValidTag,
  shortenAddress,
  extractApiError,
  resolveTag,
};
