'use strict';

const core = require('@actions/core');

const DEFAULT_API_BASE_URL = 'https://stellar-tags.onrender.com';

/**
 * Validates and normalizes the Stellar Tags API base URL.
 * Preserves path prefixes (such as `/api/v1`) and strips trailing slashes.
 *
 * @param {string} [apiBaseUrl]
 * @returns {string}
 */
function normalizeBaseUrl(apiBaseUrl) {
  const raw = (apiBaseUrl == null || String(apiBaseUrl).trim() === '')
    ? DEFAULT_API_BASE_URL
    : String(apiBaseUrl).trim();

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid 'api-base-url': "${raw}" is not a valid URL.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid 'api-base-url': protocol must be http or https (got "${parsed.protocol}").`);
  }

  return raw.replace(/\/+$/, '');
}

/**
 * Extracts a human-readable error message and optional error code from a
 * Stellar Tags API error payload (`{ success: false, error: { code, message } }`)
 * or a plain SEP-0002 `{ detail }` response.
 *
 * @param {unknown} body
 * @returns {{ code: string, message: string }}
 */
function extractErrorInfo(body) {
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
 * Resolves a Stellar Tag to a Stellar account ID and optional memo using the
 * SEP-0002 federation endpoint (`GET /federation?q=<tag>&type=name`).
 *
 * @param {object} options
 * @param {string} options.tag - Stellar Tag (e.g. `alice*stellar-tags.onrender.com`).
 * @param {string} [options.apiBaseUrl] - Stellar Tags API base URL.
 * @param {typeof fetch} [options.fetchImpl] - Fetch implementation (defaults to global `fetch`).
 * @returns {Promise<{ accountId: string, memo: string, memoType: string, stellarAddress: string }>}
 */
async function resolveTag({ tag, apiBaseUrl = DEFAULT_API_BASE_URL, fetchImpl = globalThis.fetch } = {}) {
  const trimmedTag = tag == null ? '' : String(tag).trim();
  if (!trimmedTag) {
    throw new Error("Input 'tag' is required and cannot be empty.");
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is not available in this runtime.');
  }

  const baseUrl = normalizeBaseUrl(apiBaseUrl);
  const params = new URLSearchParams({
    q: trimmedTag,
    type: 'name',
  });
  const url = `${baseUrl}/federation?${params.toString()}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Network error while resolving Stellar Tag "${trimmedTag}": ${reason}`, { cause: err });
  }

  let body = null;
  let rawText = '';
  try {
    rawText = await response.text();
    if (rawText) {
      body = JSON.parse(rawText);
    }
  } catch {
    body = null;
  }

  if (response.status === 404 || (body && body.error && body.error.code === 'NOT_FOUND')) {
    const { message } = extractErrorInfo(body);
    const detail = message ? ` (${message})` : '';
    throw new Error(`Unknown Stellar Tag "${trimmedTag}": tag was not found${detail}.`);
  }

  if (!response.ok) {
    const { code, message } = extractErrorInfo(body);
    const codeSuffix = code ? ` ${code}` : '';
    const detail = message || rawText.trim() || response.statusText || 'unexpected error';
    throw new Error(
      `Failed to resolve Stellar Tag "${trimmedTag}" (HTTP ${response.status}${codeSuffix}): ${detail}`
    );
  }

  if (!body || typeof body !== 'object') {
    throw new Error(`Invalid JSON response while resolving Stellar Tag "${trimmedTag}".`);
  }

  const accountId = typeof body.account_id === 'string' ? body.account_id.trim() : '';
  if (!accountId) {
    throw new Error(`Invalid federation response for Stellar Tag "${trimmedTag}": missing account_id.`);
  }

  const memo = body.memo != null ? String(body.memo) : '';
  const memoType = body.memo_type != null ? String(body.memo_type) : '';
  const stellarAddress = typeof body.stellar_address === 'string' && body.stellar_address.trim()
    ? body.stellar_address.trim()
    : trimmedTag;

  return {
    accountId,
    memo,
    memoType,
    stellarAddress,
  };
}

/**
 * GitHub Action entrypoint. Reads inputs, resolves the tag, and sets outputs.
 *
 * @param {object} [deps]
 * @param {typeof core} [deps.coreImpl]
 * @param {typeof fetch} [deps.fetchImpl]
 */
async function run({ coreImpl = core, fetchImpl = globalThis.fetch } = {}) {
  try {
    const tag = coreImpl.getInput('tag', { required: true });
    const apiBaseUrl = coreImpl.getInput('api-base-url') || DEFAULT_API_BASE_URL;

    const result = await resolveTag({ tag, apiBaseUrl, fetchImpl });

    coreImpl.setOutput('account-id', result.accountId);
    coreImpl.setOutput('memo', result.memo);
    coreImpl.setOutput('memo-type', result.memoType);

    coreImpl.info(`Resolved Stellar Tag "${result.stellarAddress}" -> ${result.accountId}`);
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    coreImpl.setFailed(message);
    return null;
  }
}

module.exports = {
  DEFAULT_API_BASE_URL,
  normalizeBaseUrl,
  resolveTag,
  run,
};
