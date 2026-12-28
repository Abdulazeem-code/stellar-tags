'use strict';

const { RichReply } = require('@vector-im/matrix-bot-sdk');
const { parseCommand } = require('./parser');
const { resolveTag, shortenAddress } = require('./services/federation');
const { buildSep7PayUri, buildPayLink, validateAmount, parseAsset } = require('./services/sep7');
const { generateQrBuffer, QR_WIDTH } = require('./services/qr');

const QR_FILENAME = 'stellar-tag-payment-qr.png';

/**
 * Escapes HTML special characters for safe inclusion in Matrix formatted_body.
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Formats plain-text and HTML help replies.
 * @returns {{ text: string, html: string }}
 */
function formatHelpReply() {
  const text = [
    'Stellar Tags Matrix Bot',
    '',
    'Commands:',
    '- !stellartag resolve <tag> - Resolve a Stellar Tag (or G... address) via SEP-0002 federation.',
    '  Example: !stellartag resolve alice or !stellartag resolve alice*stellar-tags.onrender.com',
    '- !stellartag pay <tag> <amount> [asset] - Generate a SEP-0007 payment URI, web pay link, and QR code.',
    '  Example: !stellartag pay alice 10',
    '  Example: !stellartag pay alice 25 USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
    '- !stellartag help - Show this help message.',
    '',
    'Note: This bot never holds private keys or signs transactions. Payments are signed in your own Stellar wallet.',
  ].join('\n');

  const html = [
    '<p><strong>Stellar Tags Matrix Bot</strong></p>',
    '<p><strong>Commands:</strong></p>',
    '<ul>',
    '<li><code>!stellartag resolve &lt;tag&gt;</code> &mdash; Resolve a Stellar Tag (or <code>G...</code> address) via SEP-0002 federation.<br />Example: <code>!stellartag resolve alice</code> or <code>!stellartag resolve alice*stellar-tags.onrender.com</code></li>',
    '<li><code>!stellartag pay &lt;tag&gt; &lt;amount&gt; [asset]</code> &mdash; Generate a SEP-0007 payment URI, web pay link, and QR code.<br />Example: <code>!stellartag pay alice 10</code></li>',
    '<li><code>!stellartag help</code> &mdash; Show this help message.</li>',
    '</ul>',
    '<p><em>Note: This bot never holds private keys or signs transactions. Payments are signed in your own Stellar wallet.</em></p>',
  ].join('');

  return { text, html };
}

/**
 * Formats plain-text and HTML replies for `!stellartag resolve`.
 * @param {string} queryTag
 * @param {object} resolved
 * @param {object} config
 * @returns {{ text: string, html: string }}
 */
function formatResolveReply(queryTag, resolved, config) {
  const displayTag = resolved.tag || queryTag;
  const shortened = shortenAddress(resolved.accountId);
  const memoLine = resolved.memo
    ? `${resolved.memo} (${resolved.memoType || 'text'})`
    : 'None';

  const text = [
    `Resolved Stellar Tag: ${displayTag}`,
    `Address: ${shortened}`,
    `Full Account ID: ${resolved.accountId}`,
    `Memo: ${memoLine}`,
    `Network: ${config.network}`,
  ].join('\n');

  const html = [
    `<p><strong>Resolved Stellar Tag:</strong> <code>${escapeHtml(displayTag)}</code></p>`,
    '<ul>',
    `<li><strong>Address:</strong> <code>${escapeHtml(shortened)}</code></li>`,
    `<li><strong>Full Account ID:</strong> <code>${escapeHtml(resolved.accountId)}</code></li>`,
    `<li><strong>Memo:</strong> ${resolved.memo ? `<code>${escapeHtml(resolved.memo)}</code> (${escapeHtml(resolved.memoType || 'text')})` : '<em>None</em>'}</li>`,
    `<li><strong>Network:</strong> <code>${escapeHtml(config.network)}</code></li>`,
    '</ul>',
  ].join('');

  return { text, html };
}

/**
 * Formats plain-text and HTML replies for `!stellartag pay`.
 * @param {object} params
 * @returns {{ text: string, html: string }}
 */
function formatPayReply({
  tag,
  resolved,
  amount,
  assetLabel,
  sep7Uri,
  payLink,
  network,
  qrNotice,
}) {
  const displayTag = resolved.tag || tag;
  const shortened = shortenAddress(resolved.accountId);

  const textLines = [
    `Payment Request for ${displayTag}`,
    `Amount: ${amount} ${assetLabel}`,
    `Recipient: ${shortened} (${resolved.accountId})`,
  ];
  if (resolved.memo) {
    textLines.push(`Memo (${resolved.memoType || 'text'}): ${resolved.memo}`);
  }
  textLines.push(`Network: ${network}`);
  textLines.push(`Pay Link: ${payLink}`);
  textLines.push(`SEP-7 Link: ${sep7Uri}`);
  if (qrNotice) {
    textLines.push(qrNotice);
  } else {
    textLines.push('Scan the attached QR image with a SEP-0007 compatible Stellar wallet.');
  }
  textLines.push('Note: This bot never holds keys; sign the payment in your own wallet.');

  const htmlParts = [
    `<p><strong>Payment Request for</strong> <code>${escapeHtml(displayTag)}</code></p>`,
    '<ul>',
    `<li><strong>Amount:</strong> <code>${escapeHtml(amount)} ${escapeHtml(assetLabel)}</code></li>`,
    `<li><strong>Recipient:</strong> <code>${escapeHtml(shortened)}</code> (<code>${escapeHtml(resolved.accountId)}</code>)</li>`,
  ];
  if (resolved.memo) {
    htmlParts.push(
      `<li><strong>Memo (${escapeHtml(resolved.memoType || 'text')}):</strong> <code>${escapeHtml(resolved.memo)}</code></li>`,
    );
  }
  htmlParts.push(`<li><strong>Network:</strong> <code>${escapeHtml(network)}</code></li>`);
  htmlParts.push(
    `<li><strong>Pay Link:</strong> <a href="${escapeHtml(payLink)}">${escapeHtml(payLink)}</a></li>`,
  );
  htmlParts.push(
    `<li><strong>SEP-7 Link:</strong> <a href="${escapeHtml(sep7Uri)}">Open in Stellar Wallet</a><br /><code>${escapeHtml(sep7Uri)}</code></li>`,
  );
  htmlParts.push('</ul>');
  if (qrNotice) {
    htmlParts.push(`<p><em>${escapeHtml(qrNotice)}</em></p>`);
  } else {
    htmlParts.push('<p>Scan the attached QR image with a SEP-0007 compatible Stellar wallet.</p>');
  }
  htmlParts.push('<p><em>Note: This bot never holds keys; sign the payment in your own wallet.</em></p>');

  return {
    text: textLines.join('\n'),
    html: htmlParts.join(''),
  };
}

/**
 * Sends a rich-reply notice message into a Matrix room.
 * @param {object} client
 * @param {string} roomId
 * @param {object} event
 * @param {string} text
 * @param {string} [html]
 */
async function sendReplyNotice(client, roomId, event, text, html) {
  const safeHtml = html || `<p>${escapeHtml(text).replace(/\n/g, '<br />')}</p>`;
  const reply = RichReply.createFor(roomId, event, text, safeHtml);
  reply.msgtype = 'm.notice';
  return client.sendMessage(roomId, reply);
}

/**
 * Builds the `m.image` content payload for an uploaded QR code.
 * @param {string} mxcUri
 * @param {Buffer} qrBuffer
 * @param {object} [event]
 * @param {string} [filename]
 * @returns {object}
 */
function buildQrImageContent(mxcUri, qrBuffer, event, filename = QR_FILENAME) {
  const content = {
    msgtype: 'm.image',
    body: filename,
    url: mxcUri,
    info: {
      mimetype: 'image/png',
      size: qrBuffer.length,
      w: QR_WIDTH,
      h: QR_WIDTH,
    },
  };

  if (event && event.event_id) {
    content['m.relates_to'] = {
      'm.in_reply_to': {
        event_id: event.event_id,
      },
    };
  }

  return content;
}

/**
 * Uploads a PNG QR buffer and sends an m.image event to a Matrix room.
 * @param {object} client
 * @param {string} roomId
 * @param {object} event
 * @param {Buffer} qrBuffer
 * @param {string} [filename]
 */
async function sendQrImage(client, roomId, event, qrBuffer, filename = QR_FILENAME) {
  const mxcUri = await client.uploadContent(qrBuffer, 'image/png', filename);
  return client.sendMessage(roomId, buildQrImageContent(mxcUri, qrBuffer, event, filename));
}

/**
 * Maps federation/validation errors to clear user-facing messages.
 * @param {Error & { code?: string }} err
 * @param {string} tag
 * @returns {string}
 */
function formatErrorMessage(err, tag) {
  if (err && err.code === 'TAG_NOT_FOUND') {
    return `Tag "${tag}" was not found. Please check the spelling or domain and try again.`;
  }
  if (err && err.code === 'TAG_BLOCKED') {
    return `Tag "${tag}" is blocked or suspended.`;
  }
  if (err && err.code === 'INVALID_TAG') {
    return err.message;
  }
  if (err && err.code === 'SERVICE_UNAVAILABLE') {
    return 'Federation API service is currently unavailable. Please try again later.';
  }
  return `Failed to process request: ${(err && err.message) || 'Unknown error'}`;
}

/**
 * Creates a `room.message` event handler bound to a Matrix client, config, and injectable deps.
 * @param {object} client
 * @param {object} config
 * @param {object} [deps]
 * @returns {(roomId: string, event: object) => Promise<void>}
 */
function createMessageHandler(client, config, deps = {}) {
  const resolveFn = deps.resolveTag || resolveTag;
  const qrFn = deps.generateQrBuffer || generateQrBuffer;
  const logger = deps.logger || console;
  const minEventTimestamp = typeof deps.minEventTimestamp === 'number' ? deps.minEventTimestamp : null;

  let cachedBotUserId = deps.botUserId || config.userId || null;
  let userIdPromise = null;

  async function getBotUserId() {
    if (cachedBotUserId) return cachedBotUserId;
    if (!userIdPromise && typeof client.getUserId === 'function') {
      userIdPromise = Promise.resolve(client.getUserId())
        .then((id) => {
          cachedBotUserId = id || null;
          return cachedBotUserId;
        })
        .catch(() => null);
    }
    return userIdPromise || null;
  }

  return async function handleRoomMessage(roomId, event) {
    if (!event || !event.content) return;
    if (event.content.msgtype !== 'm.text') return;
    if (minEventTimestamp !== null &&
        typeof event.origin_server_ts === 'number' &&
        event.origin_server_ts < minEventTimestamp) {
      return;
    }

    const botUserId = await getBotUserId();
    if (botUserId && event.sender === botUserId) return;

    const parsed = parseCommand(event);
    if (!parsed) return;

    try {
      if (parsed.type === 'help') {
        const { text, html } = formatHelpReply();
        await sendReplyNotice(client, roomId, event, text, html);
        return;
      }

      if (parsed.type === 'error') {
        await sendReplyNotice(client, roomId, event, parsed.error);
        return;
      }

      if (parsed.type === 'resolve') {
        try {
          const resolved = await resolveFn(parsed.tag, config);
          const { text, html } = formatResolveReply(parsed.tag, resolved, config);
          await sendReplyNotice(client, roomId, event, text, html);
        } catch (err) {
          await sendReplyNotice(client, roomId, event, formatErrorMessage(err, parsed.tag));
        }
        return;
      }

      if (parsed.type === 'pay') {
        const amountVal = validateAmount(parsed.amount);
        if (!amountVal.valid) {
          await sendReplyNotice(client, roomId, event, `Error: ${amountVal.error}`);
          return;
        }

        const assetVal = parseAsset(parsed.asset);
        if (!assetVal.valid) {
          await sendReplyNotice(client, roomId, event, `Error: ${assetVal.error}`);
          return;
        }

        try {
          const resolved = await resolveFn(parsed.tag, config);
          const sep7Uri = buildSep7PayUri({
            destination: resolved.accountId,
            amount: amountVal.normalized,
            asset: assetVal.normalizedAsset,
            memo: resolved.memo,
            memoType: resolved.memoType,
            network: config.network,
          });

          const payLink = buildPayLink({
            baseUrl: config.payBaseUrl || config.apiBase,
            tag: resolved.tag || parsed.tag,
            amount: amountVal.normalized,
            asset: assetVal.normalizedAsset,
            memo: resolved.memo,
            memoType: resolved.memoType,
          });

          let qrBuffer = null;
          let qrNotice = '';
          try {
            qrBuffer = await qrFn(sep7Uri);
          } catch (qrErr) {
            logger.error('Failed to generate QR code:', qrErr);
            qrNotice = 'QR image could not be generated for this payment link.';
          }

          let mxcUri = null;
          if (qrBuffer) {
            try {
              mxcUri = await client.uploadContent(qrBuffer, 'image/png', QR_FILENAME);
            } catch (uploadErr) {
              logger.error('Failed to upload QR code to Matrix media repository:', uploadErr);
              qrNotice = 'QR image could not be uploaded to the Matrix homeserver.';
            }
          }

          const { text, html } = formatPayReply({
            tag: parsed.tag,
            resolved,
            amount: amountVal.normalized,
            assetLabel: assetVal.assetCode || 'XLM',
            sep7Uri,
            payLink,
            network: config.network,
            qrNotice,
          });

          await sendReplyNotice(client, roomId, event, text, html);

          if (mxcUri && qrBuffer) {
            await client.sendMessage(roomId, buildQrImageContent(mxcUri, qrBuffer, event, QR_FILENAME));
          }
        } catch (err) {
          await sendReplyNotice(client, roomId, event, formatErrorMessage(err, parsed.tag));
        }
      }
    } catch (err) {
      logger.error('Unexpected error handling Matrix message:', err);
    }
  };
}

/**
 * Registers message handlers on a MatrixClient instance.
 * @param {object} client
 * @param {object} config
 * @param {object} [deps]
 * @returns {Function} Registered room.message handler
 */
function registerBotHandlers(client, config, deps = {}) {
  const handler = createMessageHandler(client, config, deps);
  client.on('room.message', handler);
  return handler;
}

module.exports = {
  QR_FILENAME,
  escapeHtml,
  formatHelpReply,
  formatResolveReply,
  formatPayReply,
  formatErrorMessage,
  sendReplyNotice,
  buildQrImageContent,
  sendQrImage,
  createMessageHandler,
  registerBotHandlers,
};
