'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { Account, Keypair, Networks } = require('@stellar/stellar-sdk');
const {
  HORIZON_URLS,
  parseAmount,
  parseAsset,
  resolveNetworkConfig,
  payTag,
  run,
} = require('../src/pay');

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

function createMockCore(inputs = {}) {
  const outputs = {};
  const secrets = [];
  const logs = [];
  const failures = [];

  return {
    outputs,
    secrets,
    logs,
    failures,
    getInput(name) {
      return inputs[name] || '';
    },
    setOutput(name, value) {
      outputs[name] = value;
    },
    setSecret(value) {
      secrets.push(value);
    },
    info(message) {
      logs.push({ level: 'info', message: String(message) });
    },
    warning(message) {
      logs.push({ level: 'warning', message: String(message) });
    },
    error(message) {
      logs.push({ level: 'error', message: String(message) });
    },
    debug(message) {
      logs.push({ level: 'debug', message: String(message) });
    },
    setFailed(message) {
      failures.push(String(message));
    },
  };
}

function createMockHorizon({
  hash = 'abc123deadbeef00000000000000000000000000000000000000000000000000',
  baseFee = 100,
  submitError = null,
  loadError = null,
} = {}) {
  const calls = {
    horizonUrls: [],
    loadedAccounts: [],
    submittedTransactions: [],
  };

  const serverFactory = (url) => {
    calls.horizonUrls.push(url);
    return {
      async loadAccount(publicKey) {
        calls.loadedAccounts.push(publicKey);
        if (loadError) {
          throw loadError;
        }
        return new Account(publicKey, '1000');
      },
      async fetchBaseFee() {
        return baseFee;
      },
      async submitTransaction(tx) {
        calls.submittedTransactions.push(tx);
        if (submitError) {
          throw submitError;
        }
        return { hash };
      },
    };
  };

  return { calls, serverFactory };
}

describe('validators', () => {
  it('validates positive amounts up to 7 decimal places', () => {
    assert.equal(parseAmount('10'), '10');
    assert.equal(parseAmount('25.1234567'), '25.1234567');
    assert.equal(parseAmount('.5'), '0.5');
    assert.throws(() => parseAmount('0'), /greater than 0/);
    assert.throws(() => parseAmount('-5'), /positive decimal/);
    assert.throws(() => parseAmount('1.12345678'), /up to 7 decimal places/);
    assert.throws(() => parseAmount('abc'), /positive decimal/);
  });

  it('parses native XLM and issued CODE:ISSUER assets', () => {
    const issuer = Keypair.random().publicKey();
    assert.equal(parseAsset('XLM').isNative(), true);
    assert.equal(parseAsset('xlm').isNative(), true);

    const usdc = parseAsset(`USDC:${issuer}`);
    assert.equal(usdc.getCode(), 'USDC');
    assert.equal(usdc.getIssuer(), issuer);

    assert.throws(() => parseAsset('USDC'), /Expected "XLM" or "CODE:ISSUER"/);
    assert.throws(() => parseAsset('USDC:NOT_A_KEY'), /Invalid asset issuer/);
  });

  it('enforces confirm-mainnet: true for public network', () => {
    const testnet = resolveNetworkConfig('testnet', 'false');
    assert.equal(testnet.network, 'testnet');
    assert.equal(testnet.networkPassphrase, Networks.TESTNET);

    assert.throws(
      () => resolveNetworkConfig('public', 'false'),
      /confirm-mainnet: true/
    );
    assert.throws(
      () => resolveNetworkConfig('public', ''),
      /confirm-mainnet: true/
    );

    const mainnet = resolveNetworkConfig('public', 'true');
    assert.equal(mainnet.network, 'public');
    assert.equal(mainnet.networkPassphrase, Networks.PUBLIC);
    assert.equal(mainnet.defaultHorizonUrl, HORIZON_URLS.public);
  });
});

describe('payTag', () => {
  it('resolves a Stellar Tag via federation and submits a testnet XLM payment with federation memo', async () => {
    const sender = Keypair.random();
    const recipient = Keypair.random();
    const coreImpl = createMockCore();
    const { calls, serverFactory } = createMockHorizon({ hash: 'txhash-tag-1' });

    const federationUrls = [];
    const fetchImpl = async (url) => {
      federationUrls.push(url);
      return mockResponse({
        status: 200,
        body: {
          stellar_address: 'alice*stellar-tags.onrender.com',
          account_id: recipient.publicKey(),
          memo_type: 'text',
          memo: 'fed-memo-42',
        },
      });
    };

    const result = await payTag({
      to: 'alice*stellar-tags.onrender.com',
      amount: '15.5',
      asset: 'XLM',
      network: 'testnet',
      secretEnv: 'PAYOUT_SECRET',
      env: { PAYOUT_SECRET: sender.secret() },
      coreImpl,
      fetchImpl,
      serverFactory,
    });

    assert.deepEqual(result, {
      transactionHash: 'txhash-tag-1',
      destination: recipient.publicKey(),
      network: 'testnet',
    });

    assert.equal(
      federationUrls[0],
      'https://stellar-tags.onrender.com/federation?q=alice*stellar-tags.onrender.com&type=name'
    );
    assert.equal(calls.horizonUrls[0], HORIZON_URLS.testnet);
    assert.equal(calls.loadedAccounts[0], sender.publicKey());
    assert.equal(calls.submittedTransactions.length, 1);

    const tx = calls.submittedTransactions[0];
    assert.equal(tx.networkPassphrase, Networks.TESTNET);
    assert.equal(tx.operations.length, 1);
    assert.equal(tx.operations[0].type, 'payment');
    assert.equal(tx.operations[0].destination, recipient.publicKey());
    assert.equal(tx.operations[0].amount, '15.5000000');
    assert.equal(tx.operations[0].asset.isNative(), true);
    assert.equal(tx.memo.type, 'text');
    assert.equal(tx.memo.value.toString('utf8'), 'fed-memo-42');
    assert.equal(tx.signatures.length, 1);
  });

  it('sends directly to a G... address without calling federation and supports issued assets + explicit memo', async () => {
    const sender = Keypair.random();
    const recipient = Keypair.random();
    const issuer = Keypair.random();
    const coreImpl = createMockCore();
    const { calls, serverFactory } = createMockHorizon({ hash: 'txhash-direct-2' });

    let fetchCalled = false;
    const fetchImpl = async () => {
      fetchCalled = true;
      return mockResponse({ status: 500 });
    };

    const result = await payTag({
      to: recipient.publicKey(),
      amount: '42',
      asset: `USDC:${issuer.publicKey()}`,
      memo: 'pr-1112',
      network: 'testnet',
      secretEnv: 'CUSTOM_SECRET',
      env: { CUSTOM_SECRET: sender.secret() },
      coreImpl,
      fetchImpl,
      serverFactory,
    });

    assert.equal(fetchCalled, false);
    assert.equal(result.transactionHash, 'txhash-direct-2');

    const tx = calls.submittedTransactions[0];
    assert.equal(tx.operations[0].asset.getCode(), 'USDC');
    assert.equal(tx.operations[0].asset.getIssuer(), issuer.publicKey());
    assert.equal(tx.memo.type, 'text');
    assert.equal(tx.memo.value.toString('utf8'), 'pr-1112');
  });

  it('submits to public network when confirm-mainnet is true', async () => {
    const sender = Keypair.random();
    const recipient = Keypair.random();
    const coreImpl = createMockCore();
    const { calls, serverFactory } = createMockHorizon({ hash: 'txhash-mainnet-3' });

    const result = await payTag({
      to: recipient.publicKey(),
      amount: '1',
      network: 'public',
      confirmMainnet: true,
      secretEnv: 'PAYOUT_SECRET',
      env: { PAYOUT_SECRET: sender.secret() },
      coreImpl,
      serverFactory,
    });

    assert.equal(result.network, 'public');
    assert.equal(calls.horizonUrls[0], HORIZON_URLS.public);
    assert.equal(calls.submittedTransactions[0].networkPassphrase, Networks.PUBLIC);
  });

  it('fails clearly when federation returns 404 for unknown tag', async () => {
    const sender = Keypair.random();
    const coreImpl = createMockCore();
    const { serverFactory } = createMockHorizon();

    const fetchImpl = async () => mockResponse({
      status: 404,
      body: { success: false, error: { code: 'NOT_FOUND', message: 'Tag does not exist' } },
    });

    await assert.rejects(
      () => payTag({
        to: 'nobody*stellar-tags.onrender.com',
        amount: '5',
        env: { PAYOUT_SECRET: sender.secret() },
        coreImpl,
        fetchImpl,
        serverFactory,
      }),
      /Unknown Stellar Tag "nobody\*stellar-tags\.onrender\.com"/
    );
  });

  it('fails clearly when the secret env var is missing', async () => {
    const coreImpl = createMockCore();
    await assert.rejects(
      () => payTag({
        to: Keypair.random().publicKey(),
        amount: '5',
        secretEnv: 'MISSING_SECRET_VAR',
        env: {},
        coreImpl,
      }),
      /Missing Stellar secret key in environment variable "MISSING_SECRET_VAR"/
    );
  });
});

describe('run (GitHub Action entrypoint & secret protection)', () => {
  it('masks secret with core.setSecret and never leaks it in logs or outputs on success', async () => {
    const sender = Keypair.random();
    const recipient = Keypair.random();
    const secret = sender.secret();

    const coreImpl = createMockCore({
      to: 'bob*stellar-tags.onrender.com',
      amount: '10',
      asset: 'XLM',
      memo: 'bounty',
      network: 'testnet',
      'secret-env': 'PAYOUT_SECRET',
    });

    const fetchImpl = async () => mockResponse({
      status: 200,
      body: {
        stellar_address: 'bob*stellar-tags.onrender.com',
        account_id: recipient.publicKey(),
      },
    });
    const { serverFactory } = createMockHorizon({ hash: 'txhash-secret-check' });

    await run({
      coreImpl,
      env: { PAYOUT_SECRET: secret },
      fetchImpl,
      serverFactory,
    });

    assert.equal(coreImpl.failures.length, 0);
    assert.equal(coreImpl.outputs['transaction-hash'], 'txhash-secret-check');
    assert.equal(coreImpl.outputs.destination, recipient.publicKey());
    assert.ok(coreImpl.secrets.includes(secret), 'Expected core.setSecret to be called with the secret');

    const serializedOutputs = JSON.stringify(coreImpl.outputs);
    const serializedLogs = JSON.stringify(coreImpl.logs);
    const serializedFailures = JSON.stringify(coreImpl.failures);

    assert.equal(serializedOutputs.includes(secret), false, 'Secret must never appear in outputs');
    assert.equal(serializedLogs.includes(secret), false, 'Secret must never appear in logs');
    assert.equal(serializedFailures.includes(secret), false, 'Secret must never appear in failures');
  });

  it('never leaks the secret in failure messages even if an upstream error includes it', async () => {
    const sender = Keypair.random();
    const recipient = Keypair.random();
    const secret = sender.secret();

    const coreImpl = createMockCore({
      to: recipient.publicKey(),
      amount: '10',
      network: 'testnet',
      'secret-env': 'PAYOUT_SECRET',
    });

    const { serverFactory } = createMockHorizon({
      submitError: new Error(`Horizon rejected transaction signed by ${secret}`),
    });

    await run({
      coreImpl,
      env: { PAYOUT_SECRET: secret },
      serverFactory,
    });

    assert.ok(coreImpl.secrets.includes(secret), 'Expected core.setSecret to be called with the secret');
    assert.equal(coreImpl.failures.length, 1);
    assert.equal(coreImpl.failures[0].includes(secret), false, 'Secret must be redacted from failure message');
    assert.match(coreImpl.failures[0], /\[REDACTED\]/);
    assert.equal(JSON.stringify(coreImpl.outputs).includes(secret), false);
    assert.equal(JSON.stringify(coreImpl.logs).includes(secret), false);
  });

  it('fails via core.setFailed when network is public without confirm-mainnet', async () => {
    const sender = Keypair.random();
    const secret = sender.secret();
    const coreImpl = createMockCore({
      to: Keypair.random().publicKey(),
      amount: '10',
      network: 'public',
      'confirm-mainnet': 'false',
      'secret-env': 'PAYOUT_SECRET',
    });

    await run({
      coreImpl,
      env: { PAYOUT_SECRET: secret },
    });

    assert.ok(coreImpl.secrets.includes(secret));
    assert.equal(coreImpl.failures.length, 1);
    assert.match(coreImpl.failures[0], /confirm-mainnet: true/);
    assert.equal(coreImpl.failures[0].includes(secret), false);
  });
});
