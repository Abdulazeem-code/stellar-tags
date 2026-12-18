#!/usr/bin/env node

import { runPayouts } from '../src/payouts.js';

function parseArgs(argv) {
  const options = {
    dryRun: argv.includes('--dry-run'),
    yes: argv.includes('--yes'),
    network: 'testnet',
  };
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--network') {
      options.network = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--output') {
      options.output = argv[i + 1];
      i += 1;
    } else if (!argv[i].startsWith('--')) {
      positional.push(argv[i]);
    }
  }

  options.input = positional[0];
  return options;
}

async function main(argv) {
  const options = parseArgs(argv);
  if (!options.input) {
    throw new Error('Usage: csv-payouts payouts.csv [--dry-run] [--network testnet|public] [--yes] [--output results.csv]');
  }

  const result = await runPayouts(options);
  if (options.dryRun) {
    console.log('tag_or_address amount asset destination memo status');
    for (const row of result.rows) {
      console.log([
        row.tag_or_address,
        row.amount,
        row.asset,
        row.destination || '',
        row.memo || '',
        row.status,
      ].join('\t'));
    }
  }

  console.log(`Processed ${result.rows.length} rows; ${result.succeeded} succeeded; ${result.failed} failed.`);
  if (result.failed > 0) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
