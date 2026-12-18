'use strict';

const core = require('@actions/core');
const {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
} = require('@stellar/stellar-sdk');

const DEFAULT_API_BASE_URL = 'https://stellar-tags.onrender.com';
const DEFAULT_SECRET_ENV = 'PAYOUT_SECRET';
const HORIZON_URLS = {
  testnet: 'https://horizon-testnet.stellar.org',
  public: 'https://horizon.stellar.org',
};

const AMOUNT_REGEX = /^(?:\d+(?:\.\d{1,7})?|\.\d{1,7})$/;
const ASSET_CODE_REGEX = /^[A-Za-z0-9]{1,12}$/;
const ENV_NAME_REGEX = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Redacts any occurrence of a secret string from a message.
 *
 * @param {string} message
 * @param {string} [secret]
 * @returns {string}
 */
function redactSecret(message, secret) {
  const text = String(message == null ? '' : message);
  if (!secret) {
    return text;
  }
  return text.split(secret).join('[REDACTED]');
}

/**
 * Normalizes and validates an HTTP(S) base URL while preserving path prefixes.
 *
 * @param {string} [rawUrl]
 * @param {string} fallback
 * @param {string} label
 * @returns {string}
 */
function normalizeHttpUrl(rawUrl, fallback, label) {
  const raw = rawUrl == null || String(rawUrl).trim() === ''
    ? fallback
    : String(rawUrl).trim();

  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`Invalid '${label}': "${raw}" is not a valid URL.`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Invalid '${label}': protocol must be http or https (got "${parsed.protocol}").`);
  }

  return raw.replace(/\/+$/, '');
}

/**
 * Parses and validates the payment amount.
 *
 * @param {string} amount
 * @returns {string}
 */
function parseAmount(amount) {
  const trimmed = amount == null ? '' : String(amount).trim();
  if (!trimmed || !AMOUNT_REGEX.test(trimmed)) {
    throw new Error(`Invalid 'amount': "${trimmed}" must be a positive decimal with up to 7 decimal places.`);
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    throw new Error(`Invalid 'amount': "${trimmed}" must be greater than 0.`);
  }
  return trimmed.startsWith('.') ? `0${trimmed}` : trimmed;
}

/**
 * Parses an asset string: "XLM" (native) or "CODE:ISSUER".
 *
 * @param {string} [assetInput]
 * @returns {Asset}
 */
function parseAsset(assetInput) {
  const raw = assetInput == null || String(assetInput).trim() === ''
    ? 'XLM'
    : String(assetInput).trim();

  if (raw.toUpperCase() === 'XLM' || raw.toLowerCase() === 'native') {
    return Asset.native();
  }

  const parts = raw.split(':');
  if (parts.length !== 2) {
    throw new Error(`Invalid 'asset': "${raw}". Expected "XLM" or "CODE:ISSUER".`);
  }

  const [code, issuer] = parts.map((p) => p.trim());
  if (!ASSET_CODE_REGEX.test(code)) {
    throw new Error(`Invalid asset code "${code}". Must be 1-12 alphanumeric characters.`);
  }
  if (!StrKey.isValidEd25519PublicKey(issuer)) {
    throw new Error(`Invalid asset issuer "${issuer}". Must be a valid Stellar public key (G...).`);
  }

  return new Asset(code, issuer);
}

/**
 * Validates network and enforces `confirm-mainnet: true` for public network.
 *
 * @param {string} [networkInput]
 * @param {boolean|string} [confirmMainnetInput]
 * @returns {{ network: 'testnet'|'public', networkPassphrase: string, defaultHorizonUrl: string }}
 */
function resolveNetworkConfig(networkInput, confirmMainnetInput) {
  const network = (networkInput == null || String(networkInput).trim() === ''
    ? 'testnet'
    : String(networkInput).trim().toLowerCase());

  if (network !== 'testnet' && network !== 'public') {
    throw new Error(`Invalid 'network': "${network}". Expected "testnet" or "public".`);
  }

  const confirmed = confirmMainnetInput === true
    || String(confirmMainnetInput == null ? '' : confirmMainnetInput).trim().toLowerCase() === 'true';

  if (network === 'public' && !confirmed) {
    throw new Error(
      'Refusing to send a payment on Stellar public network without confirm-mainnet: true.'
    );
  }

  return {
    network,
    networkPassphrase: network === 'public' ? Networks.PUBLIC : Networks.TESTNET,
    defaultHorizonUrl: HORIZON_URLS[network],
  };
}

/**
 * Extracts error details from Stellar Tags API error envelopes.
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
 * Resolves `to` (either a Stellar G... address or a Stellar Tag via SEP-0002 federation).
 *
 * @param {object} options
 * @param {string} options.to
 * @param {string} [options.apiBaseUrl]
 * @param {typeof fetch} [options.fetchImpl]
 * @returns {Promise<{ destination: string, memo: string, memoType: string }>}
 */
async function resolveRecipient({ to, apiBaseUrl = DEFAULT_API_BASE_URL, fetchImpl = globalThis.fetch }) {
  const trimmed = to == null ? '' : String(to).trim();
  if (!trimmed) {
    throw new Error("Input 'to' is required and cannot be empty.");
  }

  if (StrKey.isValidEd25519PublicKey(trimmed)) {
    return { destination: trimmed, memo: '', memoType: '' };
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is not available in this runtime.');
  }

  const baseUrl = normalizeHttpUrl(apiBaseUrl, DEFAULT_API_BASE_URL, 'api-base-url');
  const params = new URLSearchParams({ q: trimmed, type: 'name' });
  const url = `${baseUrl}/federation?${params.toString()}`;

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Network error while resolving Stellar Tag "${trimmed}": ${reason}`, { cause: err });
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
    throw new Error(`Unknown Stellar Tag "${trimmed}": tag was not found${detail}.`);
  }

  if (!response.ok) {
    const { code, message } = extractErrorInfo(body);
    const codeSuffix = code ? ` ${code}` : '';
    const detail = message || rawText.trim() || response.statusText || 'unexpected error';
    throw new Error(
      `Failed to resolve Stellar Tag "${trimmed}" (HTTP ${response.status}${codeSuffix}): ${detail}`
    );
  }

  const accountId = body && typeof body.account_id === 'string' ? body.account_id.trim() : '';
  if (!accountId || !StrKey.isValidEd25519PublicKey(accountId)) {
    throw new Error(`Invalid federation response for Stellar Tag "${trimmed}": missing or invalid account_id.`);
  }

  return {
    destination: accountId,
    memo: body.memo != null ? String(body.memo) : '',
    memoType: body.memo_type != null ? String(body.memo_type) : '',
  };
}

/**
 * Builds a Stellar SDK Memo from explicit user memo or federation memo.
 *
 * @param {string} [explicitMemo]
 * @param {string} [federationMemo]
 * @param {string} [federationMemoType]
 * @returns {Memo|null}
 */
function buildMemo(explicitMemo, federationMemo, federationMemoType) {
  const userMemo = explicitMemo == null ? '' : String(explicitMemo).trim();
  if (userMemo) {
    if (Buffer.byteLength(userMemo, 'utf8') > 28) {
      throw new Error("Input 'memo' exceeds the 28-byte UTF-8 limit for Stellar text memos.");
    }
    return Memo.text(userMemo);
  }

  const fedMemo = federationMemo == null ? '' : String(federationMemo).trim();
  const fedType = federationMemoType == null ? '' : String(federationMemoType).trim().toLowerCase();
  if (!fedMemo) {
    return null;
  }

  if (!fedType || fedType === 'text') {
    return Memo.text(fedMemo);
  }
  if (fedType === 'id') {
    return Memo.id(fedMemo);
  }
  if (fedType === 'hash') {
    const buf = /^[0-9a-fA-F]{64}$/.test(fedMemo)
      ? Buffer.from(fedMemo, 'hex')
      : Buffer.from(fedMemo, 'base64');
    return Memo.hash(buf);
  }
  if (fedType === 'return') {
    const buf = /^[0-9a-fA-F]{64}$/.test(fedMemo)
      ? Buffer.from(fedMemo, 'hex')
      : Buffer.from(fedMemo, 'base64');
    return Memo.return(buf);
  }

  throw new Error(`Unsupported federation memo_type "${fedType}".`);
}

/**
 * Resolves the recipient (if a tag), builds, signs, and submits a classic
 * Stellar payment transaction.
 *
 * @param {object} options
 * @param {string} options.to
 * @param {string} options.amount
 * @param {string} [options.asset]
 * @param {string} [options.memo]
 * @param {string} [options.network]
 * @param {boolean|string} [options.confirmMainnet]
 * @param {string} [options.secretEnv]
 * @param {string} [options.apiBaseUrl]
 * @param {string} [options.horizonUrl]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {typeof core} [options.coreImpl]
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(url: string) => any} [options.serverFactory]
 * @returns {Promise<{ transactionHash: string, destination: string, network: string }>}
 */
async function payTag({
  to,
  amount,
  asset = 'XLM',
  memo = '',
  network = 'testnet',
  confirmMainnet = false,
  secretEnv = DEFAULT_SECRET_ENV,
  apiBaseUrl = DEFAULT_API_BASE_URL,
  horizonUrl = '',
  env = process.env,
  coreImpl = core,
  fetchImpl = globalThis.fetch,
  serverFactory = (url) => new Horizon.Server(url),
} = {}) {
  const {
    network: normalizedNetwork,
    networkPassphrase,
    defaultHorizonUrl,
  } = resolveNetworkConfig(network, confirmMainnet);

  const normalizedSecretEnv = secretEnv == null || String(secretEnv).trim() === ''
    ? DEFAULT_SECRET_ENV
    : String(secretEnv).trim();

  if (!ENV_NAME_REGEX.test(normalizedSecretEnv)) {
    throw new Error(`Invalid 'secret-env': "${normalizedSecretEnv}" is not a valid environment variable name.`);
  }

  const secret = env[normalizedSecretEnv];
  if (!secret || !String(secret).trim()) {
    throw new Error(`Missing Stellar secret key in environment variable "${normalizedSecretEnv}".`);
  }

  const trimmedSecret = String(secret).trim();
  coreImpl.setSecret(trimmedSecret);

  let sourceKeypair;
  try {
    sourceKeypair = Keypair.fromSecret(trimmedSecret);
  } catch {
    throw new Error(`Invalid Stellar secret key in environment variable "${normalizedSecretEnv}".`);
  }

  const normalizedAmount = parseAmount(amount);
  const stellarAsset = parseAsset(asset);
  const resolvedHorizonUrl = normalizeHttpUrl(horizonUrl, defaultHorizonUrl, 'horizon-url');

  const recipient = await resolveRecipient({ to, apiBaseUrl, fetchImpl });
  const stellarMemo = buildMemo(memo, recipient.memo, recipient.memoType);

  const server = serverFactory(resolvedHorizonUrl);
  let sourceAccount;
  let loadAccountError = '';
  try {
    sourceAccount = await server.loadAccount(sourceKeypair.publicKey());
  } catch (err) {
    loadAccountError = redactSecret(err instanceof Error ? err.message : String(err), trimmedSecret);
  }
  if (loadAccountError) {
    throw new Error(`Failed to load source account from Horizon (${normalizedNetwork}): ${loadAccountError}`);
  }

  let fee = String(BASE_FEE);
  if (typeof server.fetchBaseFee === 'function') {
    try {
      const baseFee = await server.fetchBaseFee();
      if (baseFee) {
        fee = String(baseFee);
      }
    } catch {
      fee = String(BASE_FEE);
    }
  }

  const builder = new TransactionBuilder(sourceAccount, {
    fee,
    networkPassphrase,
  }).addOperation(
    Operation.payment({
      destination: recipient.destination,
      asset: stellarAsset,
      amount: normalizedAmount,
    })
  );

  if (stellarMemo) {
    builder.addMemo(stellarMemo);
  }

  const transaction = builder.setTimeout(30).build();
  transaction.sign(sourceKeypair);

  let submission;
  let submitError = '';
  try {
    submission = await server.submitTransaction(transaction);
  } catch (err) {
    submitError = redactSecret(err instanceof Error ? err.message : String(err), trimmedSecret);
  }
  if (submitError) {
    throw new Error(`Failed to submit payment transaction (${normalizedNetwork}): ${submitError}`);
  }

  const transactionHash = submission && typeof submission.hash === 'string' ? submission.hash : '';
  if (!transactionHash) {
    throw new Error('Horizon submission succeeded but did not return a transaction hash.');
  }

  return {
    transactionHash,
    destination: recipient.destination,
    network: normalizedNetwork,
  };
}

/**
 * GitHub Action entrypoint.
 *
 * @param {object} [deps]
 * @param {typeof core} [deps.coreImpl]
 * @param {Record<string, string|undefined>} [deps.env]
 * @param {typeof fetch} [deps.fetchImpl]
 * @param {(url: string) => any} [deps.serverFactory]
 */
async function run({
  coreImpl = core,
  env = process.env,
  fetchImpl = globalThis.fetch,
  serverFactory = (url) => new Horizon.Server(url),
} = {}) {
  const secretEnv = coreImpl.getInput('secret-env') || DEFAULT_SECRET_ENV;
  const rawSecret = ENV_NAME_REGEX.test(secretEnv.trim()) ? env[secretEnv.trim()] : undefined;
  const trimmedSecret = rawSecret ? String(rawSecret).trim() : '';
  if (trimmedSecret) {
    coreImpl.setSecret(trimmedSecret);
  }

  try {
    const to = coreImpl.getInput('to', { required: true });
    const amount = coreImpl.getInput('amount', { required: true });
    const asset = coreImpl.getInput('asset') || 'XLM';
    const memo = coreImpl.getInput('memo') || '';
    const network = coreImpl.getInput('network') || 'testnet';
    const confirmMainnet = coreImpl.getInput('confirm-mainnet') || 'false';
    const apiBaseUrl = coreImpl.getInput('api-base-url') || DEFAULT_API_BASE_URL;
    const horizonUrl = coreImpl.getInput('horizon-url') || '';

    const result = await payTag({
      to,
      amount,
      asset,
      memo,
      network,
      confirmMainnet,
      secretEnv,
      apiBaseUrl,
      horizonUrl,
      env,
      coreImpl,
      fetchImpl,
      serverFactory,
    });

    coreImpl.setOutput('transaction-hash', result.transactionHash);
    coreImpl.setOutput('destination', result.destination);
    coreImpl.info(
      `Submitted ${result.network} payment to ${result.destination} (tx: ${result.transactionHash})`
    );
    return result;
  } catch (err) {
    const message = redactSecret(err instanceof Error ? err.message : String(err), trimmedSecret);
    coreImpl.setFailed(message);
    return null;
  }
}

module.exports = {
  DEFAULT_API_BASE_URL,
  DEFAULT_SECRET_ENV,
  HORIZON_URLS,
  parseAmount,
  parseAsset,
  resolveNetworkConfig,
  resolveRecipient,
  buildMemo,
  payTag,
  run,
};
