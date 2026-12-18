'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_API_BASE_URL, normalizeBaseUrl, resolveTag, run } = require('../src/resolve');

/**
 * Helper to construct a minimal Fetch-like Response object.
 */
function mockResponse({ status = 200, statusText = 'OK', body = '' } = {}) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    async text() {
      return raw;
    },
  };
}

describe('normalizeBaseUrl', () => {
  it('defaults to the public testnet URL when omitted or empty', () => {
    assert.equal(normalizeBaseUrl(undefined), DEFAULT_API_BASE_URL);
    assert.equal(normalizeBaseUrl(''), DEFAULT_API_BASE_URL);
    assert.equal(normalizeBaseUrl('   '), DEFAULT_API_BASE_URL);
  });

  it('strips trailing slashes and preserves /api/v1 path prefix', () => {
    assert.equal(
      normalizeBaseUrl('https://stellar-tags.onrender.com///'),
      'https://stellar-tags.onrender.com'
    );
    assert.equal(
      normalizeBaseUrl('https://stellar-tags.onrender.com/api/v1/'),
      'https://stellar-tags.onrender.com/api/v1'
    );
  });

  it('rejects non-http(s) and malformed URLs', () => {
    assert.throws(() => normalizeBaseUrl('not-a-url'), /not a valid URL/);
    assert.throws(() => normalizeBaseUrl('ftp://example.com'), /protocol must be http or https/);
  });
});

describe('resolveTag', () => {
  it('resolves a tag with account_id, memo, and memo_type', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      return mockResponse({
        status: 200,
        body: {
          stellar_address: 'alice*stellar-tags.onrender.com',
          account_id: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
          memo_type: 'text',
          memo: 'bounty-42',
        },
      });
    };

    const result = await resolveTag({
      tag: 'alice*stellar-tags.onrender.com',
      apiBaseUrl: 'https://stellar-tags.onrender.com',
      fetchImpl,
    });

    assert.deepEqual(result, {
      accountId: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
      memo: 'bounty-42',
      memoType: 'text',
      stellarAddress: 'alice*stellar-tags.onrender.com',
    });

    assert.equal(calls.length, 1);
    assert.equal(
      calls[0].url,
      'https://stellar-tags.onrender.com/federation?q=alice*stellar-tags.onrender.com&type=name'
    );
    assert.equal(calls[0].init.method, 'GET');
    assert.equal(calls[0].init.headers.Accept, 'application/json');
  });

  it('returns empty strings when memo and memo_type are omitted', async () => {
    const fetchImpl = async () => mockResponse({
      status: 200,
      body: {
        stellar_address: 'bob*stellar-tags.onrender.com',
        account_id: 'GB3JDWCQJLWMJJ3K5P2Q2L7X6A3K3M6G6L7Z4T4V2N5Y5J3R2T5X2Q2Z',
      },
    });

    const result = await resolveTag({
      tag: 'bob*stellar-tags.onrender.com',
      fetchImpl,
    });

    assert.equal(result.accountId, 'GB3JDWCQJLWMJJ3K5P2Q2L7X6A3K3M6G6L7Z4T4V2N5Y5J3R2T5X2Q2Z');
    assert.equal(result.memo, '');
    assert.equal(result.memoType, '');
  });

  it('preserves /api/v1 base URL path prefix', async () => {
    let requestedUrl = '';
    const fetchImpl = async (url) => {
      requestedUrl = url;
      return mockResponse({
        status: 200,
        body: {
          account_id: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        },
      });
    };

    await resolveTag({
      tag: 'dev*stellar-tags.onrender.com',
      apiBaseUrl: 'https://stellar-tags.onrender.com/api/v1/',
      fetchImpl,
    });

    assert.equal(
      requestedUrl,
      'https://stellar-tags.onrender.com/api/v1/federation?q=dev*stellar-tags.onrender.com&type=name'
    );
  });

  it('fails with a clear message when the tag is unknown (404 API error envelope)', async () => {
    const fetchImpl = async () => mockResponse({
      status: 404,
      statusText: 'Not Found',
      body: {
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'No account registered for tag',
        },
      },
    });

    await assert.rejects(
      () => resolveTag({ tag: 'ghost*stellar-tags.onrender.com', fetchImpl }),
      (err) => {
        assert.match(err.message, /Unknown Stellar Tag "ghost\*stellar-tags\.onrender\.com"/);
        assert.match(err.message, /No account registered for tag/);
        return true;
      }
    );
  });

  it('fails with a clear message when 404 returns non-JSON body', async () => {
    const fetchImpl = async () => mockResponse({
      status: 404,
      statusText: 'Not Found',
      body: 'Not Found',
    });

    await assert.rejects(
      () => resolveTag({ tag: 'missing*example.com', fetchImpl }),
      /Unknown Stellar Tag "missing\*example\.com": tag was not found/
    );
  });

  it('fails with a clear message on non-404 HTTP errors', async () => {
    const fetchImpl = async () => mockResponse({
      status: 503,
      statusText: 'Service Unavailable',
      body: {
        success: false,
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Database temporarily unavailable',
        },
      },
    });

    await assert.rejects(
      () => resolveTag({ tag: 'alice*example.com', fetchImpl }),
      /Failed to resolve Stellar Tag "alice\*example\.com" \(HTTP 503 SERVICE_UNAVAILABLE\): Database temporarily unavailable/
    );
  });

  it('fails when response is missing account_id', async () => {
    const fetchImpl = async () => mockResponse({
      status: 200,
      body: { stellar_address: 'alice*example.com' },
    });

    await assert.rejects(
      () => resolveTag({ tag: 'alice*example.com', fetchImpl }),
      /missing account_id/
    );
  });

  it('fails when response is not valid JSON', async () => {
    const fetchImpl = async () => mockResponse({
      status: 200,
      body: '<html>oops</html>',
    });

    await assert.rejects(
      () => resolveTag({ tag: 'alice*example.com', fetchImpl }),
      /Invalid JSON response/
    );
  });

  it('fails when tag is empty or whitespace', async () => {
    await assert.rejects(
      () => resolveTag({ tag: '   ', fetchImpl: async () => mockResponse() }),
      /Input 'tag' is required/
    );
  });

  it('wraps network errors clearly', async () => {
    const fetchImpl = async () => {
      throw new Error('ECONNREFUSED');
    };

    await assert.rejects(
      () => resolveTag({ tag: 'alice*example.com', fetchImpl }),
      /Network error while resolving Stellar Tag "alice\*example\.com": ECONNREFUSED/
    );
  });
});

describe('run (GitHub Action entrypoint)', () => {
  function createMockCore(inputs) {
    const outputs = {};
    const infos = [];
    const failures = [];
    return {
      outputs,
      infos,
      failures,
      getInput(name) {
        return inputs[name] || '';
      },
      setOutput(name, value) {
        outputs[name] = value;
      },
      info(message) {
        infos.push(message);
      },
      setFailed(message) {
        failures.push(message);
      },
    };
  }

  it('sets account-id, memo, and memo-type outputs on success', async () => {
    const coreImpl = createMockCore({
      tag: 'alice*stellar-tags.onrender.com',
      'api-base-url': 'https://stellar-tags.onrender.com',
    });
    const fetchImpl = async () => mockResponse({
      status: 200,
      body: {
        stellar_address: 'alice*stellar-tags.onrender.com',
        account_id: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        memo: '12345',
        memo_type: 'id',
      },
    });

    await run({ coreImpl, fetchImpl });

    assert.deepEqual(coreImpl.outputs, {
      'account-id': 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
      memo: '12345',
      'memo-type': 'id',
    });
    assert.equal(coreImpl.failures.length, 0);
    assert.equal(coreImpl.infos.length, 1);
  });

  it('calls core.setFailed when the tag cannot be resolved', async () => {
    const coreImpl = createMockCore({
      tag: 'unknown*stellar-tags.onrender.com',
    });
    const fetchImpl = async () => mockResponse({
      status: 404,
      body: {
        success: false,
        error: { code: 'NOT_FOUND', message: 'User not found' },
      },
    });

    await run({ coreImpl, fetchImpl });

    assert.deepEqual(coreImpl.outputs, {});
    assert.equal(coreImpl.failures.length, 1);
    assert.match(coreImpl.failures[0], /Unknown Stellar Tag "unknown\*stellar-tags\.onrender\.com"/);
  });
});
