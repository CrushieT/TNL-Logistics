import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import ClientSelectDropdown from './ClientSelectDropdown';
import { listClients } from '../../clients/services/clientApi';
import { getShipmentCalculationSettings } from '../services/shipmentApi';
import {
  MAX_ROUTE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  buildInitialEditForm,
  validateShipmentEditForm,
  calculateShippingFeeForRate,
  buildShipmentUpdatePayload,
} from '../shipmentEditValidation.mjs';
import { colors, fonts, spacing, radius, type } from '../../../theme';

function formatPeso(value) {
  return `₱${Number(value || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export default function EditShipmentModal({ visible, shipment, onClose, onSave }) {
  const [form, setForm] = useState(() => buildInitialEditForm(shipment));
  const [clients, setClients] = useState([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [clientRateState, setClientRateState] = useState({ status: 'idle', ratePerKilo: null });

  useEffect(() => {
    if (!visible || !shipment) return;
    setForm(buildInitialEditForm(shipment));
    setFieldErrors({});
    setServerError(null);
    setClientRateState({ status: 'idle', ratePerKilo: null });
  }, [visible, shipment]);

  useEffect(() => {
    if (!visible || !shipment || shipment.soaLocked) {
      setClientRateState({ status: 'idle', ratePerKilo: null });
      return;
    }
    const targetClientId = String(form.clientId || '').trim();
    const originalClientId = String(shipment.clientId || '').trim();
    if (!targetClientId || targetClientId === originalClientId) {
      setClientRateState({ status: 'idle', ratePerKilo: null });
      return;
    }
    let active = true;
    setClientRateState({ status: 'loading', ratePerKilo: null });
    getShipmentCalculationSettings(targetClientId)
      .then((settings) => {
        if (!active) return;
        const rate = settings?.ratePerKilo != null ? Number(settings.ratePerKilo) : null;
        setClientRateState({
          status: rate && Number.isFinite(rate) && rate > 0 ? 'ready' : 'unavailable',
          ratePerKilo: rate && Number.isFinite(rate) && rate > 0 ? rate : null,
        });
      })
      .catch(() => {
        if (!active) return;
        setClientRateState({ status: 'unavailable', ratePerKilo: null });
      });
    return () => {
      active = false;
    };
  }, [visible, shipment, form.clientId]);

  useEffect(() => {
    if (!visible || !shipment || shipment.soaLocked) return;
    let active = true;
    setLoadingClients(true);
    listClients({ all: true })
      .then((list) => {
        if (!active) return;
        setClients(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!active) return;
        setClients([]);
      })
      .finally(() => {
        if (active) setLoadingClients(false);
      });
    return () => {
      active = false;
    };
  }, [visible, shipment]);

  // Ensure the shipment's existing client remains selectable even if it was deactivated later
  const dropdownClients = useMemo(() => {
    if (!shipment?.clientId) return clients;
    const existsActive = clients.some(
      (c) => String(c.id || c.clientId) === String(shipment.clientId) && c.active !== false
    );
    if (existsActive) return clients;
    const fallbackClient = {
      id: shipment.clientId,
      clientId: shipment.clientId,
      code: shipment.clientId,
      name: shipment.client || shipment.clientId,
      active: true,
    };
    return [fallbackClient, ...clients.filter((c) => String(c.id || c.clientId) !== String(shipment.clientId))];
  }, [clients, shipment]);

  const validation = useMemo(() => {
    if (!shipment) {
      return { isValid: false, errors: {}, totalAmount: 0 };
    }
    return validateShipmentEditForm(form, {
      soaLocked: Boolean(shipment.soaLocked),
      originalClientId: shipment.clientId,
      originalShippingFee: shipment.shippingFee,
      originalOtherCharges: shipment.otherCharges,
      amountPaid: shipment.amountPaid,
    });
  }, [form, shipment]);

  if (!visible || !shipment) return null;

  const isSoaLocked = Boolean(shipment.soaLocked);
  const amountPaid = Number(shipment.amountPaid || 0);
  const billableWeight = Number(shipment.billableWeightKg ?? shipment.billableWeight ?? 0);
  const isClientChanged = String(form.clientId || '').trim() !== String(shipment.clientId || '').trim();
  const suggestedClientFee = !isSoaLocked && isClientChanged && clientRateState.status === 'ready'
    ? calculateShippingFeeForRate(billableWeight, clientRateState.ratePerKilo)
    : null;
  const previewTotal = validation.totalAmount !== null ? validation.totalAmount : Number(shipment.totalAmount || 0);
  const previewBalance = Math.max(0, previewTotal - amountPaid);

  const updateField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setFieldErrors((prev) => ({ ...prev, [key]: null, totalAmount: null }));
    setServerError(null);
  };

  const handleSelectClient = (selected) => {
    if (!selected) return;
    const newClientId = String(selected.id || selected.clientId || '');
    const isSameAsOriginal = newClientId === String(shipment.clientId || '');
    setForm((prev) => ({
      ...prev,
      clientId: newClientId,
      recipientName: isSameAsOriginal
        ? (shipment.recipientDetails?.fullName || shipment.recipient || '')
        : (selected.name || selected.clientName || ''),
      recipientContact: isSameAsOriginal
        ? (shipment.recipientDetails?.contactNumber || '')
        : (selected.contactNumber || selected.contact || ''),
      recipientAddress: isSameAsOriginal
        ? (shipment.recipientDetails?.address || '')
        : (selected.address || ''),
    }));
    setFieldErrors((prev) => ({ ...prev, clientId: null }));
    setServerError(null);
  };

  const handleSubmit = async () => {
    if (!validation.isValid) {
      setFieldErrors(validation.errors);
      return;
    }

    try {
      setSaving(true);
      setServerError(null);
      const payload = buildShipmentUpdatePayload(form);
      await onSave(payload);
      onClose();
    } catch (err) {
      const apiData = err?.response?.data;
      if (apiData?.fieldErrors && typeof apiData.fieldErrors === 'object') {
        setFieldErrors(apiData.fieldErrors);
      }
      setServerError(apiData?.message || err?.message || 'Unable to update shipment.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <Text style={styles.title}>EDIT SHIPMENT ({shipment.shipmentId})</Text>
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
            {isSoaLocked ? (
              <View style={styles.lockNotice}>
                <Text style={styles.lockNoticeTitle}>
                  LOCKED IN {shipment.statementId || 'STATEMENT OF ACCOUNT'}
                </Text>
                <Text style={styles.lockNoticeText}>
                  Client and pricing fields cannot be changed once billed on an SOA. Route and notes can still be updated.
                </Text>
              </View>
            ) : null}

            {/* Client Selection */}
            <View style={styles.section}>
              {isSoaLocked ? (
                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>CLIENT (SOA LOCKED)</Text>
                  <View style={styles.readonlyField}>
                    <Text style={styles.readonlyText}>
                      {shipment.clientId} · {shipment.client}
                    </Text>
                  </View>
                </View>
              ) : (
                <View style={styles.dropdownZ}>
                  <ClientSelectDropdown
                    label="Client"
                    required
                    clients={dropdownClients}
                    value={form.clientId}
                    onSelectClient={handleSelectClient}
                    onValueChange={(val) => updateField('clientId', val)}
                    placeholder={loadingClients ? 'Loading clients...' : 'Search or select client...'}
                    error={fieldErrors.clientId}
                  />
                </View>
              )}
            </View>

            {/* Derived Recipient Details (read-only; syncs automatically when client changes) */}
            <View style={styles.row}>
              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>RECIPIENT NAME (FROM CLIENT)</Text>
                <View style={styles.readonlyField}>
                  <Text style={styles.readonlyText}>{form.recipientName || '—'}</Text>
                </View>
              </View>

              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>CONTACT NUMBER (FROM CLIENT)</Text>
                <View style={styles.readonlyField}>
                  <Text style={[styles.readonlyText, styles.monoInput]}>{form.recipientContact || '—'}</Text>
                </View>
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>DELIVERY ADDRESS (FROM CLIENT)</Text>
              <View style={styles.readonlyField}>
                <Text style={styles.readonlyText}>{form.recipientAddress || '—'}</Text>
              </View>
              <Text style={styles.derivedHelper}>
                Recipient details stay as recorded unless you select a different client.
              </Text>
            </View>

            <View style={styles.row}>
              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>ROUTE</Text>
                <TextInput
                  style={[styles.input, fieldErrors.route && styles.inputError]}
                  value={form.route}
                  onChangeText={(val) => updateField('route', val)}
                  maxLength={MAX_ROUTE_LENGTH}
                  placeholder="Manila to Daet, Camarines Norte"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.route ? <Text style={styles.fieldError}>{fieldErrors.route}</Text> : null}
              </View>

              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>CONTENTS / NOTES</Text>
                <TextInput
                  style={[styles.input, fieldErrors.description && styles.inputError]}
                  value={form.description}
                  onChangeText={(val) => updateField('description', val)}
                  maxLength={MAX_DESCRIPTION_LENGTH}
                  placeholder="General Goods"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.description ? <Text style={styles.fieldError}>{fieldErrors.description}</Text> : null}
              </View>
            </View>

            {/* Pricing Section */}
            <View style={styles.divider} />
            <Text style={styles.sectionTitle}>PRICING</Text>

            {!isSoaLocked && isClientChanged ? (
              <View style={styles.clientRateBox}>
                {clientRateState.status === 'loading' ? (
                  <Text style={styles.clientRateMeta}>Checking selected client rate per kilo...</Text>
                ) : clientRateState.status === 'ready' && suggestedClientFee ? (
                  <View style={styles.clientRateRow}>
                    <View style={styles.clientRateCopy}>
                      <Text style={styles.clientRateTitle}>
                        NEW CLIENT RATE: {formatPeso(clientRateState.ratePerKilo)}/KG
                      </Text>
                      <Text style={styles.clientRateMeta}>
                        Calculated fee for {billableWeight.toFixed(2)} kg: {formatPeso(suggestedClientFee.feeAmount)}. Saving will also update the rate used for future parcel recalculations.
                      </Text>
                    </View>
                    <Pressable
                      style={styles.applyRateBtn}
                      onPress={() => updateField('shippingFee', suggestedClientFee.editableValue)}
                    >
                      <Text style={styles.applyRateBtnText}>
                        Apply {formatPeso(suggestedClientFee.feeAmount)}
                      </Text>
                    </Pressable>
                  </View>
                ) : clientRateState.status === 'unavailable' ? (
                  <Text style={styles.clientRateMeta}>
                    Rate per kilo unavailable for this client — enter shipping fee manually if needed.
                  </Text>
                ) : null}
              </View>
            ) : null}

            <View style={styles.row}>
              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>
                  SHIPPING FEE (₱) *{isSoaLocked ? ' (LOCKED)' : ''}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isSoaLocked && styles.inputDisabled,
                    fieldErrors.shippingFee && styles.inputError,
                  ]}
                  value={form.shippingFee}
                  onChangeText={(val) => updateField('shippingFee', val)}
                  editable={!isSoaLocked}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.shippingFee ? <Text style={styles.fieldError}>{fieldErrors.shippingFee}</Text> : null}
              </View>

              <View style={[styles.fieldGroup, styles.halfCol]}>
                <Text style={styles.fieldLabel}>
                  OTHER CHARGES (₱) *{isSoaLocked ? ' (LOCKED)' : ''}
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    isSoaLocked && styles.inputDisabled,
                    fieldErrors.otherCharges && styles.inputError,
                  ]}
                  value={form.otherCharges}
                  onChangeText={(val) => updateField('otherCharges', val)}
                  editable={!isSoaLocked}
                  keyboardType="decimal-pad"
                  placeholder="0.00"
                  placeholderTextColor={colors.inkFaint}
                />
                {fieldErrors.otherCharges ? <Text style={styles.fieldError}>{fieldErrors.otherCharges}</Text> : null}
              </View>
            </View>

            <View style={styles.summaryBox}>
              <View style={styles.summaryLine}>
                <Text style={styles.summaryLabel}>TOTAL DUE</Text>
                <Text style={styles.summaryValueStrong}>{formatPeso(previewTotal)}</Text>
              </View>
              {amountPaid > 0 ? (
                <>
                  <View style={styles.summaryDivider} />
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLabel}>RECORDED PAYMENTS (MIN FLOOR)</Text>
                    <Text style={styles.summaryValue}>{formatPeso(amountPaid)}</Text>
                  </View>
                  <View style={styles.summaryLine}>
                    <Text style={styles.summaryLabel}>REMAINING BALANCE</Text>
                    <Text style={[styles.summaryValueStrong, previewBalance > 0 && styles.balanceAccent]}>
                      {formatPeso(previewBalance)}
                    </Text>
                  </View>
                </>
              ) : null}
            </View>

            {fieldErrors.totalAmount ? (
              <Text style={[styles.fieldError, { marginTop: spacing.xs }]}>{fieldErrors.totalAmount}</Text>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={onClose} disabled={saving}>
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.saveBtn, saving && styles.btnDisabled]}
              onPress={handleSubmit}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.saveBtnText}>Save Changes</Text>
              )}
            </Pressable>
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
    maxWidth: 560,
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
    fontSize: 14,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: 0.5,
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
  lockNotice: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: '#E8D5A3',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 4,
  },
  lockNoticeTitle: {
    ...type.label,
    fontSize: 10,
    color: colors.warning,
    letterSpacing: 0.8,
  },
  lockNoticeText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkSoft,
    lineHeight: 17,
  },
  section: {
    zIndex: 20,
  },
  dropdownZ: {
    zIndex: 30,
  },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  halfCol: {
    flex: 1,
    minWidth: 210,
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
  readonlyField: {
    borderWidth: 1,
    borderColor: '#C4C0B3',
    borderRadius: radius.sm,
    backgroundColor: '#EFECE4',
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
  },
  readonlyText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '600',
  },
  derivedHelper: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    color: colors.inkSoft,
    marginTop: 2,
  },
  fieldError: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    color: colors.danger,
  },
  divider: {
    height: 1,
    backgroundColor: '#CFCBC0',
    marginVertical: spacing.xs,
  },
  sectionTitle: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkSoft,
    letterSpacing: 0.8,
  },
  clientRateBox: {
    backgroundColor: '#F2F0E8',
    borderWidth: 1,
    borderColor: '#C8C5B9',
    borderRadius: radius.sm,
    padding: spacing.md,
  },
  clientRateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  clientRateCopy: {
    flex: 1,
    minWidth: 200,
    gap: 2,
  },
  clientRateTitle: {
    ...type.label,
    fontFamily: fonts.mono,
    fontSize: 10.5,
    color: colors.ink,
    letterSpacing: 0.6,
  },
  clientRateMeta: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    color: colors.inkSoft,
    lineHeight: 16,
  },
  applyRateBtn: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#3A3A36',
    borderRadius: radius.sm,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  applyRateBtnText: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.ink,
  },
  summaryBox: {
    backgroundColor: '#F2F0E8',
    borderWidth: 1,
    borderColor: '#C8C5B9',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 6,
  },
  summaryDivider: {
    height: 1,
    backgroundColor: '#CFCBC0',
    marginVertical: 2,
  },
  summaryLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  summaryLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkSoft,
    letterSpacing: 0.7,
  },
  summaryValue: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.ink,
  },
  summaryValueStrong: {
    fontFamily: fonts.mono,
    fontSize: 13.5,
    fontWeight: '800',
    color: colors.ink,
  },
  balanceAccent: {
    color: colors.accent,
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
    minWidth: 128,
  },
  saveBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.5,
  },
});
