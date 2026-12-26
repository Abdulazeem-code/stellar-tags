'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateAmount,
  parseAsset,
  buildSep7PayUri,
  buildPayLink,
} = require('../src/services/sep7');

const TEST_DESTINATION = 'GDQ4X7B2QWYRDB6S2Y5R6G6U4E6U6C7G6U6C7G6U6C7G6U6C7G6U6C7G';
const TEST_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

test('validateAmount accepts positive decimals up to 7 places', () => {
  assert.equal(validateAmount('10').valid, true);
  assert.equal(validateAmount('0.5').valid, true);
  assert.equal(validateAmount('123.1234567').valid, true);
});

test('validateAmount rejects invalid amounts', () => {
  for (const bad of ['0', '0.00', '-5', '1.12345678', '1e3', 'abc', '']) {
    assert.equal(validateAmount(bad).valid, false, `Expected ${bad} to be invalid`);
  }
});

test('parseAsset handles XLM, native, and CODE:ISSUER', () => {
  assert.deepEqual(parseAsset(), {
    valid: true,
    isNative: true,
    assetCode: 'XLM',
    normalizedAsset: 'XLM',
  });
  assert.deepEqual(parseAsset('native'), {
    valid: true,
    isNative: true,
    assetCode: 'XLM',
    normalizedAsset: 'XLM',
  });
  assert.deepEqual(parseAsset(`USDC:${TEST_ISSUER}`), {
    valid: true,
    isNative: false,
    assetCode: 'USDC',
    assetIssuer: TEST_ISSUER,
    normalizedAsset: `USDC:${TEST_ISSUER}`,
  });
});

test('parseAsset rejects missing issuer or invalid codes', () => {
  assert.equal(parseAsset('USDC').valid, false);
  assert.equal(parseAsset(`TOOLONGASSETCODE:${TEST_ISSUER}`).valid, false);
  assert.equal(parseAsset('USDC:INVALID_ISSUER').valid, false);
});

test('buildSep7PayUri builds valid native XLM URI on testnet', () => {
  const uri = buildSep7PayUri({
    destination: TEST_DESTINATION,
    amount: '10.5',
    network: 'testnet',
  });

  assert.ok(uri.startsWith('web+stellar:pay?'));
  assert.ok(!uri.split('?')[1].includes('+'));
  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('destination'), TEST_DESTINATION);
  assert.equal(parsed.searchParams.get('amount'), '10.5');
  assert.equal(parsed.searchParams.get('asset_code'), null);
  assert.equal(parsed.searchParams.get('asset_issuer'), null);
  assert.equal(parsed.searchParams.get('network_passphrase'), 'Test SDF Network ; September 2015');
});

test('buildSep7PayUri builds issued asset URI with SEP-0007 memo types', () => {
  const uri = buildSep7PayUri({
    destination: TEST_DESTINATION,
    amount: '25',
    asset: `USDC:${TEST_ISSUER}`,
    memo: 'Order #42',
    memoType: 'text',
    network: 'public',
  });

  const parsed = new URL(uri);
  assert.equal(parsed.searchParams.get('destination'), TEST_DESTINATION);
  assert.equal(parsed.searchParams.get('amount'), '25');
  assert.equal(parsed.searchParams.get('asset_code'), 'USDC');
  assert.equal(parsed.searchParams.get('asset_issuer'), TEST_ISSUER);
  assert.equal(parsed.searchParams.get('memo'), 'Order #42');
  assert.equal(parsed.searchParams.get('memo_type'), 'MEMO_TEXT');
  assert.equal(parsed.searchParams.get('network_passphrase'), null);
});

test('buildSep7PayUri base64-encodes hash memos and uses MEMO_ID / MEMO_HASH', () => {
  const hexMemo = 'ab'.repeat(32);
  const hashUri = buildSep7PayUri({
    destination: TEST_DESTINATION,
    amount: '1',
    memo: hexMemo,
    memoType: 'hash',
    network: 'public',
  });

  const hashParams = new URL(hashUri).searchParams;
  assert.equal(hashParams.get('memo_type'), 'MEMO_HASH');
  assert.equal(hashParams.get('memo'), Buffer.from(hexMemo, 'hex').toString('base64'));

  const idUri = buildSep7PayUri({
    destination: TEST_DESTINATION,
    amount: '1',
    memo: '987654321',
    memoType: 'id',
    network: 'public',
  });
  const idParams = new URL(idUri).searchParams;
  assert.equal(idParams.get('memo_type'), 'MEMO_ID');
  assert.equal(idParams.get('memo'), '987654321');
});

test('buildPayLink builds HTTPS pay URL matching Stellar Tags format', () => {
  const xlmLink = buildPayLink({
    baseUrl: 'https://stellar-tags.onrender.com',
    tag: 'Alice*stellar-tags.onrender.com',
    amount: '12.5',
    memo: 'invoice-1',
    memoType: 'text',
  });

  const parsedXlm = new URL(xlmLink);
  assert.equal(parsedXlm.origin, 'https://stellar-tags.onrender.com');
  assert.equal(parsedXlm.pathname, '/pay/alice');
  assert.equal(parsedXlm.searchParams.get('amount'), '12.5');
  assert.equal(parsedXlm.searchParams.get('asset'), null);
  assert.equal(parsedXlm.searchParams.get('memo'), 'invoice-1');
  assert.equal(parsedXlm.searchParams.get('memoType'), 'text');

  const usdcLink = buildPayLink({
    baseUrl: 'https://stellar-tags.onrender.com',
    tag: 'bob',
    amount: '50',
    asset: `USDC:${TEST_ISSUER}`,
  });

  const parsedUsdc = new URL(usdcLink);
  assert.equal(parsedUsdc.pathname, '/pay/bob');
  assert.equal(parsedUsdc.searchParams.get('asset'), `USDC:${TEST_ISSUER}`);
});
