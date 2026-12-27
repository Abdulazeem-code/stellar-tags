'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeTag,
  isValidTag,
  shortenAddress,
  resolveTag,
} = require('../src/services/federation');

const TEST_ADDRESS = 'GDQ4X7B2QWYRDB6S2Y5R6G6U4E6U6C7G6U6C7G6U6C7G6U6C7G6U6C7G';

test('normalizeTag appends default domain when missing', () => {
  assert.equal(normalizeTag('alice', 'stellar-tags.onrender.com'), 'alice*stellar-tags.onrender.com');
  assert.equal(normalizeTag('ALICE', 'stellar-tags.onrender.com'), 'alice*stellar-tags.onrender.com');
  assert.equal(normalizeTag('bob*custom.org', 'stellar-tags.onrender.com'), 'bob*custom.org');
});

test('isValidTag checks name*domain format', () => {
  assert.equal(isValidTag('alice*stellar-tags.onrender.com'), true);
  assert.equal(isValidTag('alice*localhost'), true);
  assert.equal(isValidTag('*localhost'), false);
  assert.equal(isValidTag('alice*'), false);
  assert.equal(isValidTag('alice*b*c'), false);
  assert.equal(isValidTag('alice tag*localhost'), false);
});

test('shortenAddress formats public key', () => {
  assert.equal(shortenAddress(TEST_ADDRESS), 'GDQ4X7...6U6C7G');
  assert.equal(shortenAddress('short'), 'short');
  assert.equal(shortenAddress(''), '');
});

test('resolveTag resolves name*domain via mocked federation API', async () => {
  const mockConfig = {
    apiBase: 'https://mock-api.example',
    domain: 'stellar-tags.onrender.com',
  };

  const mockFetch = async (url) => {
    assert.match(url, /^https:\/\/mock-api\.example\/federation\?/);
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get('q'), 'alice*stellar-tags.onrender.com');
    assert.equal(parsed.searchParams.get('type'), 'name');

    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        stellar_address: TEST_ADDRESS,
        account_id: TEST_ADDRESS,
        memo_type: 'text',
        memo: 'Invoice42',
      }),
    };
  };

  const res = await resolveTag('alice', mockConfig, mockFetch);
  assert.equal(res.tag, 'alice*stellar-tags.onrender.com');
  assert.equal(res.accountId, TEST_ADDRESS);
  assert.equal(res.memo, 'Invoice42');
  assert.equal(res.memoType, 'text');
});

test('resolveTag performs reverse lookup when given a Stellar G... address', async () => {
  const mockConfig = {
    apiBase: 'https://mock-api.example',
    domain: 'stellar-tags.onrender.com',
  };

  const mockFetch = async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get('q'), TEST_ADDRESS);
    assert.equal(parsed.searchParams.get('type'), 'id');

    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        stellar_address: 'alice*stellar-tags.onrender.com',
        account_id: TEST_ADDRESS,
      }),
    };
  };

  const res = await resolveTag(TEST_ADDRESS, mockConfig, mockFetch);
  assert.equal(res.tag, 'alice*stellar-tags.onrender.com');
  assert.equal(res.accountId, TEST_ADDRESS);
});

test('resolveTag throws TAG_NOT_FOUND on 404', async () => {
  const mockConfig = {
    apiBase: 'https://mock-api.example',
    domain: 'stellar-tags.onrender.com',
  };

  const mockFetch = async () => ({
    ok: false,
    status: 404,
    text: async () => JSON.stringify({
      success: false,
      error: { code: 'NOT_FOUND', message: 'Name tag not found' },
    }),
  });

  await assert.rejects(
    () => resolveTag('missing', mockConfig, mockFetch),
    (err) => err.code === 'TAG_NOT_FOUND',
  );
});

test('resolveTag throws TAG_BLOCKED on 403', async () => {
  const mockConfig = {
    apiBase: 'https://mock-api.example',
    domain: 'stellar-tags.onrender.com',
  };

  const mockFetch = async () => ({
    ok: false,
    status: 403,
    text: async () => JSON.stringify({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Address is blocked' },
    }),
  });

  await assert.rejects(
    () => resolveTag('blocked', mockConfig, mockFetch),
    (err) => err.code === 'TAG_BLOCKED',
  );
});

test('resolveTag throws SERVICE_UNAVAILABLE on network failure', async () => {
  const mockConfig = {
    apiBase: 'https://mock-api.example',
    domain: 'stellar-tags.onrender.com',
  };

  const mockFetch = async () => {
    throw new Error('ECONNREFUSED');
  };

  await assert.rejects(
    () => resolveTag('alice', mockConfig, mockFetch),
    (err) => err.code === 'SERVICE_UNAVAILABLE',
  );
});

test('resolveTag rejects malformed tag before fetching', async () => {
  let called = false;
  const mockFetch = async () => {
    called = true;
  };

  await assert.rejects(
    () => resolveTag('bad*tag*extra', { apiBase: 'https://mock-api.example', domain: 'd' }, mockFetch),
    (err) => err.code === 'INVALID_TAG',
  );
  assert.equal(called, false);
});
