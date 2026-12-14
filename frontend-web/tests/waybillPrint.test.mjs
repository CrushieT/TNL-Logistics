import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import jsQR from 'jsqr';
import { generateQRMatrix } from '../src/utils/qr.js';
import {
  buildWaybillPrintHtml,
  getRenderedWaybillLogoUri,
  getWaybillQrPayload,
  WAYBILL_ITEMS_PER_PAGE
} from '../src/features/waybills/services/waybillPrint.mjs';

function decodeMatrix(matrix) {
  const scale = 8;
  const margin = 4;
  const size = (matrix.length + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  matrix.forEach((row, rowIndex) => row.forEach((isDark, columnIndex) => {
    if (!isDark) return;
    for (let y = 0; y < scale; y += 1) {
      for (let x = 0; x < scale; x += 1) {
        const offset = (((rowIndex + margin) * scale + y) * size + (columnIndex + margin) * scale + x) * 4;
        pixels[offset] = pixels[offset + 1] = pixels[offset + 2] = 0;
      }
    }
  }));
  return jsQR(pixels, size, size)?.data;
}

test('prints exactly two complete copies of the selected manifest with 50-item dual-column pagination and multi-page headers', () => {
  assert.equal(WAYBILL_ITEMS_PER_PAGE, 50);
  const manifest = {
    waybillId: 'WYB-A', shipmentId: 'SHP-1', totalQuantity: 55,
    parcels: Array.from({ length: 55 }, (_, index) => ({ trackingId: `UNIT-${index + 1}`, seq: index + 1 })),
  };
  const html = buildWaybillPrintHtml(manifest, '/tracking-logo.png');
  assert.equal(html.match(/<section class="copy">/g).length, 4);
  assert.equal(html.match(/UNIT-55/g).length, 2);
  assert.equal(html.match(/<thead>/g).length, 8);
  assert.match(html, /class="manifest-grid"/);
  assert.match(html, /class="manifest-table"/);
  assert.doesNotMatch(html, /<th>Contents<\/th>/i);
  assert.match(html, /display: table-header-group/);
  assert.match(html, /size: A4 portrait/);
  assert.match(html, /min-height: 278mm/);
  assert.match(html, /max-height: 297mm/);
  assert.match(html, /break-inside: avoid/);
  assert.doesNotMatch(html, /UNIT-56/);
  assert.equal(html.match(/class="return-qr"/g).length, 4);
  assert.equal(html.match(/aria-label="WAYBILL:WYB-A"/g).length, 4);
  const qrPaths = [...html.matchAll(/<path d="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(qrPaths.length, 4);
  assert.equal(qrPaths[0], qrPaths[1]);
  assert.match(html, /Page 1 of 2/);
  assert.match(html, /Page 2 of 2/);
  const payload = getWaybillQrPayload(manifest.waybillId);
  assert.equal(decodeMatrix(generateQRMatrix(payload)), payload);
});

test('escapes document data and retains the text logo fallback', () => {
  const html = buildWaybillPrintHtml({ waybillId: 'WYB-1', parcels: [{ trackingId: '<UNIT>' }] }, null);
  assert.match(html, /&lt;UNIT&gt;/);
  assert.match(html, /TC &amp; CT INTEGRATED LOGISTICS/);
  assert.match(html, /RETURN CONFIRMATION QR/);
  assert.doesNotMatch(html, /<img/);
});

test('inlines the canonical base64 waybill logo by default when logoUri is omitted', () => {
  const html = buildWaybillPrintHtml({ waybillId: 'WYB-1', parcels: [{ trackingId: 'UNIT-1' }] });
  assert.match(html, /<img src="data:image\/png;base64,[^"]+"/);
  assert.match(html, /class="logo-wrap"/);
  assert.doesNotMatch(html, /class="logo-fallback"/);
});

test('web waybill preview displays the same return confirmation QR payload as printed copies', () => {
  const componentSource = readFileSync(
    new URL('../src/features/waybills/components/WaybillManifestCard.js', import.meta.url),
    'utf8'
  );
  const pageSource = readFileSync(new URL('../src/app/waybills/[id].js', import.meta.url), 'utf8');

  assert.match(componentSource, /getWaybillQrPayload\(waybillId\)/);
  assert.match(componentSource, /<QRCodeGenerator value=\{returnQrPayload\}/);
  assert.match(componentSource, /RETURN CONFIRMATION QR/);
  assert.match(componentSource, /accessibilityLabel=\{returnQrPayload\}/);
  assert.match(componentSource, /accessibilityLabel=\{brandName\}/);
  assert.match(pageSource, /Print two A4 copies/);
  assert.match(pageSource, /WaybillManifestCard manifest=\{manifest\}/);
  assert.match(pageSource, /getRenderedWaybillLogoUri\(document\)/);
  assert.doesNotMatch(pageSource, /resolveAssetSource/);
});

test('applies dynamic company branding in printed HTML', () => {
  const manifest = { waybillId: 'WYB-1', parcels: [{ trackingId: 'UNIT-1' }] };
  const branding = {
    companyName: 'TC & CT Integrated Logistics',
    companyAddress: 'Central Warehouse, Manila',
    companyContact: '09175550000',
    billingEmail: 'billing@tcct.ph',
  };
  const html = buildWaybillPrintHtml(manifest, null, branding);
  assert.match(html, /TC &amp; CT INTEGRATED LOGISTICS/);
  assert.match(html, /Central Warehouse, Manila/);
  assert.match(html, /09175550000/);
  assert.match(html, /billing@tcct\.ph/);
});

test('web printing resolves the rendered logo URI with a safe text-logo fallback', () => {
  const selector = '#printable-waybill-manifest img';
  assert.equal(getRenderedWaybillLogoUri({
    querySelector: (candidate) => {
      assert.equal(candidate, selector);
      return { currentSrc: '/assets/tracking-logo.hash.png', src: '/assets/tracking-logo.png' };
    }
  }), '/assets/tracking-logo.hash.png');
  assert.equal(getRenderedWaybillLogoUri({
    querySelector: () => ({ currentSrc: '', src: '/assets/tracking-logo.png' })
  }), '/assets/tracking-logo.png');
  assert.equal(getRenderedWaybillLogoUri({ querySelector: () => null }), null);
  assert.equal(getRenderedWaybillLogoUri(null), null);
});

test('web waybill print uses 32mm QR top-aligned with header text and omits caption', () => {
  const html = buildWaybillPrintHtml({
    waybillId: 'WYB-2026-0001',
    shipmentId: 'SHP-2026-001',
    recipientName: 'Consignee',
    parcels: [{ trackingId: 'TRK-2026-000001', seq: 1, weightKg: 2.5 }],
  });
  assert.match(html, /\.return-qr svg \{ width: 32mm; height: 32mm;/);
  assert.doesNotMatch(html, /RETURN CONFIRMATION QR/);
});

