import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  DEFAULT_API_BASE_URL,
  handleLookupAddress,
  handleResolveTag,
  normalizeBaseUrl,
} from '../src/tools.js';
import { createFederationServer } from '../src/server.js';

const VALID_ADDRESS = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const SECRET_LIKE_KEY = 'SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function mockFetchResponse(status: number, body: unknown, statusText = 'OK'): Response {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    async text() {
      return raw;
    },
  } as unknown as Response;
}

describe('normalizeBaseUrl', () => {
  it('defaults to the public testnet URL and preserves /api/v1 prefixes', () => {
    assert.equal(normalizeBaseUrl(undefined), DEFAULT_API_BASE_URL);
    assert.equal(
      normalizeBaseUrl('https://stellar-tags.onrender.com/api/v1/'),
      'https://stellar-tags.onrender.com/api/v1'
    );
    assert.throws(() => normalizeBaseUrl('ftp://example.com'), /protocol/);
    assert.throws(() => normalizeBaseUrl('not-a-url'), /Invalid Stellar Tags API base URL/);
  });
});

describe('handleResolveTag', () => {
  it('resolves a valid Stellar Tag with memo and memo_type', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrls.push(String(url));
      return mockFetchResponse(200, {
        stellar_address: 'alice*stellar-tags.onrender.com',
        account_id: VALID_ADDRESS,
        memo_type: 'text',
        memo: 'invoice-123',
      });
    }) as typeof fetch;

    const result = await handleResolveTag(
      { tag: 'alice*stellar-tags.onrender.com' },
      { apiBaseUrl: 'https://stellar-tags.onrender.com/api/v1/', fetchImpl }
    );

    assert.equal(result.isError, undefined);
    assert.equal(
      requestedUrls[0],
      'https://stellar-tags.onrender.com/api/v1/federation?q=alice*stellar-tags.onrender.com&type=name'
    );
    const parsed = JSON.parse(result.content[0].text);
    assert.deepEqual(parsed, {
      stellar_address: 'alice*stellar-tags.onrender.com',
      account_id: VALID_ADDRESS,
      memo_type: 'text',
      memo: 'invoice-123',
    });
  });

  it('omits memo fields when the federation server does not return them', async () => {
    const fetchImpl = (async () =>
      mockFetchResponse(200, {
        stellar_address: 'bob*stellar-tags.onrender.com',
        account_id: VALID_ADDRESS,
      })) as typeof fetch;

    const result = await handleResolveTag({ tag: 'bob*stellar-tags.onrender.com' }, { fetchImpl });

    assert.equal(result.isError, undefined);
    const parsed = JSON.parse(result.content[0].text);
    assert.deepEqual(parsed, {
      stellar_address: 'bob*stellar-tags.onrender.com',
      account_id: VALID_ADDRESS,
    });
  });

  it('returns an error result when tag is unknown (404)', async () => {
    const fetchImpl = (async () =>
      mockFetchResponse(404, {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Tag not found' },
      }, 'Not Found')) as typeof fetch;

    const result = await handleResolveTag({ tag: 'ghost*stellar-tags.onrender.com' }, { fetchImpl });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Unknown Stellar Tag "ghost\*stellar-tags\.onrender\.com"/);
    assert.match(result.content[0].text, /Tag not found/);
  });

  it('validates tag input before making any network request', async () => {
    let fetchCalled = false;
    const fetchImpl = (async () => {
      fetchCalled = true;
      return mockFetchResponse(200, {});
    }) as typeof fetch;

    for (const invalid of [{ tag: '' }, { tag: 'alice' }, { tag: 'alice*bad domain' }, { tag: '*example.com' }, {}]) {
      const result = await handleResolveTag(invalid, { fetchImpl });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /Invalid arguments for resolve_tag/);
    }
    assert.equal(fetchCalled, false);
  });

  it('handles HTTP 5xx and network errors gracefully', async () => {
    const fetch503 = (async () =>
      mockFetchResponse(503, {
        success: false,
        error: { code: 'SERVICE_UNAVAILABLE', message: 'Backend unavailable' },
      }, 'Service Unavailable')) as typeof fetch;

    const res503 = await handleResolveTag({ tag: 'alice*example.com' }, { fetchImpl: fetch503 });
    assert.equal(res503.isError, true);
    assert.match(res503.content[0].text, /HTTP 503 SERVICE_UNAVAILABLE/);

    const fetchErr = (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch;

    const resErr = await handleResolveTag({ tag: 'alice*example.com' }, { fetchImpl: fetchErr });
    assert.equal(resErr.isError, true);
    assert.match(resErr.content[0].text, /Network error.*ECONNRESET/);
  });
});

describe('handleLookupAddress', () => {
  it('returns the primary Stellar Tag for a valid Stellar address', async () => {
    const requestedUrls: string[] = [];
    const fetchImpl = (async (url: string | URL | Request) => {
      requestedUrls.push(String(url));
      return mockFetchResponse(200, {
        username: 'alice*stellar-tags.onrender.com',
        address: VALID_ADDRESS,
      });
    }) as typeof fetch;

    const result = await handleLookupAddress({ address: VALID_ADDRESS }, { fetchImpl });

    assert.equal(result.isError, undefined);
    assert.equal(
      requestedUrls[0],
      `https://stellar-tags.onrender.com/lookup?address=${VALID_ADDRESS}`
    );
    const parsed = JSON.parse(result.content[0].text);
    assert.deepEqual(parsed, {
      username: 'alice*stellar-tags.onrender.com',
      address: VALID_ADDRESS,
    });
  });

  it('returns an error result when no tag is registered for the address (404)', async () => {
    const fetchImpl = (async () =>
      mockFetchResponse(404, {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Address not registered' },
      }, 'Not Found')) as typeof fetch;

    const result = await handleLookupAddress({ address: VALID_ADDRESS }, { fetchImpl });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /No Stellar Tag registered for address/);
  });

  it('rejects malformed addresses and secret keys before calling fetch', async () => {
    let fetchCalled = false;
    const fetchImpl = (async () => {
      fetchCalled = true;
      return mockFetchResponse(200, {});
    }) as typeof fetch;

    for (const invalid of [
      { address: '' },
      { address: 'not-a-key' },
      { address: SECRET_LIKE_KEY },
      { address: 'GSHORT' },
      {},
    ]) {
      const result = await handleLookupAddress(invalid, { fetchImpl });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /Invalid arguments for lookup_address/);
    }
    assert.equal(fetchCalled, false);
  });
});

describe('createFederationServer (MCP protocol integration)', () => {
  it('exposes resolve_tag and lookup_address tools over MCP transport', async () => {
    const fetchImpl = (async (url: string | URL | Request) => {
      const href = String(url);
      if (href.includes('/federation?')) {
        return mockFetchResponse(200, {
          stellar_address: 'alice*stellar-tags.onrender.com',
          account_id: VALID_ADDRESS,
        });
      }
      if (href.includes('/lookup?')) {
        return mockFetchResponse(200, {
          username: 'alice*stellar-tags.onrender.com',
          address: VALID_ADDRESS,
        });
      }
      return mockFetchResponse(404, { success: false, error: { code: 'NOT_FOUND', message: 'Not found' } });
    }) as typeof fetch;

    const server = createFederationServer({
      apiBaseUrl: 'https://stellar-tags.onrender.com',
      fetchImpl,
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const toolsList = await client.listTools();
      const toolNames = toolsList.tools.map((t) => t.name).sort();
      assert.deepEqual(toolNames, ['lookup_address', 'resolve_tag']);

      const resolveRes = await client.callTool({
        name: 'resolve_tag',
        arguments: { tag: 'alice*stellar-tags.onrender.com' },
      });
      assert.equal(resolveRes.isError, undefined);
      const resolveContent = resolveRes.content as Array<{ type: string; text: string }>;
      assert.equal(JSON.parse(resolveContent[0].text).account_id, VALID_ADDRESS);

      const lookupRes = await client.callTool({
        name: 'lookup_address',
        arguments: { address: VALID_ADDRESS },
      });
      assert.equal(lookupRes.isError, undefined);
      const lookupContent = lookupRes.content as Array<{ type: string; text: string }>;
      assert.equal(JSON.parse(lookupContent[0].text).username, 'alice*stellar-tags.onrender.com');
    } finally {
      await client.close();
      await server.close();
    }
  });
});
