import { calculateTotalCents, MINIMUM_SHIPPING_FEE_CENTS, parsePositiveDecimal } from './fixedPointPricing.mjs';

export const MAX_ROUTE_LENGTH = 150;
export const MAX_DESCRIPTION_LENGTH = 120;
const MAX_AMOUNT_CENTS = 999999999999; // 9,999,999,999.99

function toEditableDecimalString(value) {
  if (value === null || value === undefined || value === '') return '0';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '0';
  return Number.isInteger(numeric) ? String(numeric) : numeric.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

export function buildInitialEditForm(shipment = {}) {
  const recipientName = shipment?.recipientDetails?.fullName || shipment?.recipient || '';
  const recipientContact = shipment?.recipientDetails?.contactNumber || '';
  const recipientAddress = shipment?.recipientDetails?.address || '';
  return {
    clientId: String(shipment?.clientId || ''),
    recipientName: String(recipientName),
    recipientContact: String(recipientContact),
    recipientAddress: String(recipientAddress),
    route: String(shipment?.route || ''),
    description: String(shipment?.description || ''),
    shippingFee: toEditableDecimalString(shipment?.shippingFee),
    otherCharges: toEditableDecimalString(shipment?.otherCharges),
  };
}

export function validateShipmentEditForm(form = {}, context = {}) {
  const errors = {};
  const clientId = String(form.clientId ?? '').trim();
  const route = String(form.route ?? '').trim();
  const description = String(form.description ?? '').trim();
  const shippingFeeStr = String(form.shippingFee ?? '').trim();
  const otherChargesStr = String(form.otherCharges ?? '').trim();

  if (!clientId) {
    errors.clientId = 'Client is required.';
  }

  if (route.length > MAX_ROUTE_LENGTH) {
    errors.route = `Route cannot exceed ${MAX_ROUTE_LENGTH} characters.`;
  }

  if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Notes cannot exceed ${MAX_DESCRIPTION_LENGTH} characters.`;
  }

  const shippingFeeCents = shippingFeeStr === '' ? null : calculateTotalCents(shippingFeeStr, '0');
  if (shippingFeeCents === null) {
    errors.shippingFee = 'Enter a valid non-negative amount with up to 2 decimal places.';
  } else if (shippingFeeCents > MAX_AMOUNT_CENTS) {
    errors.shippingFee = 'Shipping fee exceeds the maximum allowed amount.';
  }

  const otherChargesCents = otherChargesStr === '' ? null : calculateTotalCents('0', otherChargesStr);
  if (otherChargesCents === null) {
    errors.otherCharges = 'Enter a valid non-negative amount with up to 2 decimal places.';
  } else if (otherChargesCents > MAX_AMOUNT_CENTS) {
    errors.otherCharges = 'Other charges exceed the maximum allowed amount.';
  }

  const totalCents = (shippingFeeCents !== null && otherChargesCents !== null)
    ? shippingFeeCents + otherChargesCents
    : null;

  if (totalCents !== null && totalCents > MAX_AMOUNT_CENTS) {
    errors.shippingFee = errors.shippingFee || 'Total amount exceeds the maximum allowed amount.';
  }

  const isSoaLocked = Boolean(context.soaLocked);
  if (isSoaLocked) {
    const originalClientId = String(context.originalClientId ?? '').trim();
    const originalShippingCents = calculateTotalCents(toEditableDecimalString(context.originalShippingFee), '0');
    const originalOtherCents = calculateTotalCents('0', toEditableDecimalString(context.originalOtherCharges));
    if (originalClientId && clientId !== originalClientId) {
      errors.clientId = 'Client cannot be changed because this shipment is locked in an SOA.';
    }
    if (shippingFeeCents !== null && originalShippingCents !== null && shippingFeeCents !== originalShippingCents) {
      errors.shippingFee = 'Shipping fee cannot be changed because this shipment is locked in an SOA.';
    }
    if (otherChargesCents !== null && originalOtherCents !== null && otherChargesCents !== originalOtherCents) {
      errors.otherCharges = 'Other charges cannot be changed because this shipment is locked in an SOA.';
    }
  }

  const amountPaidCents = Math.round(Number(context.amountPaid || 0) * 100);
  if (totalCents !== null && amountPaidCents > 0 && totalCents < amountPaidCents) {
    const formattedPaid = (amountPaidCents / 100).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    errors.totalAmount = `Total due cannot be less than recorded payments (₱${formattedPaid}).`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    totalCents,
    totalAmount: totalCents !== null ? totalCents / 100 : null,
  };
}

export function calculateShippingFeeForRate(billableWeight, ratePerKilo) {
  const weightUnits = parsePositiveDecimal(billableWeight);
  const rateUnits = parsePositiveDecimal(ratePerKilo);
  if (weightUnits === null || rateUnits === null) {
    return null;
  }
  const denominator = 1000000n; // 10^4 * 10^4 / 100 (cents)
  const numerator = weightUnits * rateUnits;
  const rawFeeCents = (numerator * 2n + denominator) / (denominator * 2n);
  const feeCents = Number(rawFeeCents < MINIMUM_SHIPPING_FEE_CENTS ? MINIMUM_SHIPPING_FEE_CENTS : rawFeeCents);
  if (!Number.isFinite(feeCents) || feeCents < 0 || feeCents > MAX_AMOUNT_CENTS) {
    return null;
  }
  const feeAmount = Number((feeCents / 100).toFixed(2));
  return {
    feeCents,
    feeAmount,
    editableValue: toEditableDecimalString(feeAmount),
  };
}

export function buildShipmentUpdatePayload(form = {}) {
  const shippingFeeCents = calculateTotalCents(String(form.shippingFee ?? '').trim(), '0');
  const otherChargesCents = calculateTotalCents('0', String(form.otherCharges ?? '').trim());
  const route = String(form.route ?? '').trim();
  const description = String(form.description ?? '').trim();
  return {
    clientId: String(form.clientId ?? '').trim(),
    route: route || null,
    description: description || null,
    shippingFee: shippingFeeCents !== null ? Number((shippingFeeCents / 100).toFixed(2)) : 0,
    otherCharges: otherChargesCents !== null ? Number((otherChargesCents / 100).toFixed(2)) : 0,
  };
}
