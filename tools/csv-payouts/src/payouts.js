import fs from 'node:fs';
import path from 'node:path';
import {
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  StrKey,
  Horizon,
} from '@stellar/stellar-sdk';
import { formatCsv, parseCsv } from './csv.js';

export const MAX_OPERATIONS_PER_TRANSACTION = 100;

export function parseAsset(value) {
  if (!value) throw new Error('Missing asset');
  if (value.trim().toUpperCase() === 'XLM') return Asset.native();
  const parts = value.split(':');
  if (parts.length !== 2) {
    throw new Error(`Asset ${value} must be XLM or CODE:ISSUER`);
  }
  const [code, issuer] = parts.map((part) => part.trim());
  if (!code || !StrKey.isValidEd25519PublicKey(issuer)) {
    throw new Error(`Invalid asset ${value}; expected CODE:ISSUER`);
  }
  if (code.length < 1 || code.length > 12) {
    throw new Error(`Invalid asset code: ${code}`);
  }
  return new Asset(code, issuer);
}

function publicKeyFromTag(tag, federationUrl, fetchImpl) {
  if (StrKey.isValidEd25519PublicKey(tag)) return Promise.resolve(tag);
  const url = new URL('/federation', federationUrl);
  url.searchParams.set('q', tag);
  url.searchParams.set('type', 'name');
  return fetchImpl(url).then(async (response) => {
    if (response.status === 404) throw new Error(`Unknown tag: ${tag}`);
    if (!response.ok) throw new Error(`Federation lookup failed: ${response.status}`);
    const body = await response.json();
    if (!body.account_id || !StrKey.isValidEd25519PublicKey(body.account_id)) {
      throw new Error(`Invalid federation account for ${tag}`);
    }
    return body.account_id;
  });
}

export function groupRows(rows, size = MAX_OPERATIONS_PER_TRANSACTION) {
  const groups = [];
  for (let i = 0; i < rows.length; i += size) {
    groups.push(rows.slice(i, i + size));
  }
  return groups;
}

export async function runPayouts(options = {}) {
  const {
    input,
    dryRun = false,
    network = 'testnet',
    yes = false,
    output,
    federationUrl = process.env.FEDERATION_URL || 'https://stellar-tags.onrender.com',
    horizonUrl,
    fetchImpl = globalThis.fetch,
  } = options;

  if (!input) throw new Error('Input CSV path is required');
  if (network !== 'testnet' && network !== 'public') {
    throw new Error('Network must be testnet or public');
  }
  if (network === 'public' && !dryRun && !yes) {
    throw new Error('Public network requires --yes');
  }

  const text = fs.readFileSync(input, 'utf8');
  const parsed = parseCsv(text);
  const required = ['tag_or_address', 'amount', 'asset'];
  for (const header of required) {
    if (!parsed.headers.includes(header)) {
      throw new Error(`Missing required CSV column: ${header}`);
    }
  }

  const resultRows = [];
  for (const source of parsed.rows) {
    try {
      if (!source.tag_or_address) throw new Error('Missing tag_or_address');
      const amount = Number(source.amount);
      if (!Number.isFinite(amount) || amount <= 0) throw new Error('Invalid amount');
      if (!source.asset) throw new Error('Missing asset');

      const destination = await publicKeyFromTag(
        source.tag_or_address,
        federationUrl,
        fetchImpl,
      );
      parseAsset(source.asset);

      resultRows.push({
        ...source,
        destination,
        status: 'ready',
        transaction_hash: '',
        error: '',
      });
    } catch (error) {
      resultRows.push({
        ...source,
        destination: '',
        status: 'error',
        transaction_hash: '',
        error: error.message,
      });
    }
  }

  if (!dryRun) {
    const secret = process.env.STELLAR_SECRET_KEY;
    if (!secret) throw new Error('STELLAR_SECRET_KEY is required');
    let sourceKeypair;
    try {
      sourceKeypair = Keypair.fromSecret(secret);
    } catch {
      throw new Error('STELLAR_SECRET_KEY is invalid');
    }

    const serverUrl = horizonUrl ||
      (network === 'public'
        ? 'https://horizon.stellar.org'
        : 'https://horizon-testnet.stellar.org');
    const server = new Horizon.Server(serverUrl);
    const networkPassphrase = network === 'public'
      ? Networks.PUBLIC
      : Networks.TESTNET;

    const account = await server.loadAccount(sourceKeypair.publicKey());
    const ready = resultRows.filter((row) => row.status === 'ready');
    for (const batch of groupRows(ready)) {
      const transaction = new TransactionBuilder(account, {
        fee: '100',
        networkPassphrase,
      });
      for (const row of batch) {
        const asset = parseAsset(row.asset);
        transaction.addOperation(Operation.payment({
          destination: row.destination,
          asset,
          amount: row.amount,
        }));
      }
      const built = transaction.setTimeout(30).build();
      built.sign(sourceKeypair);
      try {
        const submitted = await server.submitTransaction(built);
        for (const row of batch) {
          row.status = 'submitted';
          row.transaction_hash = submitted.hash;
        }
      } catch (error) {
        for (const row of batch) {
          row.status = 'error';
          row.error = error.message;
        }
      }
      account.sequence = (BigInt(account.sequence) + 1n).toString();
    }
  }

  const resultPath = output ||
    path.join(path.dirname(input), 'payout-results.csv');
  if (!dryRun) {
    fs.writeFileSync(resultPath, formatCsv([
      'tag_or_address',
      'amount',
      'asset',
      'memo',
      'destination',
      'status',
      'transaction_hash',
      'error',
    ], resultRows), 'utf8');
  }

  return {
    rows: resultRows,
    succeeded: resultRows.filter((row) => row.status === 'ready' || row.status === 'submitted').length,
    failed: resultRows.filter((row) => row.status === 'error').length,
  };
}
