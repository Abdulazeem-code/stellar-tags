import { parse } from 'smol-toml';

const PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;
const HTTPS_RE = /^https:\/\//i;

function normalizeDomain(domain) {
  if (/^https?:\/\//i.test(domain)) {
    return new URL(domain).hostname;
  }
  return domain.replace(/^\/+|\/+$/g, '').replace(/\/.*/, '');
}

function isValidUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateSep1Fields(document) {
  const errors = [];
  const required = [
    'FEDERATION_SERVER',
    'SIGNING_KEY',
    'WEB_AUTH_ENDPOINT',
    'NETWORK_PASSPHRASE',
  ];

  for (const field of required) {
    if (typeof document[field] !== 'string' || !document[field].trim()) {
      errors.push(`Missing or invalid ${field}`);
    }
  }

  if (typeof document.FEDERATION_SERVER === 'string' &&
      !isValidUrl(document.FEDERATION_SERVER)) {
    errors.push('FEDERATION_SERVER must be an HTTPS URL');
  }
  if (typeof document.WEB_AUTH_ENDPOINT === 'string' &&
      !isValidUrl(document.WEB_AUTH_ENDPOINT)) {
    errors.push('WEB_AUTH_ENDPOINT must be an HTTPS URL');
  }
  if (typeof document.SIGNING_KEY === 'string' &&
      !PUBLIC_KEY_RE.test(document.SIGNING_KEY)) {
    errors.push('SIGNING_KEY must be a valid Stellar public key');
  }
  if (typeof document.NETWORK_PASSPHRASE === 'string' &&
      !document.NETWORK_PASSPHRASE.trim()) {
    errors.push('NETWORK_PASSPHRASE must not be empty');
  }

  return errors;
}

export async function validateDocument(document, federationFetch = globalThis.fetch) {
  const errors = validateSep1Fields(document);

  if (typeof document.FEDERATION_SERVER === 'string' &&
      isValidUrl(document.FEDERATION_SERVER)) {
    try {
      const response = await federationFetch(document.FEDERATION_SERVER, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(
          Number(process.env.VALIDATOR_TIMEOUT_MS) || 10000,
        ),
      });
      if (!response.ok) {
        errors.push(
          `FEDERATION_SERVER returned HTTP ${response.status}`,
        );
      }
    } catch {
      errors.push('FEDERATION_SERVER is unreachable');
    }
  }

  return errors;
}

export async function validateDomain(domain, options = {}) {
  const normalized = normalizeDomain(domain);
  const errors = [];
  const fetchImpl = options.fetch ?? globalThis.fetch;
  let response;

  if (!normalized) {
    return { ok: false, domain: '', errors: ['Domain is required'] };
  }

  try {
    response = await fetchImpl(`https://${normalized}/.well-known/stellar.toml`, {
      headers: { Accept: 'application/toml, text/plain' },
      signal: AbortSignal.timeout(
        options.timeoutMs ??
          (Number(process.env.VALIDATOR_TIMEOUT_MS) || 10000),
      ),
    });
  } catch {
    return {
      ok: false,
      domain: normalized,
      errors: [`Could not fetch stellar.toml from https://${normalized}/.well-known/stellar.toml`],
    };
  }

  if (!response.ok) {
    errors.push(`stellar.toml returned HTTP ${response.status}`);
  }

  if (!response.headers) {
    errors.push('Response headers are unavailable');
  } else {
    const cors = response.headers.get('access-control-allow-origin');
    if (cors !== '*') errors.push('Missing CORS header Access-Control-Allow-Origin: *');

    const contentType = response.headers.get('content-type') || '';
    if (!/^(application\/toml|text\/plain|text\/x-toml)/i.test(contentType)) {
      errors.push('Invalid content type; expected application/toml or text/plain');
    }
  }

  let document;
  const body = await response.text();
  try {
    document = parse(body);
  } catch {
    errors.push('Invalid TOML');
  }

  if (document) {
    const documentErrors = await validateDocument(
      document,
      options.federationFetch ?? fetchImpl,
    );
    errors.push(...documentErrors);
  }

  return { ok: errors.length === 0, domain: normalized, errors };
}
