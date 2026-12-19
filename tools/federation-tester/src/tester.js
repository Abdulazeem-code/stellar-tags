const PUBLIC_KEY_RE = /^G[A-Z2-7]{55}$/;
const MEMO_TYPES = new Set(['text', 'id', 'hash']);

function memoError(document) {
  const hasMemo = document.memo !== undefined && document.memo !== null;
  const hasMemoType = document.memo_type !== undefined && document.memo_type !== null;
  if (hasMemo !== hasMemoType) {
    return 'memo and memo_type must be provided together';
  }
  if (hasMemoType && !MEMO_TYPES.has(document.memo_type)) {
    return 'memo_type must be text, id, or hash';
  }
  return null;
}

function validateNameResponse(document) {
  if (!document || typeof document !== 'object') return 'Response must be a JSON object';
  if (typeof document.account_id !== 'string' ||
      !PUBLIC_KEY_RE.test(document.account_id)) {
    return 'account_id must be a valid Stellar public key';
  }
  if (typeof document.stellar_address !== 'string' ||
      !document.stellar_address.includes('*')) {
    return 'stellar_address must be a valid federation address';
  }
  return memoError(document);
}

function validateIdResponse(document) {
  if (!document || typeof document !== 'object') return 'Response must be a JSON object';
  if (typeof document.account_id !== 'string' ||
      !PUBLIC_KEY_RE.test(document.account_id)) {
    return 'account_id must be a valid Stellar public key';
  }
  if (typeof document.stellar_address !== 'string' ||
      !document.stellar_address.includes('*')) {
    return 'stellar_address must be a valid federation address';
  }
  return memoError(document);
}

async function request(fetchImpl, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    timeoutMs,
  );
  try {
    const response = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const text = await response.text();
    let body = null;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { response, body };
  } finally {
    clearTimeout(timer);
  }
}

function corsCheck(result) {
  const cors = result.response.headers.get('access-control-allow-origin');
  return {
    ok: Boolean(cors),
    detail: cors ? null : 'Missing Access-Control-Allow-Origin header',
  };
}

export async function testFederationServer(federationUrl, options = {}) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const timeoutMs =
    options.timeoutMs ??
    (Number(process.env.FEDERATION_TEST_TIMEOUT_MS) || 10000);
  const name = options.name;
  const id = options.id;
  const base = federationUrl.replace(/[?&]$/, '');
  const checks = [];

  if (!name || !id) {
    return {
      ok: false,
      url: federationUrl,
      checks: [{
        name: 'required arguments',
        ok: false,
        detail: 'Both name and id are required',
      }],
    };
  }

  const separator = base.includes('?') ? '&' : '?';

  try {
    const nameResult = await request(
      fetchImpl,
      `${base}${separator}type=name&q=${encodeURIComponent(name)}`,
      timeoutMs,
    );
    const nameValidation = nameResult.response.ok
      ? validateNameResponse(nameResult.body)
      : `Expected HTTP 200, got ${nameResult.response.status}`;
    checks.push({
      name: 'type=name',
      ok: nameValidation === null,
      detail: nameValidation,
    });
  } catch (error) {
    checks.push({
      name: 'type=name',
      ok: false,
      detail: error.name === 'AbortError'
        ? 'Request timed out'
        : 'Request failed',
    });
  }

  try {
    const idResult = await request(
      fetchImpl,
      `${base}${separator}type=id&q=${encodeURIComponent(id)}`,
      timeoutMs,
    );
    const idValidation = idResult.response.ok
      ? validateIdResponse(idResult.body)
      : `Expected HTTP 200, got ${idResult.response.status}`;
    checks.push({
      name: 'type=id',
      ok: idValidation === null,
      detail: idValidation,
    });
  } catch (error) {
    checks.push({
      name: 'type=id',
      ok: false,
      detail: error.name === 'AbortError'
        ? 'Request timed out'
        : 'Request failed',
    });
  }

  try {
    const unknown = await request(
      fetchImpl,
      `${base}${separator}type=name&q=${encodeURIComponent(`unknown-${Date.now()}*example.com`)}`,
      timeoutMs,
    );
    checks.push({
      name: 'unknown name returns 404',
      ok: unknown.response.status === 404,
      detail: unknown.response.status === 404
        ? null
        : `Expected HTTP 404, got ${unknown.response.status}`,
    });
  } catch (error) {
    checks.push({
      name: 'unknown name returns 404',
      ok: false,
      detail: error.name === 'AbortError'
        ? 'Request timed out'
        : 'Request failed',
    });
  }

  try {
    const unsupported = await request(
      fetchImpl,
      `${base}${separator}type=unsupported&q=test`,
      timeoutMs,
    );
    checks.push({
      name: 'unsupported type returns error',
      ok: unsupported.response.status >= 400,
      detail: unsupported.response.status >= 400
        ? null
        : `Expected 4xx or 5xx, got ${unsupported.response.status}`,
    });
  } catch (error) {
    checks.push({
      name: 'unsupported type returns error',
      ok: false,
      detail: error.name === 'AbortError'
        ? 'Request timed out'
        : 'Request failed',
    });
  }

  try {
    const corsResult = await request(fetchImpl, `${base}${separator}type=id&q=${encodeURIComponent(id)}`, timeoutMs);
    const cors = corsCheck(corsResult);
    checks.push({
      name: 'CORS header',
      ok: cors.ok,
      detail: cors.detail,
    });
  } catch (error) {
    checks.push({
      name: 'CORS header',
      ok: false,
      detail: error.name === 'AbortError'
        ? 'Request timed out'
        : 'Request failed',
    });
  }

  return {
    ok: checks.every((check) => check.ok),
    url: federationUrl,
    checks,
  };
}
