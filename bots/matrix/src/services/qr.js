'use strict';

const QRCode = require('qrcode');

const QR_WIDTH = 350;

/**
 * Generates a PNG Buffer QR code for a given text or URI.
 * @param {string} text
 * @returns {Promise<Buffer>}
 */
async function generateQrBuffer(text) {
  return QRCode.toBuffer(text, {
    errorCorrectionLevel: 'M',
    type: 'png',
    margin: 2,
    width: QR_WIDTH,
  });
}

module.exports = {
  QR_WIDTH,
  generateQrBuffer,
};
