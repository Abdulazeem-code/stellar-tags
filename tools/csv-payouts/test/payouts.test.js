import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { groupRows, parseAsset, runPayouts } from '../src/payouts.js';
import { parseCsv, formatCsv } from '../src/csv.js';

function tempPayout(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'csv-payouts-'));
  const input = path.join(dir, 'payouts.csv');
  fs.writeFileSync(input, text, 'utf8');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, input };
}

test('parses quoted CSV fields and formats results', () => {
  const parsed = parseCsv('tag_or_address,amount,asset,memo\n"alice*example.com","1.25","XLM","hello, test"\n');
  assert.equal(parsed.rows[0].memo, 'hello, test');
  assert.equal(formatCsv(['tag_or_address', 'amount'], parsed.rows).includes('"hello'), false);
});

test('dry run resolves known tags and totals continue with unknown tags', async (t) => {
  const { input } = tempPayout(t,
    'tag_or_address,amount,asset,memo\nalice*example.com,2,XLM,one\nmissing*example.com,3,XLM,two\nGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF,4,USDC:GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF,three\n');
  const fetchImpl = async (url) => {
    if (url.searchParams.get('q')?.startsWith('missing')) {
      return new Response('', { status: 404 });
    }
    return new Response(JSON.stringify({
      account_id: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
      stellar_address: url.searchParams.get('q'),
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const result = await runPayouts({
    input,
    dryRun: true,
    fetchImpl,
  });
  assert.equal(result.succeeded, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.rows[0].destination.startsWith('G'), true);
  assert.equal(result.rows[1].status, 'error');
});

test('batches up to 100 operations', () => {
  const rows = Array.from({ length: 205 }, (_, index) => ({ index }));
  const groups = groupRows(rows);
  assert.deepEqual(groups.map((group) => group.length), [100, 100, 5]);
});

test('parses native XLM and issuer-qualified assets', () => {
  assert.equal(parseAsset('XLM').isNative(), true);
  const issued = parseAsset(
    'USDC:GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  );
  assert.equal(issued.code, 'USDC');
  assert.equal(issued.issuer.startsWith('G'), true);
  assert.throws(() => parseAsset('USDC'), /CODE:ISSUER/);
});

test('public network real run requires --yes', async (t) => {
  const { input } = tempPayout(t,
    'tag_or_address,amount,asset,memo\nGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF,1,XLM,test\n');
  await assert.rejects(
    runPayouts({ input, network: 'public', yes: false }),
    /Public network requires --yes/,
  );
});

test('secret never appears in result or thrown resolution errors', async (t) => {
  const { input } = tempPayout(t,
    'tag_or_address,amount,asset,memo\nmissing*example.com,1,XLM,test\n');
  process.env.STELLAR_SECRET_KEY = 'SSECRETTESTVALUE';
  t.after(() => delete process.env.STELLAR_SECRET_KEY);
  const fetchImpl = async () => new Response('', { status: 404 });
  const result = await runPayouts({ input, dryRun: true, fetchImpl });
  const json = JSON.stringify(result);
  assert.equal(json.includes('SSECRETTESTVALUE'), false);
  assert.equal(result.rows[0].error.includes('SSECRETTESTVALUE'), false);
});
