'use strict';

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..');
const nccCli = require.resolve('@vercel/ncc/dist/ncc/cli.js', { paths: [rootDir] });

execFileSync(
  process.execPath,
  [
    nccCli,
    'build',
    'src/index.js',
    '-o',
    'dist',
    '--license',
    'licenses.txt',
    '-e',
    'supports-color',
  ],
  { cwd: rootDir, stdio: 'inherit' }
);

const bundlePath = path.join(rootDir, 'dist', 'index.js');
const licensesPath = path.join(rootDir, 'dist', 'licenses.txt');

let bundle = fs.readFileSync(bundlePath, 'utf8');
bundle = bundle
  .replace(/\r\n/g, '\n')
  .replace(/eslint-(disable|enable)/g, 'eslint_$1')
  .replace(/\u2705/g, '\\u2705')
  .replace(/\u274c/g, '\\u274c');

fs.writeFileSync(bundlePath, `/* eslint-disable */\n${bundle}`, 'utf8');

if (fs.existsSync(licensesPath)) {
  const licenses = fs.readFileSync(licensesPath, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(licensesPath, licenses, 'utf8');
}
