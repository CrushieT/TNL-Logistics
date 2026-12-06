import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildTsplOptions } from '../src/features/printer/services/tsplFormatter.js';
import { renderTsplToPng } from '../src/features/printer/services/tsplRenderer.mjs';

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i += 1;
    } else {
      args[key] = true;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const outPath = resolve(process.cwd(), args.out || 'preview-xp470b.png');

const labelData = {
  trackingId: args['tracking-id'] || 'TRK-2026-0001-01',
  shipmentId: args['shipment-id'] || 'SHP-2026-001',
  packageIndex: Number(args['pkg-index'] || 1),
  packageCount: Number(args['pkg-count'] || 4),
  recipientName: args.recipient || 'JUAN DELA CRUZ',
  contactNumber: args.contact || '09123456789',
  address: args.address || 'Daet, Camarines Norte',
  route: args.route || 'Manila to Daet, Camarines Norte',
  contents: args.notes || 'General Goods - Fragile',
};

const branding = args.brand || 'TNL LOGISTICS';
const tsplOptions = buildTsplOptions(labelData, branding);
const result = renderTsplToPng(tsplOptions);

writeFileSync(outPath, result.png);
console.log(`Rendered TSPL XP-470B label -> ${outPath}`);
console.log(`Dimensions: ${result.widthPx}x${result.heightPx} px (100mm x 150mm @ 203 DPI, landscape)`);
