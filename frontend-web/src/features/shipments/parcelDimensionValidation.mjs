import {
  calculateFixedMetrics,
  calculateParcelTotals,
  calculatePerParcelBillableCents,
  calculateTotalCents,
} from './fixedPointPricing.mjs';

export const MIN_WEIGHT_KG = 0.01;
export const MAX_WEIGHT_KG = 50000;
export const MIN_DIMENSION_CM = 0.1;
export const MAX_LENGTH_CM = 3000;
export const MAX_WIDTH_CM = 1000;
export const MAX_HEIGHT_CM = 1000;
export const MAX_VOLUME_CBM = 999999.9999;

const TWO_DECIMAL_PATTERN = /^\d+(?:\.\d{1,2})?$/;

function toEditableNumberString(value) {
  if (value === null || value === undefined || value === '') return '';
  const num = Number(value);
  if (!Number.isFinite(num)) return '';
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function parseBoundedNumber(raw, min, max, label) {
  const text = String(raw ?? '').trim();
  if (!text) return { error: `${label} is required.` };
  if (!TWO_DECIMAL_PATTERN.test(text)) {
    return { error: `${label} must be a positive number with up to 2 decimal places.` };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value < min) {
    return { error: `${label} must be at least ${min}.` };
  }
  if (value > max) {
    return { error: `${label} cannot exceed ${max.toLocaleString('en-US')}.` };
  }
  return { value };
}

export function buildInitialParcelDimensionForm(unit = {}) {
  return {
    weightKg: toEditableNumberString(unit?.weightKg),
    lengthCm: toEditableNumberString(unit?.lengthCm),
    widthCm: toEditableNumberString(unit?.widthCm),
    heightCm: toEditableNumberString(unit?.heightCm),
  };
}

export function validateParcelDimensionForm(form = {}) {
  const errors = {};
  const weight = parseBoundedNumber(form.weightKg, MIN_WEIGHT_KG, MAX_WEIGHT_KG, 'Weight (kg)');
  const length = parseBoundedNumber(form.lengthCm, MIN_DIMENSION_CM, MAX_LENGTH_CM, 'Length (cm)');
  const width = parseBoundedNumber(form.widthCm, MIN_DIMENSION_CM, MAX_WIDTH_CM, 'Width (cm)');
  const height = parseBoundedNumber(form.heightCm, MIN_DIMENSION_CM, MAX_HEIGHT_CM, 'Height (cm)');

  if (weight.error) errors.weightKg = weight.error;
  if (length.error) errors.lengthCm = length.error;
  if (width.error) errors.widthCm = width.error;
  if (height.error) errors.heightCm = height.error;

  let unitVolumeCm3 = null;
  let unitVolumeCbm = null;
  if (!length.error && !width.error && !height.error) {
    unitVolumeCm3 = Math.round(length.value * width.value * height.value * 100) / 100;
    unitVolumeCbm = Number((unitVolumeCm3 / 1000000).toFixed(4));
    if (unitVolumeCbm > MAX_VOLUME_CBM) {
      errors.lengthCm = 'Parcel volume exceeds maximum allowed storage capacity.';
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: Object.keys(errors).length === 0
      ? {
          weightKg: Number(weight.value.toFixed(2)),
          lengthCm: Number(length.value.toFixed(2)),
          widthCm: Number(width.value.toFixed(2)),
          heightCm: Number(height.value.toFixed(2)),
        }
      : null,
    unitVolumeCm3,
    unitVolumeCbm,
  };
}

export function previewUpdatedShipmentMetrics(shipment = {}, trackingId, form = {}) {
  const validation = validateParcelDimensionForm(form);
  if (!validation.isValid) {
    return {
      isValid: false,
      errors: validation.errors,
      unitVolumeCm3: null,
      unitVolumeCbm: null,
      totalActualWeight: null,
      totalVolumetricWeight: null,
      billableWeight: null,
      recalculatedShippingFee: null,
      recalculatedTotalAmount: null,
      isBelowAmountPaid: false,
      amountPaid: Number(shipment?.amountPaid || 0),
    };
  }

  const units = Array.isArray(shipment?.units) ? shipment.units : [];
  const mergedParcels = units.map((unit) => {
    if (unit.trackingId === trackingId) {
      return {
        weightKg: String(validation.values.weightKg),
        lengthCm: String(validation.values.lengthCm),
        widthCm: String(validation.values.widthCm),
        heightCm: String(validation.values.heightCm),
      };
    }
    return {
      weightKg: String(unit.weightKg ?? 0),
      lengthCm: String(unit.lengthCm ?? 0),
      widthCm: String(unit.widthCm ?? 0),
      heightCm: String(unit.heightCm ?? 0),
    };
  });

  const divisor = Number(shipment?.appliedVolumetricDivisor) > 0
    ? Number(shipment.appliedVolumetricDivisor)
    : 5000;
  const rate = Number(shipment?.appliedRatePerKilo) > 0
    ? Number(shipment.appliedRatePerKilo)
    : null;
  const otherChargesStr = toEditableNumberString(shipment?.otherCharges ?? 0) || '0';

  const totals = calculateParcelTotals(mergedParcels);
  const billableCents = totals ? calculatePerParcelBillableCents(mergedParcels, String(divisor)) : null;
  const fixed = totals
    ? calculateFixedMetrics(
        totals.actualUnits,
        totals.volumeUnits,
        String(divisor),
        rate !== null ? String(rate) : '1',
        mergedParcels.length,
        true,
        otherChargesStr,
        billableCents
      )
    : null;

  const recalculatedShippingFee = fixed && rate !== null ? fixed.shippingFee : null;
  const recalculatedTotalCents = recalculatedShippingFee !== null
    ? calculateTotalCents(recalculatedShippingFee.toFixed(2), otherChargesStr)
    : null;
  const recalculatedTotalAmount = recalculatedTotalCents !== null ? recalculatedTotalCents / 100 : null;
  const amountPaid = Number(shipment?.amountPaid || 0);
  const amountPaidCents = Math.round(amountPaid * 100);
  const isBelowAmountPaid = recalculatedTotalCents !== null
    && amountPaidCents > 0
    && recalculatedTotalCents < amountPaidCents;

  return {
    isValid: true,
    errors: {},
    unitVolumeCm3: validation.unitVolumeCm3,
    unitVolumeCbm: validation.unitVolumeCbm,
    totalActualWeight: fixed?.actualWeight ?? null,
    totalVolumetricWeight: fixed?.volumetricWeight ?? null,
    billableWeight: fixed?.billableWeight ?? null,
    recalculatedShippingFee,
    recalculatedTotalAmount,
    isBelowAmountPaid,
    amountPaid,
  };
}

export function buildParcelDimensionUpdatePayload(form = {}, recalculateShippingFee = false, expectedRevision = null) {
  const validation = validateParcelDimensionForm(form);
  return {
    weightKg: validation.values?.weightKg ?? 0,
    lengthCm: validation.values?.lengthCm ?? 0,
    widthCm: validation.values?.widthCm ?? 0,
    heightCm: validation.values?.heightCm ?? 0,
    recalculateShippingFee: Boolean(recalculateShippingFee),
    ...(expectedRevision !== null && expectedRevision !== undefined ? { expectedRevision } : {}),
  };
}
