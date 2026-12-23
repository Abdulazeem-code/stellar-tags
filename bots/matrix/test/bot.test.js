'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { registerBotHandlers } = require('../src/bot');
const { getConfig, validateRuntimeConfig } = require('../src/config');
const { generateQrBuffer } = require('../src/services/qr');

const TEST_ADDRESS = 'GDQ4X7B2QWYRDB6S2Y5R6G6U4E6U6C7G6U6C7G6U6C7G6U6C7G6U6C7G';
const TEST_ISSUER = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';
const BOT_USER_ID = '@stellartags-bot:matrix.org';
const ROOM_ID = '!room123:matrix.org';

function createMockMatrixClient() {
  const client = new EventEmitter();
  client.sentMessages = [];
  client.uploadedFiles = [];

  client.getUserId = async () => BOT_USER_ID;
  client.uploadContent = async (buffer, contentType, filename) => {
    client.uploadedFiles.push({ buffer, contentType, filename });
    return 'mxc://matrix.org/qr12345';
  };
  client.sendMessage = async (roomId, content) => {
    client.sentMessages.push({ roomId, content });
    return `$evt_${client.sentMessages.length}`;
  };

  return client;
}

function makeTextEvent(body, overrides = {}) {
  return {
    event_id: '$msg1',
    sender: '@alice:matrix.org',
    origin_server_ts: Date.now(),
    content: {
      msgtype: 'm.text',
      body,
    },
    ...overrides,
  };
}

test('getConfig provides testnet defaults and normalizes URLs', () => {
  const config = getConfig({
    MATRIX_HOMESERVER_URL: 'https://matrix.org/',
    MATRIX_ACCESS_TOKEN: 'placeholder-token',
  });

  assert.equal(config.homeserverUrl, 'https://matrix.org');
  assert.equal(config.apiBase, 'https://stellar-tags.onrender.com');
  assert.equal(config.payBaseUrl, 'https://stellar-tags.onrender.com');
  assert.equal(config.domain, 'stellar-tags.onrender.com');
  assert.equal(config.network, 'testnet');
  assert.equal(config.autojoin, true);
  assert.doesNotThrow(() => validateRuntimeConfig(config));
});

test('getConfig strips /api/v1 when deriving default payBaseUrl', () => {
  const config = getConfig({
    STELLAR_TAGS_API_BASE: 'https://stellar-tags.onrender.com/api/v1/',
  });

  assert.equal(config.apiBase, 'https://stellar-tags.onrender.com/api/v1');
  assert.equal(config.payBaseUrl, 'https://stellar-tags.onrender.com');
  assert.equal(config.domain, 'stellar-tags.onrender.com');
});

test('bot handles !stellartag resolve with mocked federation', async () => {
  const client = createMockMatrixClient();
  const config = getConfig({});

  const handler = registerBotHandlers(client, config, {
    resolveTag: async (tag) => {
      assert.equal(tag, 'alice');
      return {
        tag: 'alice*stellar-tags.onrender.com',
        accountId: TEST_ADDRESS,
        stellarAddress: TEST_ADDRESS,
        memo: 'Platform123',
        memoType: 'text',
      };
    },
  });

  await handler(ROOM_ID, makeTextEvent('!stellartag resolve alice'));

  assert.equal(client.sentMessages.length, 1);
  const { roomId, content } = client.sentMessages[0];
  assert.equal(roomId, ROOM_ID);
  assert.equal(content.msgtype, 'm.notice');
  assert.equal(content['m.relates_to']['m.in_reply_to'].event_id, '$msg1');
  assert.ok(content.body.includes('alice*stellar-tags.onrender.com'));
  assert.ok(content.body.includes(TEST_ADDRESS));
  assert.ok(content.body.includes('Platform123'));
  assert.ok(content.formatted_body.includes('<code>Platform123</code>'));
});

test('bot handles !stellartag pay and sends SEP-7 link, pay link, and QR image', async () => {
  const client = createMockMatrixClient();
  const config = getConfig({});
  const hexMemo = 'ab'.repeat(32);

  const handler = registerBotHandlers(client, config, {
    resolveTag: async (tag) => {
      assert.equal(tag, 'alice');
      return {
        tag: 'alice*stellar-tags.onrender.com',
        accountId: TEST_ADDRESS,
        stellarAddress: TEST_ADDRESS,
        memo: hexMemo,
        memoType: 'hash',
      };
    },
    generateQrBuffer: async (uri) => {
      assert.ok(uri.startsWith('web+stellar:pay?'));
      return Buffer.from('PNG_BYTES');
    },
  });

  await handler(ROOM_ID, makeTextEvent(`!stellartag pay alice 25.5 USDC:${TEST_ISSUER}`));

  assert.equal(client.uploadedFiles.length, 1);
  assert.equal(client.uploadedFiles[0].contentType, 'image/png');
  assert.equal(client.sentMessages.length, 2);

  const textMsg = client.sentMessages[0].content;
  assert.equal(textMsg.msgtype, 'm.notice');
  assert.ok(textMsg.body.includes('25.5 USDC'));
  assert.ok(textMsg.body.includes('https://stellar-tags.onrender.com/pay/alice?'));
  assert.ok(textMsg.body.includes('web+stellar:pay?'));
  assert.ok(textMsg.body.includes('memo_type=MEMO_HASH'));
  assert.ok(textMsg.formatted_body.includes('https://stellar-tags.onrender.com/pay/alice?'));
  assert.ok(textMsg.formatted_body.includes('web+stellar:pay?'));

  const qrMsg = client.sentMessages[1].content;
  assert.equal(qrMsg.msgtype, 'm.image');
  assert.equal(qrMsg.url, 'mxc://matrix.org/qr12345');
  assert.equal(qrMsg.info.mimetype, 'image/png');
  assert.equal(qrMsg['m.relates_to']['m.in_reply_to'].event_id, '$msg1');
});

test('bot still sends SEP-7 and pay link if QR upload fails', async () => {
  const client = createMockMatrixClient();
  client.uploadContent = async () => {
    throw new Error('Media repo unavailable');
  };
  const config = getConfig({});

  const handler = registerBotHandlers(client, config, {
    logger: { error: () => {} },
    resolveTag: async () => ({
      tag: 'alice*stellar-tags.onrender.com',
      accountId: TEST_ADDRESS,
      stellarAddress: TEST_ADDRESS,
    }),
    generateQrBuffer: async () => Buffer.from('PNG_BYTES'),
  });

  await handler(ROOM_ID, makeTextEvent('!stellartag pay alice 10'));

  assert.equal(client.sentMessages.length, 1);
  const msg = client.sentMessages[0].content;
  assert.ok(msg.body.includes('https://stellar-tags.onrender.com/pay/alice?amount=10'));
  assert.ok(msg.body.includes('web+stellar:pay?'));
  assert.ok(msg.body.includes('QR image could not be uploaded'));
});

test('bot handles unknown tags, invalid amounts, and HTML escaping safely', async () => {
  const client = createMockMatrixClient();
  const config = getConfig({});

  const handler = registerBotHandlers(client, config, {
    resolveTag: async (tag) => {
      if (tag === 'missing') {
        const err = new Error('Not found');
        err.code = 'TAG_NOT_FOUND';
        throw err;
      }
      return {
        tag: '<script>alert(1)</script>*stellar-tags.onrender.com',
        accountId: TEST_ADDRESS,
        stellarAddress: TEST_ADDRESS,
      };
    },
  });

  await handler(ROOM_ID, makeTextEvent('!stellartag resolve missing'));
  assert.match(client.sentMessages[0].content.body, /was not found/);

  await handler(ROOM_ID, makeTextEvent('!stellartag pay alice -5'));
  assert.match(client.sentMessages[1].content.body, /Invalid amount/);

  await handler(ROOM_ID, makeTextEvent('!stellartag resolve xss'));
  assert.ok(!client.sentMessages[2].content.formatted_body.includes('<script>'));
  assert.ok(client.sentMessages[2].content.formatted_body.includes('&lt;script&gt;'));
});

test('bot ignores own messages, non-text messages, non-commands, and stale events', async () => {
  const client = createMockMatrixClient();
  const config = getConfig({});
  const now = Date.now();

  const handler = registerBotHandlers(client, config, {
    minEventTimestamp: now,
    resolveTag: async () => {
      throw new Error('Should not be called');
    },
  });

  await handler(ROOM_ID, makeTextEvent('!stellartag resolve alice', { sender: BOT_USER_ID }));
  await handler(ROOM_ID, {
    event_id: '$n1',
    sender: '@bob:matrix.org',
    origin_server_ts: now + 1000,
    content: { msgtype: 'm.notice', body: '!stellartag resolve alice' },
  });
  await handler(ROOM_ID, makeTextEvent('just chatting'));
  await handler(ROOM_ID, makeTextEvent('!stellartag resolve alice', { origin_server_ts: now - 10000 }));

  assert.equal(client.sentMessages.length, 0);
});

test('bot responds to !stellartag help with usage and zero-key note', async () => {
  const client = createMockMatrixClient();
  const config = getConfig({});
  const handler = registerBotHandlers(client, config);

  await handler(ROOM_ID, makeTextEvent('!stellartag help'));

  assert.equal(client.sentMessages.length, 1);
  assert.ok(client.sentMessages[0].content.body.includes('!stellartag resolve <tag>'));
  assert.ok(client.sentMessages[0].content.body.includes('!stellartag pay <tag> <amount>'));
  assert.ok(client.sentMessages[0].content.body.includes('never holds private keys'));
});

test('generateQrBuffer produces a valid PNG image buffer', async () => {
  const buf = await generateQrBuffer(`web+stellar:pay?destination=${TEST_ADDRESS}&amount=10`);
  assert.ok(Buffer.isBuffer(buf));
  assert.ok(buf.length > 100);
  assert.deepEqual(buf.subarray(0, 8), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
});
