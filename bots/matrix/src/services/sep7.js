'use strict';

const STELLAR_PUBKEY_REGEX = /^G[A-Z2-7]{55}$/;
const ASSET_CODE_REGEX = /^[a-zA-Z0-9]{1,12}$/;
const AMOUNT_REGEX = /^(?:0|[1-9]\d*)(?:\.\d{1,7})?$/;
const MEMO_ID_REGEX = /^\d+$/;
const MEMO_HASH_HEX_REGEX = /^[0-9a-fA-F]{64}$/;
const MEMO_HASH_B64_REGEX = /^[A-Za-z0-9+/]{43}=$/;

const SEP7_MEMO_TYPES = {
  text: 'MEMO_TEXT',
  memo_text: 'MEMO_TEXT',
  id: 'MEMO_ID',
  memo_id: 'MEMO_ID',
  hash: 'MEMO_HASH',
  memo_hash: 'MEMO_HASH',
  return: 'MEMO_RETURN',
  memo_return: 'MEMO_RETURN',
};

const PAY_LINK_MEMO_TYPES = {
  text: 'text',
  memo_text: 'text',
  id: 'id',
  memo_id: 'id',
  hash: 'hash',
  memo_hash: 'hash',
};

/**
 * Validates a Stellar G... Ed25519 public key.
 * @param {string} address
 * @returns {boolean}
 */
function isValidAddress(address) {
  return typeof address === 'string' && STELLAR_PUBKEY_REGEX.test(address);
}

/**
 * Validates a Stellar transaction amount (positive decimal, max 7 decimals).
 * @param {string|number} amount
 * @returns {{ valid: boolean, error?: string, normalized?: string }}
 */
function validateAmount(amount) {
  if (amount === undefined || amount === null || amount === '') {
    return { valid: false, error: 'Amount is required.' };
  }

  const str = String(amount).trim();
  if (!AMOUNT_REGEX.test(str)) {
    return {
      valid: false,
      error: 'Invalid amount. Amount must be a positive decimal with up to 7 decimal places (e.g. 10 or 1.5).',
    };
  }

  if (Number(str) <= 0) {
    return { valid: false, error: 'Amount must be greater than 0.' };
  }

  return { valid: true, normalized: str };
}

/**
 * Parses and validates an asset string: `XLM` / `native`, or `CODE:ISSUER`.
 * @param {string} [asset]
 * @returns {{ valid: boolean, error?: string, isNative?: boolean, assetCode?: string, assetIssuer?: string, normalizedAsset?: string }}
 */
function parseAsset(asset) {
  if (asset === undefined || asset === null || String(asset).trim() === '') {
    return { valid: true, isNative: true, assetCode: 'XLM', normalizedAsset: 'XLM' };
  }

  const trimmed = String(asset).trim();
  if (trimmed.toUpperCase() === 'XLM' || trimmed.toLowerCase() === 'native') {
    return { valid: true, isNative: true, assetCode: 'XLM', normalizedAsset: 'XLM' };
  }

  const parts = trimmed.split(':');
  if (parts.length !== 2) {
    return {
      valid: false,
      error: `Invalid asset "${trimmed}". Use "XLM" or "CODE:ISSUER" (for example, USDC:GA5Z...).`,
    };
  }

  const [code, issuer] = parts;
  if (!ASSET_CODE_REGEX.test(code)) {
    return {
      valid: false,
      error: `Invalid asset code "${code}". Must be 1 to 12 alphanumeric characters.`,
    };
  }

  if (!isValidAddress(issuer)) {
    return {
      valid: false,
      error: `Invalid asset issuer "${issuer}". Issuer must be a valid Stellar G... public key.`,
    };
  }

  return {
    valid: true,
    isNative: false,
    assetCode: code,
    assetIssuer: issuer,
    normalizedAsset: `${code}:${issuer}`,
  };
}

/**
 * Normalizes a memo and memo type for both SEP-0007 URIs and HTTPS pay links.
 * Converts 64-character hex hash memos to base64 for SEP-0007.
 * @param {string} [memo]
 * @param {string} [memoType]
 * @returns {{ sep7Memo?: string, sep7MemoType?: string, linkMemo?: string, linkMemoType?: string }}
 */
function normalizeMemo(memo, memoType) {
  if (memo === undefined || memo === null || String(memo) === '') {
    return {};
  }

  const rawMemo = String(memo);
  const rawType = (memoType ? String(memoType) : 'text').trim().toLowerCase();
  const sep7MemoType = SEP7_MEMO_TYPES[rawType];
  if (!sep7MemoType) {
    throw new Error(`Unsupported memo type "${memoType}". Expected text, id, or hash.`);
  }

  if (sep7MemoType === 'MEMO_TEXT') {
    if (Buffer.byteLength(rawMemo, 'utf8') > 28) {
      throw new Error('Text memo must not exceed 28 UTF-8 bytes.');
    }
    return {
      sep7Memo: rawMemo,
      sep7MemoType: 'MEMO_TEXT',
      linkMemo: rawMemo,
      linkMemoType: 'text',
    };
  }

  if (sep7MemoType === 'MEMO_ID') {
    if (!MEMO_ID_REGEX.test(rawMemo) || BigInt(rawMemo) > 18446744073709551615n) {
      throw new Error('ID memo must be a valid 64-bit unsigned integer.');
    }
    return {
      sep7Memo: rawMemo,
      sep7MemoType: 'MEMO_ID',
      linkMemo: rawMemo,
      linkMemoType: 'id',
    };
  }

  if (sep7MemoType === 'MEMO_HASH' || sep7MemoType === 'MEMO_RETURN') {
    let base64Memo;
    let hexMemo;
    if (MEMO_HASH_HEX_REGEX.test(rawMemo)) {
      hexMemo = rawMemo;
      base64Memo = Buffer.from(rawMemo, 'hex').toString('base64');
    } else if (MEMO_HASH_B64_REGEX.test(rawMemo) && Buffer.from(rawMemo, 'base64').length === 32) {
      base64Memo = rawMemo;
      hexMemo = Buffer.from(rawMemo, 'base64').toString('hex');
    } else {
      throw new Error('Hash memo must be a 64-character hex string or 32-byte base64 value.');
    }

    return {
      sep7Memo: base64Memo,
      sep7MemoType,
      linkMemo: hexMemo,
      linkMemoType: PAY_LINK_MEMO_TYPES[rawType] || 'hash',
    };
  }

  return {};
}

/**
 * Builds a SEP-0007 `web+stellar:pay` URI.
 * Mirrors `stellar-payment-platform/src/utils/paymentLink.js` (`toSep7Uri`)
 * and includes `network_passphrase` for Stellar testnet.
 *
 * @param {object} params
 * @param {string} params.destination
 * @param {string|number} params.amount
 * @param {string} [params.asset]
 * @param {string} [params.memo]
 * @param {string} [params.memoType]
 * @param {string} [params.network='testnet']
 * @returns {string}
 */
function buildSep7PayUri({
  destination,
  amount,
  asset = 'XLM',
  memo,
  memoType,
  network = 'testnet',
} = {}) {
  if (!isValidAddress(destination)) {
    throw new Error('Destination must be a valid Stellar G... public key.');
  }

  const amountVal = validateAmount(amount);
  if (!amountVal.valid) {
    throw new Error(amountVal.error);
  }

  const assetInfo = parseAsset(asset);
  if (!assetInfo.valid) {
    throw new Error(assetInfo.error);
  }

  const normalizedMemo = normalizeMemo(memo, memoType);

  const params = new URLSearchParams();
  params.set('destination', destination);
  params.set('amount', amountVal.normalized);

  if (!assetInfo.isNative) {
    params.set('asset_code', assetInfo.assetCode);
    params.set('asset_issuer', assetInfo.assetIssuer);
  }

  if (normalizedMemo.sep7Memo !== undefined) {
    params.set('memo', normalizedMemo.sep7Memo);
    params.set('memo_type', normalizedMemo.sep7MemoType);
  }

  if (String(network || 'testnet').toLowerCase() === 'testnet') {
    params.set('network_passphrase', 'Test SDF Network ; September 2015');
  }

  return `web+stellar:pay?${params.toString().replace(/\+/g, '%20')}`;
}

/**
 * Builds an HTTPS shareable pay link matching
 * `stellar-payment-platform/src/utils/paymentLink.js` (`buildPaymentLink`).
 *
 * @param {object} params
 * @param {string} params.baseUrl
 * @param {string} params.tag
 * @param {string|number} params.amount
 * @param {string} [params.asset='XLM']
 * @param {string} [params.memo]
 * @param {string} [params.memoType]
 * @returns {string}
 */
function buildPayLink({
  baseUrl,
  tag,
  amount,
  asset = 'XLM',
  memo,
  memoType,
} = {}) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new Error('baseUrl is required to build a pay link.');
  }

  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error('baseUrl must be a valid HTTP(S) URL.');
  }

  if (base.protocol !== 'https:' && base.protocol !== 'http:') {
    throw new Error('Pay link baseUrl must use http or https protocol.');
  }

  if (typeof tag !== 'string' || tag.trim() === '') {
    throw new Error('tag is required to build a pay link.');
  }

  const amountVal = validateAmount(amount);
  if (!amountVal.valid) {
    throw new Error(amountVal.error);
  }

  const assetInfo = parseAsset(asset);
  if (!assetInfo.valid) {
    throw new Error(assetInfo.error);
  }

  const normalizedMemo = normalizeMemo(memo, memoType);

  const localTag = tag.trim().toLowerCase().split('*', 1)[0];
  if (!localTag) {
    throw new Error('tag must contain a valid local username.');
  }

  const url = new URL(`/pay/${encodeURIComponent(localTag)}`, base);
  url.searchParams.set('amount', amountVal.normalized);
  if (!assetInfo.isNative) {
    url.searchParams.set('asset', assetInfo.normalizedAsset);
  }
  if (normalizedMemo.linkMemo !== undefined) {
    url.searchParams.set('memo', normalizedMemo.linkMemo);
    url.searchParams.set('memoType', normalizedMemo.linkMemoType);
  }

  return url.toString();
}

module.exports = {
  isValidAddress,
  validateAmount,
  parseAsset,
  normalizeMemo,
  buildSep7PayUri,
  buildPayLink,
};
