import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  buildInitialEditForm,
  validateShipmentEditForm,
  calculateShippingFeeForRate,
  buildShipmentUpdatePayload,
} from '../src/features/shipments/shipmentEditValidation.mjs';
import {
  CACHE_SLOTS,
  getCacheRevision,
  invalidateBusinessEvent,
} from '../src/services/api/responseCache.mjs';

test('buildInitialEditForm hydrates editable fields and read-only recipient snapshot', () => {
  const form = buildInitialEditForm({
    clientId: 'CL-001',
    recipient: 'Fallback Name',
    recipientDetails: {
      fullName: 'Juan Dela Cruz',
      contactNumber: '09171234567',
      address: '123 Main St, Daet',
    },
    route: 'Manila to Daet',
    description: 'General Goods',
    shippingFee: 350.5,
    otherCharges: 25,
  });

  assert.deepEqual(form, {
    clientId: 'CL-001',
    recipientName: 'Juan Dela Cruz',
    recipientContact: '09171234567',
    recipientAddress: '123 Main St, Daet',
    route: 'Manila to Daet',
    description: 'General Goods',
    shippingFee: '350.5',
    otherCharges: '25',
  });
});

test('validateShipmentEditForm accepts valid clean shipment edits and omits derived recipient fields from payload', () => {
  const form = {
    clientId: 'CL-002',
    recipientName: 'Second Client',
    recipientContact: '09179998888',
    recipientAddress: '456 Updated Ave',
    route: 'Manila to Naga',
    description: 'Fragile items',
    shippingFee: '420.50',
    otherCharges: '79.50',
  };

  const result = validateShipmentEditForm(form, {
    soaLocked: false,
    originalClientId: 'CL-001',
    originalShippingFee: 300,
    originalOtherCharges: 0,
    amountPaid: 0,
  });

  assert.equal(result.isValid, true);
  assert.deepEqual(result.errors, {});
  assert.equal(result.totalAmount, 500);
  assert.deepEqual(buildShipmentUpdatePayload(form), {
    clientId: 'CL-002',
    route: 'Manila to Naga',
    description: 'Fragile items',
    shippingFee: 420.5,
    otherCharges: 79.5,
  });
});

test('validateShipmentEditForm rejects missing client and invalid fees', () => {
  const result = validateShipmentEditForm({
    clientId: '',
    route: '',
    description: '',
    shippingFee: '12.345',
    otherCharges: '-5',
  });

  assert.equal(result.isValid, false);
  assert.ok(result.errors.clientId);
  assert.ok(result.errors.shippingFee);
  assert.ok(result.errors.otherCharges);
});

test('validateShipmentEditForm enforces SOA lock on client and fees while allowing route/notes edits', () => {
  const lockedContext = {
    soaLocked: true,
    originalClientId: 'CL-001',
    originalShippingFee: 500,
    originalOtherCharges: 50,
    amountPaid: 0,
  };

  const metadataOnly = validateShipmentEditForm({
    clientId: 'CL-001',
    route: 'Manila to Daet',
    description: 'Corrected Notes',
    shippingFee: '500',
    otherCharges: '50',
  }, lockedContext);
  assert.equal(metadataOnly.isValid, true);

  const tampered = validateShipmentEditForm({
    clientId: 'CL-002',
    route: 'Manila to Daet',
    description: 'Corrected Notes',
    shippingFee: '550',
    otherCharges: '75',
  }, lockedContext);
  assert.equal(tampered.isValid, false);
  assert.ok(tampered.errors.clientId);
  assert.ok(tampered.errors.shippingFee);
  assert.ok(tampered.errors.otherCharges);
});

test('validateShipmentEditForm enforces totalAmount >= amountPaid floor', () => {
  const belowPaid = validateShipmentEditForm({
    clientId: 'CL-001',
    route: 'Manila to Daet',
    description: 'Goods',
    shippingFee: '200',
    otherCharges: '50',
  }, {
    soaLocked: false,
    amountPaid: 300,
  });

  assert.equal(belowPaid.isValid, false);
  assert.match(belowPaid.errors.totalAmount, /300\.00/);

  const equalPaid = validateShipmentEditForm({
    clientId: 'CL-001',
    route: 'Manila to Daet',
    description: 'Goods',
    shippingFee: '250',
    otherCharges: '50',
  }, {
    soaLocked: false,
    amountPaid: 300,
  });

  assert.equal(equalPaid.isValid, true);
});

test('responseCache invalidates shipment and dashboard slots on SHIPMENT_UPDATED and SHIPMENT_DELETED', () => {
  const beforeShipments = getCacheRevision(CACHE_SLOTS.SHIPMENTS);
  const beforeDashboard = getCacheRevision(CACHE_SLOTS.DASHBOARD);

  invalidateBusinessEvent('SHIPMENT_UPDATED');
  assert.equal(getCacheRevision(CACHE_SLOTS.SHIPMENTS), beforeShipments + 1);
  assert.equal(getCacheRevision(CACHE_SLOTS.DASHBOARD), beforeDashboard + 1);

  invalidateBusinessEvent('SHIPMENT_DELETED');
  assert.equal(getCacheRevision(CACHE_SLOTS.SHIPMENTS), beforeShipments + 2);
  assert.equal(getCacheRevision(CACHE_SLOTS.DASHBOARD), beforeDashboard + 2);
});

test('calculateShippingFeeForRate computes fixed-point half-up fee with 40 minimum and rejects invalid inputs', () => {
  assert.deepEqual(calculateShippingFeeForRate(21.25, 250), {
    feeCents: 531250,
    feeAmount: 5312.5,
    editableValue: '5312.5',
  });
  assert.deepEqual(calculateShippingFeeForRate(4.115, 10.05), {
    feeCents: 4136,
    feeAmount: 41.36,
    editableValue: '41.36',
  });
  assert.deepEqual(calculateShippingFeeForRate(1.115, 10.05), {
    feeCents: 4000,
    feeAmount: 40,
    editableValue: '40',
  });
  assert.equal(calculateShippingFeeForRate(0, 250), null);
  assert.equal(calculateShippingFeeForRate(10, null), null);
  assert.equal(calculateShippingFeeForRate('bad', 100), null);
});

test('shipment detail page renders dynamic appliedVolumetricDivisor instead of hardcoded 5,000', () => {
  const source = readFileSync(new URL('../src/app/shipments/[shipmentId]/index.js', import.meta.url), 'utf8');
  assert.ok(!source.includes('VOLUMETRIC WEIGHT (÷5,000)'));
  assert.ok(source.includes('shipment.appliedVolumetricDivisor'));
  assert.ok(source.includes('VOLUMETRIC WEIGHT (÷${formattedDivisor})'));
});
