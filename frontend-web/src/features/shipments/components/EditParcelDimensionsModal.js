import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import {
  buildInitialParcelDimensionForm,
  validateParcelDimensionForm,
  previewUpdatedShipmentMetrics,
  buildParcelDimensionUpdatePayload,
} from '../parcelDimensionValidation.mjs';
import { colors, fonts, spacing, radius, type } from '../../../theme';

function formatPeso(value) {
  return `₱${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function sanitizeDecimalInput(value) {
  const cleaned = String(value ?? '').replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length > 2) {
    return `${parts[0]}.${parts.slice(1).join('')}`;
  }
  return cleaned;
}

export default function EditParcelDimensionsModal({ visible, shipment, unit, onClose, onSave }) {
  const [form, setForm] = useState(() => buildInitialParcelDimensionForm(unit));
  const [recalculateShippingFee, setRecalculateShippingFee] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible || !unit) return;
    setForm(buildInitialParcelDimensionForm(unit));
    setRecalculateShippingFee(false);
    setFieldErrors({});
    setServerError(null);
  }, [visible, unit]);

  const preview = useMemo(() => {
    if (!shipment || !unit) {
      return { isValid: false, errors: {} };
    }
    return previewUpdatedShipmentMetrics(shipment, unit.trackingId, form);
  }, [shipment, unit, form]);

  if (!visible || !shipment || !unit) return null;

  const isLocked = unit.canEditDimensions === false;
  const hasRate = Number(shipment.appliedRatePerKilo) > 0;
  const currentBillable = Number(shipment.billableWeightKg ?? shipment.billableWeight ?? 0);
  const currentShippingFee = Number(shipment.shippingFee || 0);
  const amountPaid = Number(shipment.amountPaid || 0);
  const isRecalcBlocked = recalculateShippingFee && preview.isBelowAmountPaid;

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: sanitizeDecimalInput(value) }));
    setFieldErrors((prev) => ({ ...prev, [key]: null }));
    setServerError(null);
  };

  const handleSubmit = async () => {
    if (isLocked || saving) return;
    const validation = validateParcelDimensionForm(form);
    if (!validation.isValid) {
      setFieldErrors(validation.errors);
      return;
    }
    if (isRecalcBlocked) {
      setServerError(
        `Recalculated total (${formatPeso(preview.recalculatedTotalAmount)}) cannot be less than recorded payments (${formatPeso(amountPaid)}). Turn off fee recalculation or adjust dimensions.`
      );
      return;
    }

    try {
      setSaving(true);
      setServerError(null);
      const payload = buildParcelDimensionUpdatePayload(
        form,
        recalculateShippingFee && hasRate,
        unit.revision
      );
      await onSave(unit.trackingId, payload, unit.packageIndex);
      onClose();
    } catch (err) {
      const apiData = err?.response?.data;
      if (apiData?.fieldErrors && typeof apiData.fieldErrors === 'object') {
        setFieldErrors(apiData.fieldErrors);
      }
      setServerError(apiData?.message || err?.message || 'Unable to update parcel dimensions.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>
                EDIT DIMENSIONS (PKG {unit.packageIndex} OF {unit.packageCount})
              </Text>
              <Text style={styles.subtitle}>{unit.trackingId}</Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn} disabled={saving}>
              <Text style={styles.closeBtnText}>✕</Text>
            </Pressable>
          </View>

          {serverError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{serverError}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.scrollBody} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {isLocked ? (
              <View style={styles.lockedBox}>
                <Text style={styles.lockedTitle}>DIMENSION EDIT LOCKED</Text>
                <Text style={styles.lockedText}>
                  {unit.editDimensionsBlockedReason || 'This parcel unit cannot be edited because it is already billed or assigned to a waybill.'}
                </Text>
              </View>
            ) : null}

            <View style={styles.row}>
              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>WEIGHT (KG) *</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isLocked && styles.inputDisabled,
                    fieldErrors.weightKg && styles.inputError,
                  ]}
                  value={form.weightKg}
                  onChangeText={(val) => updateField('weightKg', val)}
                  editable={!isLocked}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.weightKg ? <Text style={styles.fieldError}>{fieldErrors.weightKg}</Text> : null}
              </View>

              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>LENGTH (CM) *</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isLocked && styles.inputDisabled,
                    fieldErrors.lengthCm && styles.inputError,
                  ]}
                  value={form.lengthCm}
                  onChangeText={(val) => updateField('lengthCm', val)}
                  editable={!isLocked}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.lengthCm ? <Text style={styles.fieldError}>{fieldErrors.lengthCm}</Text> : null}
              </View>
            </View>

            <View style={styles.row}>
              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>WIDTH (CM) *</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isLocked && styles.inputDisabled,
                    fieldErrors.widthCm && styles.inputError,
                  ]}
                  value={form.widthCm}
                  onChangeText={(val) => updateField('widthCm', val)}
                  editable={!isLocked}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.widthCm ? <Text style={styles.fieldError}>{fieldErrors.widthCm}</Text> : null}
              </View>

              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>HEIGHT (CM) *</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isLocked && styles.inputDisabled,
                    fieldErrors.heightCm && styles.inputError,
                  ]}
                  value={form.heightCm}
                  onChangeText={(val) => updateField('heightCm', val)}
                  editable={!isLocked}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.heightCm ? <Text style={styles.fieldError}>{fieldErrors.heightCm}</Text> : null}
              </View>
            </View>

            {/* Live Weight & Volume Rollup Preview */}
            <View style={styles.previewCard}>
              <View style={styles.previewLine}>
                <Text style={styles.previewLabel}>UNIT VOLUME</Text>
                <Text style={styles.previewValue}>
                  {preview.unitVolumeCm3 !== null
                    ? `${Number(preview.unitVolumeCm3).toLocaleString()} cm³ (${preview.unitVolumeCbm.toFixed(4)} m³)`
                    : '—'}
                </Text>
              </View>
              <View style={styles.previewLine}>
                <Text style={styles.previewLabel}>SHIPMENT BILLABLE WEIGHT</Text>
                <Text style={styles.previewValueStrong}>
                  {preview.billableWeight !== null
                    ? `${currentBillable.toFixed(2)} kg -> ${preview.billableWeight.toFixed(2)} kg`
                    : `${currentBillable.toFixed(2)} kg`}
                </Text>
              </View>

              {!isLocked && hasRate ? (
                <>
                  <View style={styles.previewDivider} />
                  <View style={styles.toggleRow}>
                    <View style={styles.toggleCopy}>
                      <Text style={styles.toggleTitle}>Recalculate shipping fee</Text>
                      <Text style={styles.toggleHelper}>
                        Uses snapshotted rate ({formatPeso(shipment.appliedRatePerKilo)}/kg). Leave off to preserve manual fees.
                      </Text>
                    </View>
                    <Switch
                      accessibilityLabel="Recalculate shipping fee"
                      value={recalculateShippingFee}
                      onValueChange={(val) => {
                        setRecalculateShippingFee(val);
                        setServerError(null);
                      }}
                      disabled={saving}
                      trackColor={{ false: '#CFCBC0', true: colors.ink }}
                    />
                  </View>

                  {recalculateShippingFee && preview.recalculatedShippingFee !== null ? (
                    <View style={styles.feePreviewBlock}>
                      <View style={styles.previewLine}>
                        <Text style={styles.previewLabel}>SHIPPING FEE</Text>
                        <Text style={styles.previewValue}>
                          {formatPeso(currentShippingFee)} -&gt; {formatPeso(preview.recalculatedShippingFee)}
                        </Text>
                      </View>
                      <View style={styles.previewLine}>
                        <Text style={styles.previewLabel}>NEW TOTAL DUE</Text>
                        <Text style={[styles.previewValueStrong, preview.isBelowAmountPaid && styles.dangerText]}>
                          {formatPeso(preview.recalculatedTotalAmount)}
                        </Text>
                      </View>
                      {preview.isBelowAmountPaid ? (
                        <Text style={styles.fieldError}>
                          Below recorded payments ({formatPeso(amountPaid)}). Turn off recalculation or adjust dimensions.
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </>
              ) : null}
            </View>
          </ScrollView>

          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={onClose} disabled={saving}>
              <Text style={styles.cancelBtnText}>{isLocked ? 'Close' : 'Cancel'}</Text>
            </Pressable>
            {!isLocked ? (
              <Pressable
                style={[styles.saveBtn, (saving || isRecalcBlocked) && styles.btnDisabled]}
                onPress={handleSubmit}
                disabled={saving || isRecalcBlocked}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.saveBtnText}>Save Dimensions</Text>
                )}
              </Pressable>
            ) : null}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(17, 17, 17, 0.50)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.xl,
  },
  dialog: {
    width: '100%',
    maxWidth: 500,
    maxHeight: '90%',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: '#3A3A36',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    backgroundColor: '#F6F5F0',
    borderBottomWidth: 1,
    borderBottomColor: '#CFCBC0',
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: 0.5,
  },
  subtitle: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: '700',
    color: colors.inkFaint,
    marginTop: 2,
  },
  closeBtn: {
    padding: 4,
  },
  closeBtnText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.inkSoft,
    fontWeight: '700',
  },
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderBottomWidth: 1,
    borderBottomColor: '#F5C6CB',
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  errorText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.danger,
    fontWeight: '600',
  },
  scrollBody: {
    flexShrink: 1,
  },
  body: {
    padding: spacing.xl,
    gap: spacing.md,
  },
  lockedBox: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: '#E8D5A3',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 4,
  },
  lockedTitle: {
    ...type.label,
    fontSize: 10,
    color: colors.warning,
    letterSpacing: 0.8,
  },
  lockedText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.ink,
    lineHeight: 18,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  halfCol: {
    flex: 1,
    minWidth: 180,
  },
  fieldGroup: {
    gap: 4,
  },
  fieldLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkSoft,
    letterSpacing: 0.7,
  },
  input: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#B5B1A4',
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  monoInput: {
    fontFamily: fonts.mono,
    fontWeight: '700',
  },
  inputDisabled: {
    backgroundColor: '#EFECE4',
    borderColor: '#C4C0B3',
    color: colors.inkSoft,
  },
  inputError: {
    borderColor: colors.danger,
  },
  fieldError: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    color: colors.danger,
  },
  previewCard: {
    backgroundColor: '#F2F0E8',
    borderWidth: 1,
    borderColor: '#C8C5B9',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 6,
  },
  previewDivider: {
    height: 1,
    backgroundColor: '#CFCBC0',
    marginVertical: 4,
  },
  previewLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  previewLabel: {
    ...type.label,
    fontSize: 10,
    color: colors.inkSoft,
    letterSpacing: 0.7,
  },
  previewValue: {
    fontFamily: fonts.mono,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'right',
  },
  previewValueStrong: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    fontWeight: '800',
    color: colors.ink,
    textAlign: 'right',
  },
  dangerText: {
    color: colors.danger,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  toggleCopy: {
    flex: 1,
    gap: 2,
  },
  toggleTitle: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.ink,
  },
  toggleHelper: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkSoft,
    lineHeight: 15,
  },
  feePreviewBlock: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: '#DCD9CE',
    gap: 4,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: '#CFCBC0',
    backgroundColor: '#F6F5F0',
  },
  cancelBtn: {
    borderWidth: 1,
    borderColor: '#9C9A90',
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.ink,
  },
  saveBtn: {
    backgroundColor: colors.black,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 20,
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 140,
  },
  saveBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.45,
  },
});
