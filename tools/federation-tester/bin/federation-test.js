#!/usr/bin/env node

import { testFederationServer } from '../src/tester.js';

function parseArgs(argv) {
  const url = argv.find((arg) => !arg.startsWith('--') &&
    !['--name', '--id', '--json'].includes(argv[argv.indexOf(arg) - 1]));
  let name;
  let id;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--name') name = argv[i + 1];
    if (argv[i] === '--id') id = argv[i + 1];
    if (argv[i] === '--json') json = true;
  }

  return { url, name, id, json };
}

function printTable(checks) {
  const nameWidth = Math.max(4, ...checks.map((check) => check.name.length));
  console.log(`${'TEST'.padEnd(nameWidth)}  RESULT`);
  for (const check of checks) {
    console.log(`${check.name.padEnd(nameWidth)}  ${check.ok ? 'PASS' : 'FAIL'}`);
  }
}

async function main(argv) {
  const args = parseArgs(argv);
  if (!args.url) {
    const output = {
      ok: false,
      url: null,
      checks: [],
      errors: ['Usage: federation-test <federation-url> --name <known name*domain> --id <known G...> [--json]'],
    };
    if (args.json) console.log(JSON.stringify(output, null, 2));
    else console.error(output.errors[0]);
    process.exitCode = 1;
    return;
  }

  if (!args.name || !args.id) {
    const output = {
      ok: false,
      url: args.url,
      checks: [],
      errors: ['Both --name and --id are required'],
    };
    if (args.json) console.log(JSON.stringify(output, null, 2));
    else console.error(output.errors[0]);
    process.exitCode = 1;
    return;
  }

  const result = await testFederationServer(args.url, {
    name: args.name,
    id: args.id,
  });
  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printTable(result.checks);
    for (const check of result.checks) {
      if (!check.ok && check.detail) console.error(`- ${check.name}: ${check.detail}`);
    }
  }

  if (!result.ok) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
