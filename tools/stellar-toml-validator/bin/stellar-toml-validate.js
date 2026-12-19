#!/usr/bin/env node

import { validateDomain } from '../src/validate.js';

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function main(argv) {
  const json = argv.includes('--json');
  const domain = argv.find((arg) => !arg.startsWith('--'));

  if (!domain) {
    const output = {
      ok: false,
      domain: null,
      errors: ['Usage: stellar-toml-validate <domain> [--json]'],
    };
    if (json) printJson(output);
    else console.error(output.errors[0]);
    process.exitCode = 1;
    return;
  }

  const result = await validateDomain(domain);
  if (json) {
    printJson(result);
  } else {
    if (result.errors.length === 0) {
      console.log(`Valid stellar.toml for ${result.domain}`);
    } else {
      console.error(`Invalid stellar.toml for ${result.domain}`);
      for (const error of result.errors) console.error(`- ${error}`);
    }
  }

  if (!result.ok) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
