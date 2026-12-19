'use strict';

const fs = require('node:fs');
const core = require('@actions/core');

const DEFAULT_MAPPING_FILE = '.github/stellar-tags.json';
const DEFAULT_ASSET = 'XLM';

const AMOUNT_REGEX = /^(?:\d+(?:\.\d{1,7})?|\.\d{1,7})$/;
const ASSET_CODE_REGEX = /^[A-Za-z0-9]{1,12}$/;
const STELLAR_PUBKEY_REGEX = /^G[A-Z2-7]{55}$/;
const DOMAIN_REGEX = /^(?:localhost|(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,})$/;
const BODY_TAG_LINE_REGEX = /^\s*(?:[-*]\s+)?(?:\*\*)?stellar[\s-]+tag(?:\*\*)?\s*:\s*(?:\*\*)?(.+?)(?:\*\*)?\s*$/i;

/**
 * Validates and normalizes a positive Stellar amount string (max 7 decimals).
 * Returns empty string if malformed.
 *
 * @param {string} raw
 * @returns {string}
 */
function parseBountyAmount(raw) {
  const trimmed = raw == null ? '' : String(raw).trim();
  if (!trimmed || !AMOUNT_REGEX.test(trimmed)) {
    return '';
  }
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return '';
  }
  return trimmed.startsWith('.') ? `0${trimmed}` : trimmed;
}

/**
 * Validates and normalizes an asset code (`CODE` or `CODE:ISSUER`).
 * Returns empty string if malformed.
 *
 * @param {string} raw
 * @returns {string}
 */
function parseBountyAsset(raw) {
  const trimmed = raw == null ? '' : String(raw).trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.includes(':')) {
    const parts = trimmed.split(':');
    if (parts.length !== 2) {
      return '';
    }
    const [code, issuer] = parts.map((p) => p.trim());
    if (!ASSET_CODE_REGEX.test(code) || !STELLAR_PUBKEY_REGEX.test(issuer)) {
      return '';
    }
    return `${code.toUpperCase()}:${issuer}`;
  }
  if (!ASSET_CODE_REGEX.test(trimmed)) {
    return '';
  }
  return trimmed.toUpperCase();
}

/**
 * Validates a SEP-0002 Stellar Tag (`name*domain`).
 *
 * @param {string} raw
 * @returns {string}
 */
function parseStellarTag(raw) {
  const trimmed = raw == null ? '' : String(raw).trim().replace(/^`+/, '').replace(/`+$/, '').trim();
  if (!trimmed || /\s/.test(trimmed)) {
    return '';
  }
  const parts = trimmed.split('*');
  if (parts.length !== 2) {
    return '';
  }
  const [name, domain] = parts;
  if (!name || !domain || !DOMAIN_REGEX.test(domain)) {
    return '';
  }
  return `${name}*${domain}`;
}

/**
 * Extracts `bounty:<amount>` and optional `bounty-asset:<CODE>` from PR labels.
 *
 * @param {Array<string | { name?: string }>} labels
 * @param {string} defaultAsset
 * @param {(msg: string) => void} warn
 * @returns {{ amount: string, asset: string, assetInvalid: boolean }}
 */
function extractLabelsInfo(labels, defaultAsset, warn) {
  const list = Array.isArray(labels) ? labels : [];
  let amount = '';
  let asset = '';
  let assetInvalid = false;

  for (const entry of list) {
    const name = typeof entry === 'string'
      ? entry.trim()
      : (entry && typeof entry.name === 'string' ? entry.name.trim() : '');

    if (!name) {
      continue;
    }

    if (/^bounty:/i.test(name)) {
      const value = name.slice('bounty:'.length).trim();
      const parsed = parseBountyAmount(value);
      if (!parsed) {
        warn(`Ignoring malformed bounty label "${name}". Expected positive amount like "bounty:50".`);
      } else if (!amount) {
        amount = parsed;
      } else {
        warn(`Multiple bounty:<amount> labels found; keeping "${amount}" and ignoring "${name}".`);
      }
      continue;
    }

    if (/^bounty-asset:/i.test(name)) {
      const value = name.slice('bounty-asset:'.length).trim();
      const parsed = parseBountyAsset(value);
      if (!parsed) {
        assetInvalid = true;
        warn(`Malformed bounty-asset label "${name}". Expected asset code like "bounty-asset:USDC".`);
      } else if (!asset) {
        asset = parsed;
      } else {
        warn(`Multiple bounty-asset:<CODE> labels found; keeping "${asset}" and ignoring "${name}".`);
      }
    }
  }

  if (assetInvalid) {
    return { amount, asset: '', assetInvalid: true };
  }

  if (!asset) {
    const normalizedDefault = parseBountyAsset(defaultAsset);
    if (!normalizedDefault) {
      warn(`Invalid default-asset "${defaultAsset}".`);
      return { amount, asset: '', assetInvalid: true };
    }
    asset = amount ? normalizedDefault : '';
  }

  return { amount, asset, assetInvalid: false };
}

/**
 * Extracts a `Stellar Tag: <tag>` line from a pull request body.
 *
 * @param {string} body
 * @param {(msg: string) => void} warn
 * @returns {string}
 */
function extractTagFromBody(body, warn) {
  if (typeof body !== 'string' || !body.trim()) {
    return '';
  }

  const lines = body.split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(BODY_TAG_LINE_REGEX);
    if (!match) {
      continue;
    }
    const candidate = match[1].trim();
    const parsed = parseStellarTag(candidate);
    if (parsed) {
      return parsed;
    }
    warn(`Malformed Stellar Tag in PR body: "${candidate}". Expected format "<name>*<domain>".`);
    return '';
  }

  return '';
}

/**
 * Looks up a GitHub login in an optional JSON mapping file (`{ "login": "tag" }`).
 *
 * @param {string} login
 * @param {string} mappingFilePath
 * @param {(msg: string) => void} warn
 * @param {typeof fs} [fsImpl]
 * @returns {string}
 */
function lookupTagInMappingFile(login, mappingFilePath, warn, fsImpl = fs) {
  const trimmedLogin = typeof login === 'string' ? login.trim() : '';
  const trimmedPath = typeof mappingFilePath === 'string' ? mappingFilePath.trim() : '';
  if (!trimmedLogin || !trimmedPath) {
    return '';
  }

  if (!fsImpl.existsSync(trimmedPath)) {
    return '';
  }

  let parsedMap;
  try {
    const raw = fsImpl.readFileSync(trimmedPath, 'utf8');
    parsedMap = JSON.parse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    warn(`Failed to parse mapping file "${trimmedPath}": ${reason}`);
    return '';
  }

  if (!parsedMap || typeof parsedMap !== 'object' || Array.isArray(parsedMap)) {
    warn(`Mapping file "${trimmedPath}" must contain a JSON object mapping GitHub logins to Stellar Tags.`);
    return '';
  }

  let rawTag = Object.prototype.hasOwnProperty.call(parsedMap, trimmedLogin)
    ? parsedMap[trimmedLogin]
    : undefined;

  if (rawTag === undefined) {
    const lowerLogin = trimmedLogin.toLowerCase();
    for (const [key, value] of Object.entries(parsedMap)) {
      if (key.toLowerCase() === lowerLogin) {
        rawTag = value;
        break;
      }
    }
  }

  if (rawTag === undefined) {
    return '';
  }

  if (typeof rawTag !== 'string') {
    warn(`Malformed mapping entry for "${trimmedLogin}" in "${trimmedPath}": expected a string.`);
    return '';
  }

  const parsedTag = parseStellarTag(rawTag);
  if (!parsedTag) {
    warn(`Malformed Stellar Tag "${rawTag}" for "${trimmedLogin}" in "${trimmedPath}".`);
    return '';
  }

  return parsedTag;
}

/**
 * Extracts bounty info (amount, asset, tag, found) from a GitHub event payload.
 *
 * @param {object} options
 * @param {object} options.payload - Parsed GitHub event JSON payload.
 * @param {string} [options.mappingFile] - Optional path to `.github/stellar-tags.json`.
 * @param {string} [options.defaultAsset] - Default asset when no `bounty-asset:<CODE>` label is set.
 * @param {(msg: string) => void} [options.warn] - Warning logger.
 * @param {typeof fs} [options.fsImpl] - Filesystem implementation for testing.
 * @returns {{ amount: string, asset: string, tag: string, found: boolean }}
 */
function extractBountyInfo({
  payload,
  mappingFile = DEFAULT_MAPPING_FILE,
  defaultAsset = DEFAULT_ASSET,
  warn = () => {},
  fsImpl = fs,
} = {}) {
  const pr = payload && typeof payload === 'object' ? payload.pull_request : null;
  if (!pr || typeof pr !== 'object') {
    return { amount: '', asset: '', tag: '', found: false };
  }

  const { amount, asset, assetInvalid } = extractLabelsInfo(pr.labels, defaultAsset, warn);

  let tag = extractTagFromBody(pr.body, warn);
  if (!tag) {
    const authorLogin = pr.user && typeof pr.user.login === 'string' ? pr.user.login : '';
    tag = lookupTagInMappingFile(authorLogin, mappingFile, warn, fsImpl);
  }

  const found = Boolean(amount && asset && !assetInvalid && tag);

  return {
    amount,
    asset: assetInvalid ? '' : asset,
    tag,
    found,
  };
}

/**
 * GitHub Action entrypoint.
 *
 * @param {object} [deps]
 * @param {typeof core} [deps.coreImpl]
 * @param {Record<string, string|undefined>} [deps.env]
 * @param {typeof fs} [deps.fsImpl]
 */
function run({ coreImpl = core, env = process.env, fsImpl = fs } = {}) {
  try {
    const mappingFile = coreImpl.getInput('mapping-file') || DEFAULT_MAPPING_FILE;
    const defaultAsset = coreImpl.getInput('default-asset') || DEFAULT_ASSET;
    const eventPath = (coreImpl.getInput('event-path') || env.GITHUB_EVENT_PATH || '').trim();

    if (!eventPath) {
      throw new Error('Missing GitHub event payload path (set GITHUB_EVENT_PATH or input event-path).');
    }

    let payload;
    try {
      const raw = fsImpl.readFileSync(eventPath, 'utf8');
      payload = JSON.parse(raw);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to read GitHub event payload at "${eventPath}": ${reason}`, { cause: err });
    }

    const result = extractBountyInfo({
      payload,
      mappingFile,
      defaultAsset,
      warn: (msg) => coreImpl.warning(msg),
      fsImpl,
    });

    coreImpl.setOutput('amount', result.amount);
    coreImpl.setOutput('asset', result.asset);
    coreImpl.setOutput('tag', result.tag);
    coreImpl.setOutput('found', result.found ? 'true' : 'false');

    if (result.found) {
      coreImpl.info(`Found bounty: ${result.amount} ${result.asset} -> ${result.tag}`);
    } else {
      coreImpl.info('No complete bounty info found on this pull request.');
    }

    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    coreImpl.setFailed(message);
    return null;
  }
}

module.exports = {
  DEFAULT_MAPPING_FILE,
  DEFAULT_ASSET,
  parseBountyAmount,
  parseBountyAsset,
  parseStellarTag,
  extractBountyInfo,
  run,
};
