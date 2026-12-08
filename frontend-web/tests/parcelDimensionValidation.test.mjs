import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildInitialParcelDimensionForm,
  validateParcelDimensionForm,
  previewUpdatedShipmentMetrics,
  buildParcelDimensionUpdatePayload,
} from '../src/features/shipments/parcelDimensionValidation.mjs';

test('buildInitialParcelDimensionForm hydrates numeric strings cleanly', () => {
  const form = buildInitialParcelDimensionForm({
    weightKg: 2.5,
    lengthCm: 40,
    widthCm: 30.25,
    heightCm: 25,
  });

  assert.deepEqual(form, {
    weightKg: '2.5',
    lengthCm: '40',
    widthCm: '30.25',
    heightCm: '25',
  });
});

test('validateParcelDimensionForm validates bounds, precision, and computes volume', () => {
  const valid = validateParcelDimensionForm({
    weightKg: '20.00',
    lengthCm: '50',
    widthCm: '40',
    heightCm: '30',
  });
  assert.equal(valid.isValid, true);
  assert.equal(valid.unitVolumeCm3, 60000);
  assert.equal(valid.unitVolumeCbm, 0.06);

  const invalid = validateParcelDimensionForm({
    weightKg: '0',
    lengthCm: '3500',
    widthCm: '12.345',
    heightCm: '',
  });
  assert.equal(invalid.isValid, false);
  assert.ok(invalid.errors.weightKg);
  assert.ok(invalid.errors.lengthCm);
  assert.ok(invalid.errors.widthCm);
  assert.ok(invalid.errors.heightCm);
});

test('previewUpdatedShipmentMetrics recomputes shipment rollups and fee floor accurately', () => {
  const shipment = {
    appliedVolumetricDivisor: 5000,
    appliedRatePerKilo: 100,
    otherCharges: 20,
    amountPaid: 1000,
    units: [
      { trackingId: 'TRK-1', weightKg: 1.25, lengthCm: 40, widthCm: 30, heightCm: 25 },
      { trackingId: 'TRK-2', weightKg: 1.25, lengthCm: 40, widthCm: 30, heightCm: 25 },
    ],
  };

  // Enlarge unit 1: actual 21.25 kg, vol 90,000/5000 = 18.00 kg -> billable 21.25 kg -> fee 2125, total 2145
  const enlarged = previewUpdatedShipmentMetrics(shipment, 'TRK-1', {
    weightKg: '20',
    lengthCm: '50',
    widthCm: '40',
    heightCm: '30',
  });
  assert.equal(enlarged.isValid, true);
  assert.equal(enlarged.totalActualWeight, 21.25);
  assert.equal(enlarged.totalVolumetricWeight, 18);
  assert.equal(enlarged.billableWeight, 21.25);
  assert.equal(enlarged.recalculatedShippingFee, 2125);
  assert.equal(enlarged.recalculatedTotalAmount, 2145);
  assert.equal(enlarged.isBelowAmountPaid, false);

  // Shrink unit 1: actual 2.25 kg, vol 31,000/5000 = 6.20 kg -> billable 6.20 kg -> fee 620, total 640 < 1000 paid
  const shrunk = previewUpdatedShipmentMetrics(shipment, 'TRK-1', {
    weightKg: '1',
    lengthCm: '10',
    widthCm: '10',
    heightCm: '10',
  });
  assert.equal(shrunk.isValid, true);
  assert.equal(shrunk.billableWeight, 6.2);
  assert.equal(shrunk.recalculatedShippingFee, 620);
  assert.equal(shrunk.recalculatedTotalAmount, 640);
  assert.equal(shrunk.isBelowAmountPaid, true);
});

test('buildParcelDimensionUpdatePayload builds clean request with optional expectedRevision', () => {
  const payload = buildParcelDimensionUpdatePayload(
    { weightKg: '5.5', lengthCm: '40', widthCm: '30', heightCm: '20' },
    true,
    3
  );
  assert.deepEqual(payload, {
    weightKg: 5.5,
    lengthCm: 40,
    widthCm: 30,
    heightCm: 20,
    recalculateShippingFee: true,
    expectedRevision: 3,
  });
});
