'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCommand, extractCommandBody } = require('../src/parser');

test('parseCommand parses !stellartag resolve <tag>', () => {
  assert.deepEqual(parseCommand('!stellartag resolve alice'), {
    type: 'resolve',
    tag: 'alice',
  });
  assert.deepEqual(parseCommand('  !StellarTag   RESOLVE   alice*stellar-tags.onrender.com  '), {
    type: 'resolve',
    tag: 'alice*stellar-tags.onrender.com',
  });
});

test('parseCommand parses !stellartag pay <tag> <amount> [asset]', () => {
  assert.deepEqual(parseCommand('!stellartag pay alice 10'), {
    type: 'pay',
    tag: 'alice',
    amount: '10',
    asset: 'XLM',
  });

  const issuer = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
  assert.deepEqual(parseCommand(`!stellartag pay alice*localhost 25.5 USDC:${issuer}`), {
    type: 'pay',
    tag: 'alice*localhost',
    amount: '25.5',
    asset: `USDC:${issuer}`,
  });
});

test('parseCommand parses help and bare !stellartag', () => {
  assert.deepEqual(parseCommand('!stellartag help'), { type: 'help' });
  assert.deepEqual(parseCommand('!stellartag'), { type: 'help' });
});

test('parseCommand ignores non-commands and lookalike prefixes', () => {
  assert.equal(parseCommand('hello room'), null);
  assert.equal(parseCommand('!stellartagbot resolve alice'), null);
  assert.equal(parseCommand('some !stellartag resolve alice'), null);
  assert.equal(parseCommand(''), null);
});

test('parseCommand strips Matrix rich reply quote fallback', () => {
  const replyEvent = {
    content: {
      msgtype: 'm.text',
      body: '> <@bob:matrix.org> earlier message\n> second quoted line\n\n!stellartag resolve alice',
      'm.relates_to': {
        'm.in_reply_to': {
          event_id: '$orig123',
        },
      },
    },
  };

  assert.equal(extractCommandBody(replyEvent), '!stellartag resolve alice');
  assert.deepEqual(parseCommand(replyEvent), {
    type: 'resolve',
    tag: 'alice',
  });
});

test('parseCommand returns usage errors for malformed commands', () => {
  const missingResolve = parseCommand('!stellartag resolve');
  assert.equal(missingResolve.type, 'error');
  assert.match(missingResolve.error, /Usage: !stellartag resolve <tag>/);

  const extraResolve = parseCommand('!stellartag resolve alice extra');
  assert.equal(extraResolve.type, 'error');
  assert.match(extraResolve.error, /Usage: !stellartag resolve <tag>/);

  const missingPay = parseCommand('!stellartag pay alice');
  assert.equal(missingPay.type, 'error');
  assert.match(missingPay.error, /Usage: !stellartag pay <tag> <amount>/);

  const unknownSub = parseCommand('!stellartag unknown arg');
  assert.equal(unknownSub.type, 'error');
  assert.match(unknownSub.error, /Unknown subcommand/);
});
