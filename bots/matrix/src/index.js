'use strict';

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const {
  MatrixClient,
  SimpleFsStorageProvider,
  MemoryStorageProvider,
  AutojoinRoomsMixin,
} = require('@vector-im/matrix-bot-sdk');
const { getConfig, validateRuntimeConfig } = require('./config');
const { registerBotHandlers } = require('./bot');

/**
 * Creates the storage provider for sync tokens and bot state.
 * @param {string} storagePath
 * @returns {SimpleFsStorageProvider|MemoryStorageProvider}
 */
function createStorageProvider(storagePath) {
  if (!storagePath || storagePath.toLowerCase() === 'memory') {
    return new MemoryStorageProvider();
  }

  const resolvedPath = path.resolve(storagePath);
  fs.mkdirSync(path.dirname(resolvedPath), { recursive: true });
  return new SimpleFsStorageProvider(resolvedPath);
}

/**
 * Initializes and starts the Matrix bot.
 */
async function main() {
  const config = getConfig(process.env);
  validateRuntimeConfig(config);

  const storage = createStorageProvider(config.storagePath);
  const client = new MatrixClient(config.homeserverUrl, config.accessToken, storage);

  if (config.autojoin) {
    AutojoinRoomsMixin.setupOnClient(client);
  }

  const hadSyncToken = Boolean(await Promise.resolve(storage.getSyncToken()));
  const botUserId = await client.getUserId();
  registerBotHandlers(client, config, {
    botUserId,
    minEventTimestamp: hadSyncToken ? null : Date.now() - 5000,
  });

  console.log('Starting Stellar Tags Matrix Bot...');
  console.log(`- Bot User ID: ${botUserId}`);
  console.log(`- Homeserver: ${config.homeserverUrl}`);
  console.log(`- API Base: ${config.apiBase}`);
  console.log(`- Pay Page Base: ${config.payBaseUrl}`);
  console.log(`- Default Domain: ${config.domain}`);
  console.log(`- Stellar Network: ${config.network}`);
  console.log(`- Auto-join invites: ${config.autojoin}`);

  const shutdown = (signal) => {
    console.log(`Received ${signal}, stopping Matrix bot...`);
    client.stop();
    process.exit(0);
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  await client.start();
  console.log('Matrix bot sync started and listening for !stellartag commands.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Fatal error starting Matrix bot:', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = {
  createStorageProvider,
  main,
};
