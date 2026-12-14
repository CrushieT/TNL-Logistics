import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTsplOptions } from '../src/features/printer/services/tsplFormatter.js';
import { buildEscPosCommands, buildLabelHtml } from '../src/features/printer/services/escposFormatter.js';
import { renderTsplToPng } from '../src/features/printer/services/tsplRenderer.mjs';

const SAMPLE_LABEL = {
  trackingId: 'TRK-2026-0001-01',
  shipmentId: 'SHP-2026-001',
  packageIndex: 1,
  packageCount: 4,
  recipientName: 'LAURENCE CHUA',
  contactNumber: '09123456789',
  address: '123 Vinzons Ave, Daet, Camarines Norte',
  route: 'Manila to Daet, Camarines Norte',
  contents: 'General Goods',
};

function readPngDimensions(pngBuffer) {
  assert.equal(pngBuffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return {
    width: pngBuffer.readUInt32BE(16),
    height: pngBuffer.readUInt32BE(20),
  };
}

test('renderTsplToPng produces upright 1200x800 px landscape PNG from buildTsplOptions', () => {
  const tsplOptions = buildTsplOptions(SAMPLE_LABEL, 'TNL LOGISTICS');
  const result = renderTsplToPng(tsplOptions);
  const dims = readPngDimensions(result.png);
  assert.equal(dims.width, 1200);
  assert.equal(dims.height, 800);
  assert.ok(result.png.length > 2000, 'Rendered PNG should contain label artwork');
  assert.equal(tsplOptions.image.length, 1);
  assert.equal(tsplOptions.image[0].width, 336);
  assert.equal(tsplOptions.image[0].x, 269);
  assert.equal(tsplOptions.image[0].y, 106);
});

test('ESC/POS and mobile HTML labels use enlarged QR dimensions', () => {
  const escpos = Array.from(buildEscPosCommands(SAMPLE_LABEL, 'TNL LOGISTICS'));
  // GS ( k 0x03 0x00 0x31 0x43 0x0c (module size 12)
  const moduleSeq = [0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x0c];
  const found = escpos.some((_, i) => moduleSeq.every((b, j) => escpos[i + j] === b));
  assert.equal(found, true, 'ESC/POS commands must set QR module size to 12');

  const html = buildLabelHtml(SAMPLE_LABEL, 'TNL LOGISTICS');
  assert.match(html, /width:\s*245px;/);
  assert.match(html, /height:\s*245px;/);
});
