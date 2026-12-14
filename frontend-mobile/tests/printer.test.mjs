import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import jsQR from 'jsqr';

import { generateQRMatrix, generateQRSvgPath, generateQRBitmapDataUri } from '../src/utils/qr.js';
import {
  IncompleteLabelDataError,
  normalizeLabelData,
  resolveCurrentLabelBranding,
} from '../src/features/printer/services/thermalLabelData.js';
import {
  buildEscPosCommands,
  buildLabelHtml,
  prepareVerifiedLabelPrint,
} from '../src/features/printer/services/escposFormatter.js';
import { buildTsplOptions } from '../src/features/printer/services/tsplFormatter.js';
import {
  MAX_OUTBOX_ENTRIES,
  OutboxCapacityError,
  OutboxStorageError,
  PRINT_AUDIT_OUTBOX_KEY,
  createPrintAuditOutbox,
  syncPrintAuditEntry,
} from '../src/features/printer/services/printAuditOutbox.js';

function loadPrinterService(isDevelopment, savedValues = {}, scheduleTimeout = setTimeout, nativeBoundaries = {}) {
  const source = readFileSync(new URL('../src/features/printer/services/bluetoothPrinterService.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  const storage = new Map(Object.entries(savedValues));
  return runInNewContext(`${source}\n({ service: bluetoothPrinterService, VirtualPrinterDriver, VIRTUAL_PRINTERS, IS_VIRTUAL_PRINTER_ENABLED });`, {
    __DEV__: isDevelopment, Platform: { OS: 'web' }, PermissionsAndroid: {}, Uint8Array, clearTimeout,
    setTimeout: (callback, delay) => delay === 15000 ? setTimeout(callback, delay) : scheduleTimeout(callback, delay),
    secureStore: {
      getItem: async (key) => storage.get(key) ?? null,
      setItem: async (key, value) => storage.set(key, value),
    },
    ...nativeBoundaries,
  });
}

function loadAndroidPrinter(apiLevel, nativeResult, isGranted = true) {
  const requests = [];
  const calls = { scans: 0, connections: 0, prints: 0 };
  const nativeModule = {
    BluetoothManager: {
      scanDevices: async () => {
        calls.scans += 1;
        if (nativeResult instanceof Error) throw nativeResult;
        return nativeResult;
      },
      connect: async () => { calls.connections += 1; },
      disconnect: async () => {},
    },
    BluetoothTscPrinter: { printLabel: async () => { calls.prints += 1; } },
  };
  const { service } = loadPrinterService(false, {}, setTimeout, {
    Platform: { OS: 'android', Version: apiLevel },
    require: () => nativeModule,
    PermissionsAndroid: {
      PERMISSIONS: { BLUETOOTH_SCAN: 'SCAN', BLUETOOTH_CONNECT: 'CONNECT', ACCESS_FINE_LOCATION: 'FINE' },
      RESULTS: { GRANTED: 'granted' },
      requestMultiple: async (permissions) => {
        requests.push([...permissions]);
        return Object.fromEntries(permissions.map((permission) => [permission, isGranted ? 'granted' : 'denied']));
      },
      request: async (permission) => { requests.push([permission]); return isGranted ? 'granted' : 'denied'; },
    },
  });
  return { service, requests, calls };
}

for (const apiLevel of [30, 31, 36]) {
  test(`Android ${apiLevel} requests only operation-specific Bluetooth permissions`, async () => {
    const { service, requests, calls } = loadAndroidPrinter(apiLevel, { paired: [], found: [], discoveryStarted: true });
    assert.equal((await service.scanDevices()).discoveryStatus, 'complete');
    assert.deepEqual(requests, [apiLevel >= 31 ? ['SCAN', 'CONNECT'] : ['FINE']]);
    requests.length = 0;
    await service.connect({ address: 'AA:BB', type: 'BLUETOOTH' });
    assert.deepEqual(requests, apiLevel >= 31 ? [['CONNECT']] : []);
    assert.deepEqual(calls, { scans: 1, connections: 1, prints: 0 });
  });

  test(`Android ${apiLevel} denies scanning before calling native code`, async () => {
    const { service, calls } = loadAndroidPrinter(apiLevel, {}, false);
    await assert.rejects(service.scanDevices(), { code: 'PERMISSION_DENIED' });
    assert.equal(calls.scans, 0);
    if (apiLevel >= 31) {
      await assert.rejects(service.connect({ address: 'AA:BB', type: 'BLUETOOTH' }), { code: 'PERMISSION_DENIED' });
      assert.equal(calls.connections, 0);
    } else {
      await service.connect({ address: 'AA:BB', type: 'BLUETOOTH' });
      assert.equal(calls.connections, 1);
    }
  });
}

test('paired-only native results remain selectable and require an explicit connection', async () => {
  const { service, calls } = loadAndroidPrinter(36, JSON.stringify({
    paired: [{ name: 'XP-470B', address: 'AA:BB' }], found: [], discoveryStarted: false,
  }));
  const result = await service.scanDevices();
  assert.equal(result.discoveryStatus, 'paired_only');
  assert.equal(result.devices[0].name, 'XP-470B');
  assert.equal(result.devices[0].status, 'AVAILABLE');
  assert.equal(service.isConnected(), false);
  assert.deepEqual(calls, { scans: 1, connections: 0, prints: 0 });
  await service.connect(result.devices[0]);
  assert.equal(service.isConnected(), true);
  assert.equal(calls.connections, 1);
});

test('successful and legacy native responses default to complete discovery', async () => {
  for (const metadata of [{ discoveryStarted: true }, {}]) {
    const { service } = loadAndroidPrinter(31, {
      paired: [{ address: 'PAIRED' }], found: [{ address: 'FOUND' }], ...metadata,
    });
    const result = await service.scanDevices();
    assert.equal(result.discoveryStatus, 'complete');
    assert.equal(result.devices.length, 2);
    assert.equal(result.devices[1].address, 'FOUND');
  }
});

test('no-paired refusal, denied native permissions, Bluetooth-off and unsupported hardware stay errors', async () => {
  for (const code of ['DISCOVER', 'PERMISSION_DENIED', 'BT NOT ENABLED', 'EVENT_BLUETOOTH_NOT_SUPPORT']) {
    const failure = Object.assign(new Error(code === 'DISCOVER' ? 'NOT_STARTED: Check Bluetooth and pair the printer in Android Settings.' : code), { code });
    const { service, calls } = loadAndroidPrinter(36, failure);
    await assert.rejects(service.scanDevices(), (error) => error === failure);
    assert.equal(calls.connections, 0);
    assert.equal(calls.prints, 0);
  }
});

test('production ignores saved simulation mode and virtual printer selections', async () => {
  for (const savedMode of [null, 'false', 'true']) {
    const { service, VIRTUAL_PRINTERS, IS_VIRTUAL_PRINTER_ENABLED } = loadPrinterService(false, {
      tnl_virtual_printer_mode: savedMode,
      tnl_paired_printer: JSON.stringify({ type: 'VIRTUAL', address: 'VIRTUAL:SAVED' }),
    });
    assert.equal(IS_VIRTUAL_PRINTER_ENABLED, false);
    assert.equal(await service.initialize(), null);
    assert.equal(service.isVirtualMode, false);
    assert.equal(service.getRememberedDevice(), null);
    let hasScannedPhysicalDevices = false;
    service.bluetoothDriver.scanDevices = async () => { hasScannedPhysicalDevices = true; return []; };
    await service.scanDevices();
    assert.equal(hasScannedPhysicalDevices, true);
    await assert.rejects(service.connect(VIRTUAL_PRINTERS[0]), { code: 'SIMULATION_DISABLED' });
  }
});

test('production rejects simulation activation without disrupting physical printing', async () => {
  const physicalPrinter = { type: 'BLUETOOTH', address: 'AA:BB:CC:DD:EE:FF', name: 'XP470B' };
  const { service } = loadPrinterService(false, {
    tnl_virtual_printer_mode: 'true', tnl_paired_printer: JSON.stringify(physicalPrinter),
  });
  await service.initialize();
  assert.equal(service.getRememberedDevice().address, physicalPrinter.address);
  let hasDisconnected = false;
  let hasPrinted = false;
  service.bluetoothDriver.nativeModule = {
    BluetoothManager: { connect: async () => {}, disconnect: async () => { hasDisconnected = true; } },
    BluetoothTscPrinter: { printLabel: async () => { hasPrinted = true; } },
  };
  await service.connect(physicalPrinter);
  await assert.rejects(service.setVirtualMode(true), { code: 'SIMULATION_DISABLED' });
  assert.equal(hasDisconnected, false);
  assert.equal(service.isVirtualMode, false);
  assert.equal(service.getConnectedDevice().address, physicalPrinter.address);
  const result = await service.printRaw({ width: 100, height: 150 });
  assert.equal(hasPrinted, true);
  assert.equal(result.virtual, false);
});

test('production virtual driver rejects direct scanning, connection, and printing', async () => {
  const { VirtualPrinterDriver } = loadPrinterService(false);
  const driver = new VirtualPrinterDriver();
  await assert.rejects(driver.scanDevices(), { code: 'SIMULATION_DISABLED' });
  await assert.rejects(driver.connect(), { code: 'SIMULATION_DISABLED' });
  await assert.rejects(driver.printLabel(new Uint8Array()), { code: 'SIMULATION_DISABLED' });
});

test('development retains simulation restoration and toggling', async () => {
  const { service, IS_VIRTUAL_PRINTER_ENABLED } = loadPrinterService(true, { tnl_virtual_printer_mode: 'true' });
  assert.equal(IS_VIRTUAL_PRINTER_ENABLED, true);
  assert.equal((await service.initialize()).type, 'VIRTUAL');
  assert.equal((await service.scanDevices()).devices[0].type, 'VIRTUAL');
  const result = await service.printRaw(new Uint8Array([1, 2]));
  assert.equal(result.virtual, true);
  await service.setVirtualMode(false);
  assert.equal(service.isVirtualMode, false);
  assert.equal(service.getConnectedDevice(), null);
  await service.setVirtualMode(true);
  assert.equal(service.getConnectedDevice().type, 'VIRTUAL');
});

test('Bluetooth connection retries a transient native failure once after a cleanup pause', async () => {
  const delays = [];
  const { service } = loadPrinterService(false, {}, (callback, delay) => { delays.push(delay); queueMicrotask(callback); });
  let attempts = 0;
  service.bluetoothDriver.nativeModule = { BluetoothManager: { disconnect: async () => {}, connect: async () => {
    attempts += 1;
    if (attempts === 1) throw Object.assign(new Error('Unable to connect device'), { code: 'Unable to connect device' });
  } } };
  const connected = await service.connect({ type: 'BLUETOOTH', address: 'PRINTER-1' });
  assert.equal(connected.address, 'PRINTER-1');
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [500]);
  assert.equal(service.getRememberedDevice().address, 'PRINTER-1');
});

test('Bluetooth connection reports the second failure and releases the connection guard', async () => {
  const { service } = loadPrinterService(false, {}, (callback) => queueMicrotask(callback));
  let attempts = 0;
  const failure = Object.assign(new Error('Unable to connect device'), { code: 'Unable to connect device' });
  service.bluetoothDriver.nativeModule = { BluetoothManager: { disconnect: async () => {}, connect: async () => { attempts += 1; throw failure; } } };
  const device = { type: 'BLUETOOTH', address: 'PRINTER-1' };
  await assert.rejects(service.connect(device), (error) => error === failure);
  assert.equal(attempts, 2);
  assert.equal(service.isConnected(), false);
  assert.equal(service.getRememberedDevice(), null);
  service.bluetoothDriver.nativeModule.BluetoothManager.connect = async () => { attempts += 1; };
  await service.connect(device);
  assert.equal(attempts, 3);
  assert.equal(service.isConnected(), true);
});

test('Bluetooth connection does not retry permission or other native failures', async () => {
  for (const code of ['PERMISSION_DENIED', 'BT NOT ENABLED', 'UNKNOWN_ERROR']) {
    const { service } = loadPrinterService(false, {}, () => assert.fail('Unexpected retry delay'));
    let attempts = 0;
    service.bluetoothDriver.nativeModule = { BluetoothManager: { disconnect: async () => {}, connect: async () => {
      attempts += 1;
      throw Object.assign(new Error(code), { code });
    } } };
    await assert.rejects(service.connect({ type: 'BLUETOOTH', address: 'PRINTER-1' }), { code });
    assert.equal(attempts, 1);
  }
});

test('overlapping Bluetooth connects share the same device attempt and reject switching targets', async () => {
  const { service } = loadPrinterService(false);
  let finishConnection;
  let attempts = 0;
  const pending = new Promise((resolve) => { finishConnection = resolve; });
  service.bluetoothDriver.nativeModule = { BluetoothManager: { disconnect: async () => {}, connect: async () => { attempts += 1; await pending; } } };
  const device = { type: 'BLUETOOTH', address: 'PRINTER-1' };
  const first = service.connect(device);
  const second = service.connect(device);
  const switchingRejection = assert.rejects(service.connect({ type: 'BLUETOOTH', address: 'PRINTER-2' }), { code: 'CONNECTION_IN_PROGRESS' });
  finishConnection();
  await switchingRejection;
  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.equal(attempts, 1);
  assert.equal(firstResult, secondResult);
});

test('Bluetooth connection retries once when receiving EVENT_UNABLE_CONNECT or contention guidance message', async () => {
  for (const failure of [
    Object.assign(new Error('Unable to connect to printer. The printer may be connected to another device or out of range. Disconnect other devices or restart the printer.'), { code: 'EVENT_UNABLE_CONNECT' }),
    new Error('Unable to connect to printer: socket closed'),
  ]) {
    const delays = [];
    const { service } = loadPrinterService(false, {}, (callback, delay) => { delays.push(delay); queueMicrotask(callback); });
    let attempts = 0;
    service.bluetoothDriver.nativeModule = {
      BluetoothManager: {
        connect: async () => {
          attempts += 1;
          if (attempts === 1) throw failure;
        },
        disconnect: async () => {},
      },
    };
    const connected = await service.connect({ type: 'BLUETOOTH', address: 'PRINTER-1' });
    assert.equal(connected.address, 'PRINTER-1');
    assert.equal(attempts, 2);
    assert.deepEqual(delays, [500]);
    await service.disconnect();
  }
});

test('Bluetooth disconnect passes address and invokes native disconnect to release the RFCOMM socket', async () => {
  const disconnected = [];
  const { service } = loadPrinterService(false);
  service.bluetoothDriver.nativeModule = {
    BluetoothManager: {
      connect: async () => {},
      disconnect: async (address) => { disconnected.push(address); },
    },
  };
  await service.connect({ type: 'BLUETOOTH', address: 'PRINTER-1' });
  assert.equal(service.isConnected(), true);
  await service.disconnect();
  assert.equal(service.isConnected(), false);
  assert.deepEqual(disconnected, ['PRINTER-1']);
});

test('Bluetooth disconnect handles missing device or address gracefully with empty address fallback', async () => {
  const disconnected = [];
  const { service } = loadPrinterService(false);
  service.bluetoothDriver.nativeModule = {
    BluetoothManager: {
      connect: async () => {},
      disconnect: async (address) => { disconnected.push(address); },
    },
  };
  await service.disconnect();
  assert.deepEqual(disconnected, ['']);
});

test('Bluetooth printing is never retried after a native failure', async () => {
  const { service } = loadPrinterService(false, {}, () => assert.fail('Unexpected print retry delay'));
  let printAttempts = 0;
  service.bluetoothDriver.nativeModule = {
    BluetoothManager: { disconnect: async () => {}, connect: async () => {} },
    BluetoothTscPrinter: { printLabel: async () => {
      printAttempts += 1;
      throw Object.assign(new Error('Unable to connect device'), { code: 'Unable to connect device' });
    } },
  };
  await service.connect({ type: 'BLUETOOTH', address: 'PRINTER-1' });
  await assert.rejects(service.printRaw({ width: 100, height: 150 }), { code: 'Unable to connect device' });
  assert.equal(printAttempts, 1);
  assert.equal(service.getPrintHistory().length, 0);
});

function createMemoryStorage(initialValue = null) {
  let storedValue = initialValue;
  return {
    getItem: async () => storedValue,
    setItem: async (key, value) => {
      assert.equal(key, PRINT_AUDIT_OUTBOX_KEY);
      storedValue = value;
    },
    getStoredValue: () => storedValue,
  };
}

function createAuditEntry(index = 1, overrides = {}) {
  return {
    printJobId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    ownerUserId: 'USR-OFFICE',
    shipmentId: 'SHP-2026-001',
    trackingIds: [`TRK-2026-${String(index).padStart(6, '0')}`],
    printerId: 'TEST-PRINTER',
    status: 'PENDING',
    ...overrides,
  };
}

test('label branding uses the fresh server response', async () => {
  const refreshedBranding = { companyName: 'TC & CT Integrated Logistics' };
  let fetchCount = 0;
  const branding = await resolveCurrentLabelBranding(async () => {
    fetchCount += 1;
    return refreshedBranding;
  });

  assert.equal(branding, refreshedBranding);
  assert.equal(fetchCount, 1);
});

test('label branding rejects failed and invalid refreshes', async () => {
  await assert.rejects(
    () => resolveCurrentLabelBranding(async () => { throw new Error('Branding service unavailable'); }),
    /Branding service unavailable/
  );
  await assert.rejects(
    () => resolveCurrentLabelBranding(async () => ({ companyName: '   ' })),
    /could not be verified/
  );
});

test('system label document uses freshly verified branding', async () => {
  const label = {
    trackingId: 'TRK-2026-000101',
    packageIndex: 1,
    packageCount: 1,
    recipientName: 'Juan Dela Cruz',
    destinationHub: 'Manila Hub',
    shipmentId: 'SHP-2026-001',
  };
  const { html, branding } = await prepareVerifiedLabelPrint(label, async () => ({
    companyName: 'Current Cargo',
  }));

  assert.equal(branding.companyName, 'Current Cargo');
  assert.ok(html.includes('CURRENT CARGO'));
  assert.ok(!html.includes('TNL LOGISTICS'));
  await assert.rejects(
    () => prepareVerifiedLabelPrint(label, async () => { throw new Error('Branding service unavailable'); }),
    /Branding service unavailable/
  );
});

test('print audit retries AUTH_PAUSED entries after re-authentication', async () => {
  const outbox = createPrintAuditOutbox(createMemoryStorage());
  const entry = createAuditEntry();
  const unauthorizedError = new Error('Session expired');
  unauthorizedError.response = { status: 401 };

  const pausedStatus = await syncPrintAuditEntry({
    entry,
    outbox,
    sendAudit: async () => { throw unauthorizedError; },
  });

  assert.equal(pausedStatus, 'AUTH_PAUSED');
  assert.equal(await outbox.getPendingCount(entry.ownerUserId), 1);
  const pausedEntries = await outbox.getPendingPrintAudits(entry.ownerUserId);
  assert.equal(pausedEntries[0].status, 'AUTH_PAUSED');

  const retryStatus = await syncPrintAuditEntry({
    entry: pausedEntries[0],
    outbox,
    sendAudit: async () => undefined,
  });

  assert.equal(retryStatus, 'SYNCED');
  assert.equal(await outbox.getPendingCount(entry.ownerUserId), 0);
  assert.deepEqual(await outbox.readAll(), []);
});

test('print audit outbox rejects new jobs at capacity without deleting old entries', async () => {
  const existingEntries = Array.from(
    { length: MAX_OUTBOX_ENTRIES },
    (_, index) => createAuditEntry(index + 1)
  );
  const storage = createMemoryStorage(JSON.stringify(existingEntries));
  const outbox = createPrintAuditOutbox(storage);

  await assert.rejects(() => outbox.assertCapacityAvailable(), OutboxCapacityError);
  await assert.rejects(() => outbox.enqueuePrintAudit(createAuditEntry(MAX_OUTBOX_ENTRIES + 1)), OutboxCapacityError);
  assert.deepEqual(JSON.parse(storage.getStoredValue()), existingEntries);
});

test('print audit storage read failures do not overwrite durable entries', async () => {
  let writeCount = 0;
  const outbox = createPrintAuditOutbox({
    getItem: async () => { throw new Error('Storage unavailable'); },
    setItem: async () => { writeCount += 1; },
  });

  await assert.rejects(() => outbox.enqueuePrintAudit(createAuditEntry()), OutboxStorageError);
  assert.equal(writeCount, 0);
});

test('print audit preflight blocks printing when storage is not writable', async () => {
  const outbox = createPrintAuditOutbox({
    getItem: async () => null,
    setItem: async () => { throw new Error('Storage is read-only'); },
  });

  await assert.rejects(() => outbox.assertCapacityAvailable(), OutboxStorageError);
});

test('QR Code generator produces valid matrix for tracking ID', () => {
  const trackingId = 'TRK-2026-000101';
  const matrix = generateQRMatrix(trackingId);

  assert.ok(Array.isArray(matrix), 'Matrix should be an array');
  assert.ok(matrix.length >= 21, 'Matrix size should be at least Version 1 (21x21)');
  assert.equal(matrix.length, matrix[0].length, 'Matrix should be square');

  // Top-left finder pattern corner module must be black (true)
  assert.equal(matrix[0][0], true, 'Top-left finder pattern corner must be true');
});

function decodeMatrix(matrix, damagedModules = []) {
  const scale = 8;
  const margin = 4;
  const size = (matrix.length + margin * 2) * scale;
  const pixels = new Uint8ClampedArray(size * size * 4).fill(255);
  const damaged = new Set(damagedModules.map(([row, column]) => `${row}:${column}`));
  for (let row = 0; row < matrix.length; row += 1) {
    for (let column = 0; column < matrix.length; column += 1) {
      const isDark = damaged.has(`${row}:${column}`) ? !matrix[row][column] : matrix[row][column];
      if (!isDark) continue;
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const offset = (((row + margin) * scale + y) * size + (column + margin) * scale + x) * 4;
          pixels[offset] = 0;
          pixels[offset + 1] = 0;
          pixels[offset + 2] = 0;
        }
      }
    }
  }
  return jsQR(pixels, size, size)?.data;
}

for (const payload of [
  'TRK-2026-000101',
  'SHP-2026-088|TRK-2026-000882|PACKAGE-2',
  'Recipient: José Dela Cruz | 城市配送 | 09181234567',
  'X'.repeat(180),
]) {
  test(`QR round trip: ${payload.slice(0, 24)}`, () => {
    assert.equal(decodeMatrix(generateQRMatrix(payload)), payload);
  });
}

test('QR decoder recovers payload after limited module damage', () => {
  const payload = 'TRK-2026-000101|SHP-2026-088';
  const matrix = generateQRMatrix(payload);
  const lastModule = matrix.length - 1;
  assert.equal(decodeMatrix(matrix, [[lastModule, lastModule]]), payload);
});

test('generateQRSvgPath generates valid SVG path commands', () => {
  const matrix = generateQRMatrix('TRK-2026-000101');
  const { path, totalSize } = generateQRSvgPath(matrix);

  assert.ok(typeof path === 'string', 'Path should be a string');
  assert.ok(path.startsWith('M'), 'Path should start with Move command');
  assert.ok(path.includes('h1v1h-1z'), 'Path should contain unit square draws');
  assert.ok(typeof totalSize === 'number' && totalSize > 20, 'totalSize should be positive number');
});

test('generateQRBitmapDataUri generates valid monochrome BMP data URI', () => {
  const matrix = generateQRMatrix('TRK-2026-000101');
  const dataUri = generateQRBitmapDataUri(matrix, 2, 1);

  assert.ok(dataUri.startsWith('data:image/bmp;base64,'), 'Should have BMP data URI prefix');

  const base64Data = dataUri.replace('data:image/bmp;base64,', '');
  const buffer = Buffer.from(base64Data, 'base64');

  // Check BMP Magic Number 'BM' (0x42, 0x4D)
  assert.equal(buffer[0], 0x42, 'BMP magic byte 0');
  assert.equal(buffer[1], 0x4d, 'BMP magic byte 1');

  // Check 1-bit per pixel in DIB header (offset 28)
  const bitsPerPixel = buffer.readUInt16LE(28);
  assert.equal(bitsPerPixel, 1, 'Should be 1-bit monochrome BMP');
});

test('normalizeLabelData rejects missing canonical fields', () => {
  assert.throws(() => normalizeLabelData(), IncompleteLabelDataError);
});

test('normalizeLabelData maps shipment and unit fields accurately', () => {
  const shipment = {
    shipmentId: 'SHP-2026-088',
    recipientDetails: {
      fullName: 'Maria Santos',
      contactNumber: '09181234567',
      address: '123 Session Rd, Baguio City',
    },
    destination: 'TNL Baguio Central',
    client: 'Mountain Harvest Corp',
    description: 'Fresh Arabica Beans',
    route: 'La Trinidad to TNL Baguio Central',
    totalAmount: 1850.5,
    units: [{ trackingId: 'TRK-2026-000881' }, { trackingId: 'TRK-2026-000882' }],
  };

  const unit = {
    trackingId: 'TRK-2026-000882',
    packageIndex: 2,
    description: 'Arabica Grade A',
  };

  const result = normalizeLabelData(shipment, unit, 1, 2);

  assert.equal(result.trackingId, 'TRK-2026-000882');
  assert.equal(result.packageIndex, 2);
  assert.equal(result.packageCount, 2);
  assert.equal(result.recipientName, 'Maria Santos');
  assert.equal(result.contactNumber, '09181234567');
  assert.equal(result.address, '123 Session Rd, Baguio City');
  assert.equal(result.destinationHub, 'TNL Baguio Central');
  assert.equal(result.contents, 'Arabica Grade A');
  assert.equal(result.clientName, 'Mountain Harvest Corp');
  assert.equal(result.shipmentId, 'SHP-2026-088');
  assert.equal(result.route, 'La Trinidad to TNL Baguio Central');
  assert.equal(result.totalAmount, 1850.5);
});

test('buildEscPosCommands outputs standard ESC/POS binary stream', () => {
  const labelData = {
    trackingId: 'TRK-2026-000101',
    packageIndex: 1,
    packageCount: 3,
    recipientName: 'Juan Dela Cruz',
    contactNumber: '09171234567',
    address: '12 Session Rd',
    destinationHub: 'TNL Baguio Hub',
    contents: 'Dry Goods',
    clientName: 'Northbridge',
    shipmentId: 'SHP-2026-001',
    route: 'Manila to TNL Baguio',
    totalAmount: 450,
  };

  const bytes = buildEscPosCommands(labelData);
  assert.ok(bytes instanceof Uint8Array, 'Should return Uint8Array');
  assert.ok(bytes.length > 50, 'Command stream should be non-trivial');

  // Check ESC @ (Initialize: 0x1B, 0x40)
  assert.equal(bytes[0], 0x1b);
  assert.equal(bytes[1], 0x40);

  // Check presence of GS ( k (ESC/POS 2D barcode command: 0x1D, 0x28, 0x6B)
  let foundQrCommand = false;
  for (let i = 0; i < bytes.length - 2; i++) {
    if (bytes[i] === 0x1d && bytes[i + 1] === 0x28 && bytes[i + 2] === 0x6b) {
      foundQrCommand = true;
      break;
    }
  }
  assert.ok(foundQrCommand, 'Should contain GS ( k QR code command');

  // Check cut command at end: GS V 0 (0x1D, 0x56, 0x00)
  const lastThree = [bytes[bytes.length - 3], bytes[bytes.length - 2], bytes[bytes.length - 1]];
  assert.deepEqual(lastThree, [0x1d, 0x56, 0x00], 'Should end with GS V 0 paper cut');
});

test('buildLabelHtml generates printable HTML matching prototype layout', () => {
  const labelData = {
    trackingId: 'TRK-2026-000101',
    packageIndex: 1,
    packageCount: 3,
    recipientName: 'Juan Dela Cruz',
    contactNumber: '09171234567',
    address: '12 Session Rd, Baguio City',
    destinationHub: 'TNL Baguio Hub',
    contents: 'Assorted office supplies',
    clientName: 'Northbridge Trading',
    shipmentId: 'SHP-2026-001',
    route: 'Manila to TNL Baguio',
    totalAmount: 450,
  };

  const html = buildLabelHtml(labelData);

  assert.ok(html.includes('<!DOCTYPE html>'), 'Should be valid HTML document');
  assert.ok(html.includes('TNL LOGISTICS'), 'Should include header brand');
  assert.ok(html.includes('PKG 1 / 3'), 'Should include package counter');
  assert.ok(html.includes('SCAN TO TRACK'), 'Should include scan prompt');
  assert.ok(html.includes('TRK-2026-000101'), 'Should include tracking ID');
  assert.ok(html.includes('Juan Dela Cruz'), 'Should include recipient name');
  assert.ok(html.includes('<div class="hub">Manila to TNL Baguio</div>'), 'Should show the entered route below the address');
  assert.ok(html.includes('Assorted office supplies'), 'Should include contents');
  assert.equal(html.includes('PHP '), false, 'Intentional presentation change: omit price');
  assert.ok(html.includes('<svg'), 'Should include SVG QR code');
});

test('buildLabelHtml generates multi-page HTML with CSS page breaks for multiple units', () => {
  const labels = [
    {
      trackingId: 'TRK-2026-000101',
      packageIndex: 1,
      packageCount: 2,
      recipientName: 'Juan Dela Cruz',
      contactNumber: '09171234567',
      address: '12 Session Rd',
      destinationHub: 'TNL Baguio Hub',
      contents: 'Office Supplies',
      clientName: 'Northbridge',
      shipmentId: 'SHP-2026-001',
      route: 'Manila to TNL Baguio',
      totalAmount: 450,
    },
    {
      trackingId: 'TRK-2026-000102',
      packageIndex: 2,
      packageCount: 2,
      recipientName: 'Juan Dela Cruz',
      contactNumber: '09171234567',
      address: '12 Session Rd',
      destinationHub: 'TNL Baguio Hub',
      contents: 'Office Supplies',
      clientName: 'Northbridge',
      shipmentId: 'SHP-2026-001',
      route: 'Manila to TNL Baguio',
      totalAmount: 450,
    },
  ];

  const html = buildLabelHtml(labels);

  assert.ok(html.includes('<!DOCTYPE html>'), 'Should be valid HTML document');
  assert.ok(html.includes('SHP-2026-001 (2 Labels)'), 'Title should reflect multiple labels');
  assert.ok(html.includes('TRK-2026-000101'), 'Should include first tracking ID');
  assert.ok(html.includes('TRK-2026-000102'), 'Should include second tracking ID');
  assert.ok(html.includes('PKG 1 / 2'), 'Should include Unit 1 counter');
  assert.ok(html.includes('PKG 2 / 2'), 'Should include Unit 2 counter');
  assert.ok(html.includes('page-break-after: always'), 'Should include CSS print page break');
});

test('buildLabelHtml escapes all untrusted label text', () => {
  const hostile = '<img src=x onerror="alert(1)">\'&';
  const html = buildLabelHtml({
    trackingId: hostile,
    packageIndex: 1,
    packageCount: 1,
    recipientName: hostile,
    contactNumber: hostile,
    address: hostile,
    destinationHub: hostile,
    contents: hostile,
    clientName: hostile,
    shipmentId: hostile,
    route: hostile,
    totalAmount: 1,
  });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('onerror="'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('&#39;&amp;'));
});

test('buildEscPosCommands applies dynamic company branding to byte stream', () => {
  const labelData = {
    trackingId: 'TRK-2026-000101',
    packageIndex: 1,
    packageCount: 1,
    recipientName: 'Juan Dela Cruz',
    destinationHub: 'Manila Hub',
  };

  const bytes = buildEscPosCommands(labelData, { companyName: 'TC & CT Integrated Logistics' });
  const textFromBytes = String.fromCharCode(...bytes);

  assert.ok(textFromBytes.includes('TC & CT INTEGRATED LOGISTICS'), 'Byte stream should contain custom business name');
});

test('buildLabelHtml applies dynamic company branding and badge initial in mobile', () => {
  const labelData = {
    trackingId: 'TRK-2026-000101',
    packageIndex: 1,
    packageCount: 1,
    recipientName: 'Juan Dela Cruz',
    destinationHub: 'Manila Hub',
    shipmentId: 'SHP-2026-001',
  };

  const html = buildLabelHtml(labelData, { companyName: 'TC & CT Integrated Logistics' });
  assert.ok(html.includes('TC &amp; CT INTEGRATED LOGISTICS'), 'Should include escaped company name');
  assert.ok(html.includes('TRK-2026-000101 - TC &amp; CT Integrated Logistics Shipping Label'), 'Document title must reflect company name');

  const acmeHtml = buildLabelHtml(labelData, 'Acme Cargo');
  assert.ok(acmeHtml.includes('ACME CARGO'), 'Should include custom uppercase brand title');
});

test('buildTsplOptions generates landscape TSPL payload with border, divider lines, and enlarged fonts without T badge', () => {
  const labelData = {
    trackingId: 'TRK-2026-000006',
    packageIndex: 1,
    packageCount: 1,
    recipientName: 'Baguio Electrical Supply',
    contactNumber: '0917-000-0006',
    address: 'Baguio City',
    destinationHub: 'TNL Baguio',
    contents: 'Workflow fixture 6',
    shipmentId: 'SHP-2026-006',
    clientName: 'Sunrise Hardware',
    route: 'Manila to TNL Baguio',
    totalAmount: 500,
  };

  const tspl = buildTsplOptions(labelData, { companyName: 'TC & CT Integrated Logistics' });

  // Label paper geometry
  assert.equal(tspl.width, 100);
  assert.equal(tspl.height, 150);
  assert.equal(tspl.direction, 0);

  // Enlarged 336x336 dot QR bitmap (42mm x 42mm) centered with ~4.75mm padding beside text at y=480
  assert.equal(tspl.image.length, 1);
  assert.equal(tspl.image[0].width, 336, 'QR bitmap width should be 336 dots (42mm)');
  assert.equal(tspl.image[0].mode, 0, 'QR bitmap mode should be OVERWRITE (0)');
  assert.ok(tspl.image[0].x >= 250 && tspl.image[0].x + tspl.image[0].width <= 625, 'QR bitmap must fit between footer and header dividers');
  assert.ok(tspl.image[0].y >= 69 && tspl.image[0].y + tspl.image[0].width <= 450, 'QR bitmap must leave padding before recipient text at y=480');
  assert.ok(!tspl.image[0].image.startsWith('data:'), 'Native TSPL image payload must be raw base64 without data URI prefix');

  // No T logo badge text
  const badgeTexts = tspl.text.filter((t) => t.text === 'T');
  assert.equal(badgeTexts.length, 0, 'Must not render isolated T brand badge');

  // Full company name without premature truncation
  const brandTitleItem = tspl.text.find((t) => t.text === 'TC & CT INTEGRATED LOGISTICS');
  assert.ok(brandTitleItem, 'Must contain full company name');
  assert.equal(brandTitleItem.fonttype, '4', 'Brand title must use large font 4');
  assert.equal(brandTitleItem.bold, true);

  // Prominent bold recipient name (font 4) above bold tracking ID (font 3)
  const recipientItem = tspl.text.find((t) => t.text === 'Baguio Electrical Supply');
  assert.ok(recipientItem);
  assert.equal(recipientItem.fonttype, '4');
  assert.equal(recipientItem.bold, true);

  const trkItem = tspl.text.find((t) => t.text === 'TRK-2026-000006');
  assert.ok(trkItem);
  assert.equal(trkItem.fonttype, '3');
  assert.equal(trkItem.bold, true);

  const addressItem = tspl.text.find((t) => t.text === 'Baguio City');
  assert.ok(addressItem);

  const hubItem = tspl.text.find((t) => t.text === 'Manila to TNL Baguio');
  assert.ok(hubItem);
  assert.equal(hubItem.fonttype, addressItem.fonttype);
  assert.equal(hubItem.bold, false);

  // Enlarged footer fonts (font 3)
  const contentsItem = tspl.text.find((t) => t.text.includes('Workflow fixture 6'));
  assert.ok(contentsItem);
  assert.equal(contentsItem.fonttype, '3', 'Contents should use font 3 for readability');

  const shipmentItem = tspl.text.find((t) => t.text.includes('SHP-2026-006'));
  assert.ok(shipmentItem);
  assert.equal(shipmentItem.fonttype, '3', 'Shipment should use font 3 for readability');

  // Solid border & header divider lines in reverse array
  assert.ok(Array.isArray(tspl.reverse), 'Should include reverse blocks for solid lines');
  assert.equal(tspl.reverse.filter((block) => block.width === 4 || block.width === 680).length, 5);

  for (const [dividerX, startY] of [[250, 85]]) {
    const dashes = tspl.reverse.filter((block) => block.x === dividerX);
    assert.ok(dashes.length > 1, 'Each divider must contain separated dashes');
    assert.equal(dashes[0].y, startY);
    assert.equal(dashes.at(-1).y + dashes.at(-1).height, 1131, 'Final dash must touch the inside edge of the right border');
    for (let dashIndex = 0; dashIndex < dashes.length; dashIndex += 1) {
      const dash = dashes[dashIndex];
      assert.ok(dash.y + dash.height <= 1131, 'Dashes must not overlap or overflow the right border');
      if (dashIndex > 0) {
        const previousDash = dashes[dashIndex - 1];
        assert.ok(dash.y > previousDash.y + previousDash.height, 'Dashes must have gaps and must not invert each other');
      }
    }
  }
  const withoutTotal = buildTsplOptions({ ...labelData, totalAmount: null });
  assert.equal(withoutTotal.reverse.some((block) => block.x === 125), false, 'Total divider must be omitted when there is no total');

  assert.equal(tspl.text.some(item => /^(Total|Client|Contents):/.test(item.text)), false);
  assert.equal(tspl.reverse.some(block => block.x === 125), false);
});

test('Bluetooth Notes and Shipment use the full footer without price or client space', () => {
  for (const contents of ['', 'General goods, workflow fixture Testing test Test and testing again', 'A'.repeat(150)]) {
    const shipmentId = 'SHP-' + '1234567890'.repeat(12);
    const payload = buildTsplOptions({ contents, shipmentId, clientName: 'Hidden Client', totalAmount: 1249.85,
      address: 'Unit 402, Trade Tower, Binondo, Manila', route: 'Manila to TNL Labo C.N. via regional distribution warehouse' });
    const start = payload.text.findIndex(item => /^(Notes|Shipment):/.test(item.text));
    const footer = payload.text.slice(start);
    const shipmentIndex = footer.findIndex(item => item.text.startsWith('Shipment:'));
    assert.equal(footer.slice(0, shipmentIndex).map(item => item.text).join('').replace(/\s/g, ''),
      contents ? `Notes:${contents.replace(/\s/g, '')}` : '');
    assert.equal(footer.slice(shipmentIndex).map(item => item.text).join('').replace(/\s/g, ''), `Shipment:${shipmentId}`);
    assert.equal(payload.text.some(item => /^(Client|Total|Contents):/.test(item.text)), false);
    assert.equal(payload.reverse.some(block => block.x === 125), false);
    const metrics = { '1': [8, 12], '2': [12, 20], '3': [16, 24] };
    const dividerX = payload.reverse.find(block => block.width === 2 && block.y === 85).x;
    assert.ok(dividerX < 313);
    for (const item of footer) {
      const [width, height] = metrics[item.fonttype];
      assert.ok(item.y >= 85 && item.y + item.text.length * width <= 1111);
      assert.ok(item.x - height >= 75 && item.x < dividerX);
    }
    if (shipmentIndex > 0) assert.ok(footer[shipmentIndex].x < footer[shipmentIndex - 1].x - 24);
  }
});

test('Bluetooth geometry is independent of hidden price and client values', () => {
  const baseline = buildTsplOptions({ contents: 'Goods' });
  for (const totalAmount of [null, 0, 500, 1234567890.99]) {
    assert.deepEqual(buildTsplOptions({ contents: 'Goods', totalAmount, clientName: 'C'.repeat(500) }), baseline);
  }
});

test('Bluetooth footer rejects text that cannot fit instead of silently truncating it', () => {
  assert.throws(() => buildTsplOptions({ contents: 'A'.repeat(2000) }), /footer is too long/);
});

test('Bluetooth address keeps Manila together and uses the available width before the right border', () => {
  const address = 'Unit 402, Trade Tower, Binondo, Manila';
  const payload = buildTsplOptions({ address, destinationHub: 'TNL Labo C.N.' });
  const addressLines = payload.text.filter((item) => item.y === 480 && item.x <= 430 && item.x >= 378);
  assert.equal(addressLines.length, 1);
  assert.equal(addressLines[0].text, address);
  assert.ok(addressLines[0].y + address.length * 16 <= 1111);
});

test('Bluetooth address preserves longer text and wraps at word boundaries', () => {
  const address = 'Building 17, Warehouse District, Barangay San Antonio, Quezon City, Metro Manila, Philippines';
  const payload = buildTsplOptions({ address });
  const addressLines = payload.text.filter((item) => item.y === 480 && item.x <= 430 && item.x >= 378);
  assert.equal(addressLines.map((item) => item.text).join(' '), address);
  const widths = { '1': 8, '2': 12, '3': 16 };
  for (const line of addressLines) {
    assert.ok(line.y + line.text.length * widths[line.fonttype] <= 1111);
    assert.ok(line.x >= 378, 'Address must stay clear of the destination hub');
  }
});

test('Bluetooth label fits registration text limits together without truncating address or contents', () => {
  const payload = buildTsplOptions({ address: 'A'.repeat(80), contents: 'D'.repeat(120),
    clientName: 'C'.repeat(150), route: 'R'.repeat(150), shipmentId: 'SHP-2026-014', totalAmount: 1249.85 });
  const addressLines = payload.text.filter((item) => item.y === 480 && item.x <= 430 && item.x >= 378);
  assert.equal(addressLines.map((item) => item.text).join(''), 'A'.repeat(80));
  const contentsStart = payload.text.findIndex((item) => item.text.startsWith('Notes:'));
  const shipmentStart = payload.text.findIndex((item) => item.text.startsWith('Shipment:'));
  assert.equal(payload.text.slice(contentsStart, shipmentStart).map((item) => item.text).join('').replace(/\s/g, ''),
    `Notes:${'D'.repeat(120)}`);
  const widths = { '1': 8, '2': 12, '3': 16, '4': 24 };
  for (const item of payload.text.slice(contentsStart)) {
    assert.ok(item.y + item.text.length * widths[item.fonttype] + (item.bold ? 1 : 0) <= 1111);
    assert.ok(item.x >= 90);
  }
});

test('Bluetooth body uses the entered route without an added arrow or destination substitution', () => {
  for (const route of ['Quezon City to Cebu via Lucena', 'R'.repeat(150)]) {
    const payload = buildTsplOptions({ address: 'Test address', destinationHub: 'UNRELATED HUB', route });
    const routeLines = payload.text.filter((item) => item.y === 480 && item.x < 430);
    assert.equal(routeLines.map((item) => item.text).join('').replace(/\s/g, ''), route.replace(/\s/g, ''));
    assert.equal(payload.text.some((item) => item.text.startsWith('Route:')), false);
    assert.ok(payload.text.every((item) => !item.text.startsWith('->') && !item.text.includes('UNRELATED HUB')));
  }
  const withoutRoute = buildTsplOptions({ address: 'Test address', destinationHub: 'UNRELATED HUB' });
  assert.equal(withoutRoute.text.some((item) => item.y === 480 && item.x < 430), false);
});

test('mobile HTML labels show the escaped entered route instead of a destination prefix', () => {
  const label = { trackingId: 'TRK-2026-000058', packageIndex: 1, packageCount: 1,
    destinationHub: 'UNRELATED HUB', route: 'Quezon <City> to Cebu',
    clientName: 'Example Client', contents: 'D'.repeat(120), shipmentId: 'SHP-2026-014', totalAmount: 500 };
  const html = buildLabelHtml(label);
  assert.ok(html.includes('<div class="hub">Quezon &lt;City&gt; to Cebu</div>'));
  assert.equal(html.split('Quezon &lt;City&gt; to Cebu').length - 1, 1, 'Route must appear only once');
  assert.equal(html.includes('UNRELATED HUB'), false);
  assert.ok(html.indexOf('class="recipient"') < html.indexOf('class="tracking-id"'), 'Recipient name must precede tracking ID in HTML label');
  assert.match(html, /border:\s*none;\s*padding:\s*0;/, 'HTML QR container should be borderless to match XP-470B thermal printable');
  assert.ok(html.indexOf('class="contents-field"') < html.indexOf('class="shipment-field"'));
  assert.equal(html.includes('class="client-field"'), false);
  assert.equal(html.includes('class="total-row"'), false);
  assert.ok(html.includes('>Notes:</span>'));
  assert.equal(html.includes('>Contents:</span>'), false);
  assert.ok(html.includes('D'.repeat(120)), 'Complete contents must be retained');
  assert.equal(buildLabelHtml({ ...label, route: null }).includes('<div class="hub">'), false);
});


test('HTML Notes retain empty, long, and escaped descriptions in single and batch labels', () => {
  for (const contents of ['', 'D'.repeat(120), '<script>"fragile" & safe</script>']) {
    const label = { trackingId: 'TRK-2026-000058', packageIndex: 2, packageCount: 3,
      contents, shipmentId: 'SHP-' + '9'.repeat(120), clientName: 'HIDDEN_CLIENT', totalAmount: 987654 };
    for (const labels of [label, [label, { ...label, trackingId: 'TRK-2026-000059', packageIndex: 3 }]]) {
      const html = buildLabelHtml(labels);
      assert.doesNotMatch(html, /HIDDEN_CLIENT|987654|>Client:|>Total:|>Contents:/);
      assert.ok(html.includes(label.shipmentId));
      assert.ok(html.includes('PKG 2 / 3'));
      assert.ok(html.includes('overflow-wrap: anywhere'));
      if (contents.startsWith('<')) {
        assert.ok(html.includes('&lt;script&gt;&quot;fragile&quot; &amp; safe&lt;/script&gt;'));
        assert.equal(html.includes(contents), false);
      } else assert.ok(html.includes(contents));
    }
  }
});


test('ESC/POS footer keeps original Notes and shipment while omitting populated price and client', () => {
  for (const contents of ['', 'Original notes & fragile', 'D'.repeat(120)]) {
    const label = { trackingId: 'TRK-2026-000058', recipientName: 'Recipient', packageIndex: 2, packageCount: 3,
      contents, shipmentId: 'SHP-2026-014', clientName: 'HIDDEN_CLIENT', totalAmount: 987654 };
    const bytes = buildEscPosCommands(label);
    const text = Buffer.from(bytes).toString('ascii');
    assert.doesNotMatch(text, /CONTENTS:|CLIENT:|TOTAL:|HIDDEN_CLIENT|987654/);
    if (contents) assert.ok(text.includes(`NOTES: ${contents}`));
    assert.ok(text.includes(`SHIPMENT: ${label.shipmentId}`));
    assert.ok(text.includes(label.trackingId));
    assert.ok(text.includes('PKG 2 / 3'));
  }
});

test('ThermalLabelPreviewModal enforces synchronous double-tap lock and recipient-first XP-470B preview layout', () => {
  const source = readFileSync(new URL('../src/components/common/ThermalLabelPreviewModal.js', import.meta.url), 'utf8');

  assert.match(source, /isPrinting:\s*isPrinterPrinting/);
  assert.match(source, /isConnecting/);
  assert.match(source, /directPrintInFlightRef = React\.useRef\(false\)/);
  assert.match(source, /directPrintInFlightRef\.current\s*=\s*true/);
  assert.match(source, /handleDirectPrintPress/);
  assert.match(source, /Printer Ready: \$\{connectedDevice\?\.name \|\| 'Thermal Printer'\}/);
  assert.doesNotMatch(source, /Brother RJ-2035B/);
  assert.match(source, /<Text style=\{styles\.cancelBtnText\}>Cancel<\/Text>/);
  assert.match(source, /System \/ PDF/);

  // Recipient name must appear above tracking ID to match XP-470B TSPL output
  const recipientIndex = source.indexOf('{currentLabel.recipientName}');
  const trackingIndex = source.indexOf('{currentLabel.trackingId}', recipientIndex > 0 ? source.indexOf('metaContainer') : 0);
  assert.ok(recipientIndex > 0 && trackingIndex > recipientIndex, 'Recipient name must render above tracking ID in labelBody');
});

test('all three mobile print screens open preview before thermal dispatch and enforce ref + cooldown guards', () => {
  const registrationSource = readFileSync(new URL('../src/features/shipments/components/RegistrationResult.js', import.meta.url), 'utf8');
  const shipmentDetailSource = readFileSync(new URL('../src/features/shipments/components/ShipmentDetailScreen.js', import.meta.url), 'utf8');
  const parcelDetailSource = readFileSync(new URL('../src/features/shipments/components/ParcelDetailScreen.js', import.meta.url), 'utf8');

  // RegistrationResult: opens preview on print & reprint confirm, guards onPrintDirect, no premature setHasPrintedInSession(true)
  assert.match(registrationSource, /const handlePrintLabels = useCallback\(\(\) => \{[\s\S]*?setPreviewVisible\(true\);/);
  assert.match(registrationSource, /onPrintDirect=\{async \(\) => \{\s*if \(isPrintingRef\.current \|\| isPrinting \|\| isPrinterContextPrinting \|\| cooldownSeconds > 0 \|\| !canonicalShipment\) \{\s*return;\s*\}\s*isPrintingRef\.current = true;\s*setPreviewVisible\(false\);\s*await executeActualPrint\(\);/);
  assert.match(registrationSource, /await printParcelLabels\(canonicalShipment\)/);

  // ShipmentDetailScreen: opens preview on print & reprint confirm, guards onPrintDirect with ref + cooldown + context
  assert.match(shipmentDetailSource, /isPrinting:\s*isPrinterContextPrinting/);
  assert.match(shipmentDetailSource, /const handlePrintAllPress = \(\) => \{[\s\S]*?setPreviewVisible\(true\);/);
  assert.match(shipmentDetailSource, /onPrintDirect=\{async \(\) => \{\s*if \(isPrintingRef\.current \|\| isPrinting \|\| isPrinterContextPrinting \|\| isCoolingDown \|\| Boolean\(labelDataError\) \|\| units\.length === 0\) \{\s*return;\s*\}\s*setPreviewVisible\(false\);\s*await handlePrintAll\(\);/);
  assert.match(shipmentDetailSource, /await printParcelLabels\(shipment\)/);

  // ParcelDetailScreen: opens preview on print & reprint confirm, guards onPrintDirect with ref + cooldown + context
  assert.match(parcelDetailSource, /isPrinting:\s*isPrinterContextPrinting/);
  assert.match(parcelDetailSource, /const handleReprintPress = \(\) => \{[\s\S]*?setPreviewVisible\(true\);/);
  assert.match(parcelDetailSource, /onPrintDirect=\{async \(\) => \{\s*if \(isReprintingRef\.current \|\| isReprinting \|\| isPrinterContextPrinting \|\| isCoolingDown \|\| !previewLabel\) \{\s*return;\s*\}\s*setPreviewVisible\(false\);\s*await handleReprint\(\);/);
  assert.match(parcelDetailSource, /await printParcelLabels\(shipment, \[canonicalUnit\]\)/);
});
