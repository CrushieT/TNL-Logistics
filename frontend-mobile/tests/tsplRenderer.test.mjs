import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTsplOptions } from '../src/features/printer/services/tsplFormatter.js';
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
});
