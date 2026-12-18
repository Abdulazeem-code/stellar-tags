'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { extractBountyInfo, run } = require('../src/bounty');

function createFakeFs(files = {}) {
  return {
    existsSync(filePath) {
      return Object.prototype.hasOwnProperty.call(files, filePath);
    },
    readFileSync(filePath) {
      if (!Object.prototype.hasOwnProperty.call(files, filePath)) {
        const err = new Error(`ENOENT: no such file or directory, open '${filePath}'`);
        err.code = 'ENOENT';
        throw err;
      }
      return files[filePath];
    },
  };
}

function createMockCore(inputs = {}) {
  const outputs = {};
  const warnings = [];
  const infos = [];
  const failures = [];
  return {
    outputs,
    warnings,
    infos,
    failures,
    getInput(name) {
      return inputs[name] || '';
    },
    setOutput(name, value) {
      outputs[name] = value;
    },
    warning(message) {
      warnings.push(String(message));
    },
    info(message) {
      infos.push(String(message));
    },
    setFailed(message) {
      failures.push(String(message));
    },
  };
}

describe('extractBountyInfo', () => {
  it('extracts bounty amount, default asset, and body Stellar Tag when present', () => {
    const payload = {
      pull_request: {
        number: 42,
        user: { login: 'alice-dev' },
        labels: [{ name: 'enhancement' }, { name: 'bounty:75.5' }],
        body: 'Fixes #10\n\nStellar Tag: alice*stellar-tags.onrender.com\nThanks!',
      },
    };

    const warnings = [];
    const result = extractBountyInfo({
      payload,
      warn: (m) => warnings.push(m),
      fsImpl: createFakeFs(),
    });

    assert.deepEqual(result, {
      amount: '75.5',
      asset: 'XLM',
      tag: 'alice*stellar-tags.onrender.com',
      found: true,
    });
    assert.equal(warnings.length, 0);
  });

  it('extracts optional bounty-asset:<CODE> label and markdown-formatted body tag', () => {
    const payload = {
      pull_request: {
        user: { login: 'bob' },
        labels: [{ name: 'bounty:100' }, { name: 'bounty-asset:usdc' }],
        body: 'Summary\n- **Stellar Tag:** `bob*example.org`',
      },
    };

    const result = extractBountyInfo({
      payload,
      fsImpl: createFakeFs(),
    });

    assert.deepEqual(result, {
      amount: '100',
      asset: 'USDC',
      tag: 'bob*example.org',
      found: true,
    });
  });

  it('falls back to .github/stellar-tags.json mapping file when PR body has no tag', () => {
    const payload = {
      pull_request: {
        user: { login: 'OctoCat' },
        labels: [{ name: 'bounty:25' }],
        body: 'Implemented the requested feature.',
      },
    };

    const fakeFs = createFakeFs({
      '.github/stellar-tags.json': JSON.stringify({
        octocat: 'octo*stellar-tags.onrender.com',
      }),
    });

    const result = extractBountyInfo({
      payload,
      mappingFile: '.github/stellar-tags.json',
      fsImpl: fakeFs,
    });

    assert.deepEqual(result, {
      amount: '25',
      asset: 'XLM',
      tag: 'octo*stellar-tags.onrender.com',
      found: true,
    });
  });

  it('prefers PR body Stellar Tag over mapping file entry', () => {
    const payload = {
      pull_request: {
        user: { login: 'alice' },
        labels: [{ name: 'bounty:10' }],
        body: 'Stellar Tag: alice-override*example.com',
      },
    };

    const fakeFs = createFakeFs({
      '.github/stellar-tags.json': JSON.stringify({
        alice: 'alice-default*example.com',
      }),
    });

    const result = extractBountyInfo({
      payload,
      mappingFile: '.github/stellar-tags.json',
      fsImpl: fakeFs,
    });

    assert.equal(result.tag, 'alice-override*example.com');
    assert.equal(result.found, true);
  });

  it('returns found: false when bounty label is missing', () => {
    const payload = {
      pull_request: {
        user: { login: 'alice' },
        labels: [{ name: 'bug' }],
        body: 'Stellar Tag: alice*stellar-tags.onrender.com',
      },
    };

    const result = extractBountyInfo({
      payload,
      fsImpl: createFakeFs(),
    });

    assert.deepEqual(result, {
      amount: '',
      asset: '',
      tag: 'alice*stellar-tags.onrender.com',
      found: false,
    });
  });

  it('returns found: false when neither body tag nor mapping file provides a tag', () => {
    const payload = {
      pull_request: {
        user: { login: 'new-contributor' },
        labels: [{ name: 'bounty:50' }],
        body: 'No tag included here.',
      },
    };

    const result = extractBountyInfo({
      payload,
      fsImpl: createFakeFs(),
    });

    assert.deepEqual(result, {
      amount: '50',
      asset: 'XLM',
      tag: '',
      found: false,
    });
  });

  it('handles malformed bounty amounts with warnings and found: false', () => {
    for (const badLabel of ['bounty:0', 'bounty:-10', 'bounty:abc', 'bounty:1.12345678', 'bounty:']) {
      const warnings = [];
      const payload = {
        pull_request: {
          user: { login: 'alice' },
          labels: [{ name: badLabel }],
          body: 'Stellar Tag: alice*stellar-tags.onrender.com',
        },
      };

      const result = extractBountyInfo({
        payload,
        warn: (m) => warnings.push(m),
        fsImpl: createFakeFs(),
      });

      assert.equal(result.amount, '', `Expected empty amount for ${badLabel}`);
      assert.equal(result.found, false, `Expected found=false for ${badLabel}`);
      assert.ok(warnings.length > 0, `Expected warning for ${badLabel}`);
    }
  });

  it('rejects malformed bounty-asset labels and does not silently fall back to XLM', () => {
    const warnings = [];
    const payload = {
      pull_request: {
        user: { login: 'alice' },
        labels: [{ name: 'bounty:50' }, { name: 'bounty-asset:BAD!@#' }],
        body: 'Stellar Tag: alice*stellar-tags.onrender.com',
      },
    };

    const result = extractBountyInfo({
      payload,
      warn: (m) => warnings.push(m),
      fsImpl: createFakeFs(),
    });

    assert.equal(result.asset, '');
    assert.equal(result.found, false);
    assert.ok(warnings.some((w) => w.includes('Malformed bounty-asset label')));
  });

  it('handles malformed body tags and malformed mapping files safely', () => {
    const warnings = [];
    const payload = {
      pull_request: {
        user: { login: 'alice' },
        labels: [{ name: 'bounty:30' }],
        body: 'Stellar Tag: not-a-valid-tag',
      },
    };

    const fakeFs = createFakeFs({
      '.github/stellar-tags.json': '{ invalid json',
    });

    const result = extractBountyInfo({
      payload,
      mappingFile: '.github/stellar-tags.json',
      warn: (m) => warnings.push(m),
      fsImpl: fakeFs,
    });

    assert.equal(result.tag, '');
    assert.equal(result.found, false);
    assert.ok(warnings.some((w) => w.includes('Malformed Stellar Tag in PR body')));
    assert.ok(warnings.some((w) => w.includes('Failed to parse mapping file')));
  });

  it('returns found: false on non-PR event payloads', () => {
    const result = extractBountyInfo({
      payload: { issue: { number: 1 } },
      fsImpl: createFakeFs(),
    });

    assert.deepEqual(result, {
      amount: '',
      asset: '',
      tag: '',
      found: false,
    });
  });
});

describe('run (GitHub Action entrypoint)', () => {
  it('reads GITHUB_EVENT_PATH and mapping file from disk and sets outputs', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bounty-info-test-'));
    try {
      const eventPath = path.join(tmpDir, 'event.json');
      const mappingPath = path.join(tmpDir, 'stellar-tags.json');

      fs.writeFileSync(
        eventPath,
        JSON.stringify({
          pull_request: {
            user: { login: 'contributor1' },
            labels: [{ name: 'bounty:12.5' }, { name: 'bounty-asset:USDC' }],
            body: 'Ready to merge!',
          },
        }),
        'utf8'
      );

      fs.writeFileSync(
        mappingPath,
        JSON.stringify({ contributor1: 'dev1*stellar-tags.onrender.com' }),
        'utf8'
      );

      const coreImpl = createMockCore({
        'mapping-file': mappingPath,
      });

      run({
        coreImpl,
        env: { GITHUB_EVENT_PATH: eventPath },
      });

      assert.equal(coreImpl.failures.length, 0);
      assert.deepEqual(coreImpl.outputs, {
        amount: '12.5',
        asset: 'USDC',
        tag: 'dev1*stellar-tags.onrender.com',
        found: 'true',
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('fails clearly when GITHUB_EVENT_PATH is missing', () => {
    const coreImpl = createMockCore();
    run({ coreImpl, env: {} });

    assert.equal(coreImpl.failures.length, 1);
    assert.match(coreImpl.failures[0], /Missing GitHub event payload path/);
  });
});
