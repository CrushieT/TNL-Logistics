/**
 * Pure JavaScript ESC/POS Binary Command Formatter for 58mm/80mm Thermal Printers.
 * Implements standard Epson/Brother ESC/POS command specifications.
 */

import { generateQRMatrix, generateQRSvgPath } from '../../../utils/qr.js';
import { resolveCurrentLabelBranding } from './thermalLabelData.js';

// Command constants
const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFiniteNumber(value, fieldName, options = {}) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) throw new TypeError(`${fieldName} must be a finite number`);
  return numericValue.toLocaleString('en-PH', options);
}

export function buildEscPosCommands(labelData, branding = null) {
  const bytes = [];
  const companyName = (
    typeof branding === 'string'
      ? branding.trim()
      : branding?.companyName?.trim()
  ) || 'TNL LOGISTICS';

  function append(...cmdBytes) {
    bytes.push(...cmdBytes);
  }

  function appendText(str) {
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      // Strip unicode characters outside standard ASCII for thermal print stream
      bytes.push(code < 128 ? code : 0x20);
    }
  }

  function appendLine(str = '') {
    appendText(str);
    append(LF);
  }

  // 1. Initialize printer
  append(ESC, 0x40); // ESC @
  append(ESC, 0x74, 0x00); // ESC t 0 (Standard ASCII / CP437)

  // 2. Header: Dynamic Brand Title & Package Index
  append(ESC, 0x61, 0x01); // Center align
  append(ESC, 0x45, 0x01); // Bold ON
  append(GS, 0x21, 0x11); // Double width & height
  appendLine(companyName.toUpperCase());
  append(GS, 0x21, 0x00); // Normal text
  append(ESC, 0x45, 0x00); // Bold OFF

  append(ESC, 0x61, 0x01); // Center align
  appendLine(`PKG ${labelData.packageIndex} / ${labelData.packageCount}  |  SCAN TO TRACK`);
  appendLine('--------------------------------');

  // 3. QR Code (ESC/POS 2D Barcode Model 2)
  const qrData = labelData.trackingId;
  const qrLen = qrData.length + 3;
  const pL = qrLen & 0xff;
  const pH = (qrLen >> 8) & 0xff;

  append(ESC, 0x61, 0x01); // Center align
  // Set QR Model 2
  append(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
  // Set QR Module Size (Module size 12 for maximum clarity on 58mm/80mm rolls)
  append(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x0c);
  // Set QR Error Correction Level M (0x31 = 49)
  append(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
  // Store QR Data
  append(GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30);
  appendText(qrData);
  // Print QR Code
  append(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
  append(LF);

  // 4. Tracking ID & Consignee Details
  append(ESC, 0x61, 0x00); // Left align
  append(ESC, 0x45, 0x01); // Bold ON
  appendLine(`TRK: ${labelData.trackingId}`);
  append(ESC, 0x45, 0x00); // Bold OFF

  appendLine(`TO:  ${labelData.recipientName}`);
  if (labelData.contactNumber) {
    appendLine(`TEL: ${labelData.contactNumber}`);
  }
  if (labelData.address) {
    appendLine(`ADR: ${labelData.address}`);
  }
  if (labelData.route) appendLine(labelData.route);
  appendLine('--------------------------------');

  // 5. Footer Metadata
  if (labelData.contents) appendLine(`NOTES: ${labelData.contents}`);
  appendLine(`SHIPMENT: ${labelData.shipmentId}`);

  // 6. Paper Feed & Cut
  append(ESC, 0x64, 0x03); // Feed 3 lines
  append(GS, 0x56, 0x00); // Cut paper (Full cut)

  return new Uint8Array(bytes);
}

/**
 * Builds a clean, high-contrast HTML document formatted as 1/4 A4 (4" x 6" / A6)
 * shipping labels matching prototype qr print.png. Supports single label or multiple
 * parcel units with CSS page breaks for window.print() or PDF export.
 */
export function buildLabelHtml(labelOrLabels, branding = null) {
  const labels = Array.isArray(labelOrLabels) ? labelOrLabels : [labelOrLabels];
  if (labels.length === 0) throw new TypeError('At least one label is required');

  const resolvedName = (
    typeof branding === 'string'
      ? branding.trim()
      : branding?.companyName?.trim()
  ) || 'TNL LOGISTICS';

  const brandTitle = escapeHtml(resolvedName.toUpperCase());
  const displayBrandInTitle = resolvedName === 'TNL LOGISTICS' ? 'TNL' : resolvedName;

  const primaryTitle = escapeHtml(labels.length === 1
    ? `${labels[0].trackingId} - ${displayBrandInTitle} Shipping Label`
    : `${labels[0].shipmentId} (${labels.length} Labels) - ${displayBrandInTitle} Shipping Labels`);

  const cardsHtml = labels.map((label) => {
    const matrix = generateQRMatrix(label.trackingId);
    const { path: svgPath, totalSize: svgSize } = generateQRSvgPath(matrix, 0);
    const packageIndex = formatFiniteNumber(label.packageIndex, 'packageIndex', { maximumFractionDigits: 0 });
    const packageCount = formatFiniteNumber(label.packageCount, 'packageCount', { maximumFractionDigits: 0 });
    const trackingId = escapeHtml(label.trackingId);
    const recipientName = escapeHtml(label.recipientName);
    const contactNumber = escapeHtml(label.contactNumber);
    const address = escapeHtml(label.address);
    const contents = escapeHtml(label.contents);
    const shipmentId = escapeHtml(label.shipmentId);
    const route = escapeHtml(label.route);

    return `  <div class="label-card">
    <div class="header">
      <div class="brand">
        <div class="brand-title">${brandTitle}</div>
      </div>
      <div class="header-right">
        <div class="pkg-pill">PKG ${packageIndex} / ${packageCount}</div>
        <div class="scan-track">SCAN TO TRACK</div>
      </div>
    </div>
    <div class="body">
      <div class="qr-box">
        <svg viewBox="0 0 ${svgSize} ${svgSize}" width="100%" height="100%" style="shape-rendering: crispEdges;">
          <rect width="${svgSize}" height="${svgSize}" fill="#FFFFFF" />
          <path d="${svgPath}" fill="#000000" />
        </svg>
      </div>
      <div class="meta">
        <div class="recipient">${recipientName}</div>
        <div class="tracking-id">${trackingId}</div>
        ${contactNumber ? `<div class="contact">Tel: ${contactNumber}</div>` : ''}
        ${address ? `<div class="address">${address}</div>` : ''}
        ${route ? `<div class="hub">${route}</div>` : ''}
      </div>
    </div>
    <div class="footer">
      <div class="footer-row">
        <div class="contents-field">${contents ? `<span class="muted">Notes:</span> ${contents}` : ''}</div>
      </div>
      <div class="footer-row">
        <div class="shipment-field"><span class="muted">Shipment:</span> ${shipmentId}</div>
      </div>
    </div>
  </div>`;
  }).join('\n');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${primaryTitle}</title>
  <style>
    @page {
      size: 150mm 100mm;
      margin: 0;
    }
    * {
      box-sizing: border-box;
    }
    body {
      margin: 0;
      padding: 10mm;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace, sans-serif;
      background: #FFFFFF;
      color: #111111;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
    }
    .label-card {
      width: 100%;
      max-width: 540px;
      border: 2px solid #000000;
      padding: 12px 16px;
      box-sizing: border-box;
      background: #FFFFFF;
      margin-bottom: 24px;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 2px solid #000000;
      padding-bottom: 6px;
      margin-bottom: 8px;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .brand-title {
      font-weight: 900;
      font-size: 14px;
      letter-spacing: 0.8px;
    }
    .header-right {
      text-align: right;
    }
    .pkg-pill {
      background: #000000;
      color: #FFFFFF;
      font-weight: 800;
      font-size: 10px;
      padding: 2px 8px;
      border-radius: 2px;
      display: inline-block;
      letter-spacing: 0.5px;
    }
    .scan-track {
      font-size: 8.5px;
      font-family: monospace;
      color: #666666;
      margin-top: 2px;
      letter-spacing: 0.5px;
    }
    .body {
      display: flex;
      gap: 18px;
      align-items: center;
      margin-bottom: 10px;
    }
    .qr-box {
      flex-shrink: 0;
      width: 196px;
      height: 196px;
      border: none;
      padding: 0;
      box-sizing: border-box;
    }
    .meta {
      flex: 1;
      display: flex;
      flex-direction: column;
      gap: 5px;
    }
    .recipient {
      font-size: 18px;
      font-weight: 900;
      color: #000000;
      line-height: 22px;
    }
    .tracking-id {
      font-family: monospace;
      font-size: 15px;
      font-weight: 800;
      color: #111111;
      letter-spacing: 0.4px;
    }
    .contact, .address, .hub {
      font-size: 12px;
      color: #444444;
      line-height: 16px;
    }
    .hub {
      font-weight: 700;
      color: #000000;
      margin-top: 4px;
    }
    .footer {
      border-top: 2px dashed #000000;
      padding-top: 8px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .footer-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      font-size: 11.5px;
    }
    .muted {
      color: #555555;
    }
    .contents-field {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .shipment-field {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    @media print {
      body {
        display: block;
        padding: 2mm;
        background: transparent;
      }
      .label-card {
        width: 100%;
        max-width: 100%;
        margin: 0 auto;
        margin-bottom: 0;
        page-break-after: always;
        break-after: page;
        page-break-inside: avoid;
        break-inside: avoid;
      }
      .label-card:last-child {
        page-break-after: auto;
        break-after: auto;
      }
    }
  </style>
</head>
<body>
${cardsHtml}
</body>
</html>`;
}

export async function prepareVerifiedLabelPrint(labelOrLabels, loadBranding) {
  const branding = await resolveCurrentLabelBranding(loadBranding);
  return { branding, html: buildLabelHtml(labelOrLabels, branding) };
}
