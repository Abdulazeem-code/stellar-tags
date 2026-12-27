'use strict';

const COMMAND_PREFIX = '!stellartag';

/**
 * Extracts plain message text from a Matrix m.room.message event, stripping
 * Matrix rich-reply fallback quotes (`> ...`) when replying to an earlier event.
 * @param {object} event
 * @returns {string}
 */
function extractCommandBody(event) {
  const content = event && event.content;
  if (!content || typeof content.body !== 'string') {
    return '';
  }

  let body = content.body;
  const isReply = Boolean(
    content['m.relates_to'] &&
    content['m.relates_to']['m.in_reply_to'] &&
    content['m.relates_to']['m.in_reply_to'].event_id,
  );

  if (isReply && body.startsWith('> ')) {
    const lines = body.split('\n');
    let idx = 0;
    while (idx < lines.length && lines[idx].startsWith('> ')) {
      idx += 1;
    }
    while (idx < lines.length && lines[idx].trim() === '') {
      idx += 1;
    }
    body = lines.slice(idx).join('\n');
  }

  return body.trim();
}

/**
 * Parses a Matrix message string or event into a bot command object.
 * Returns null if the message does not start with `!stellartag`.
 *
 * Supported commands:
 * - `!stellartag resolve <tag>`
 * - `!stellartag pay <tag> <amount> [asset]`
 * - `!stellartag help`
 *
 * @param {string|object} input - Raw text or Matrix room message event
 * @returns {object|null}
 */
function parseCommand(input) {
  const text = typeof input === 'string' ? input.trim() : extractCommandBody(input);
  if (!text) {
    return null;
  }

  if (!/^!stellartag(?:\s|$)/i.test(text)) {
    return null;
  }

  const tokens = text.split(/\s+/);
  const subcommand = (tokens[1] || 'help').toLowerCase();
  const args = tokens.slice(2);

  if (subcommand === 'help' || subcommand === '--help' || subcommand === '-h') {
    return { type: 'help' };
  }

  if (subcommand === 'resolve') {
    if (args.length !== 1 || !args[0]) {
      return {
        type: 'error',
        command: 'resolve',
        error: 'Usage: !stellartag resolve <tag>',
      };
    }
    return {
      type: 'resolve',
      tag: args[0],
    };
  }

  if (subcommand === 'pay') {
    if (args.length < 2 || args.length > 3) {
      return {
        type: 'error',
        command: 'pay',
        error: 'Usage: !stellartag pay <tag> <amount> [asset]',
      };
    }
    return {
      type: 'pay',
      tag: args[0],
      amount: args[1],
      asset: args[2] || 'XLM',
    };
  }

  return {
    type: 'error',
    command: subcommand,
    error: `Unknown subcommand "${subcommand}". Use !stellartag help to see available commands.`,
  };
}

module.exports = {
  COMMAND_PREFIX,
  extractCommandBody,
  parseCommand,
};
