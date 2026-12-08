import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  Modal,
  Pressable,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { colors, fonts, spacing, radius, type } from '../../../theme';

export default function DeleteShipmentModal({ visible, shipment, onClose, onConfirm }) {
  const [typedId, setTypedId] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    setTypedId('');
    setError(null);
  }, [visible, shipment]);

  if (!visible || !shipment) return null;

  const isBlocked = shipment.canDelete === false;
  const targetId = String(shipment.shipmentId || '').trim().toUpperCase();
  const isMatch = !isBlocked && typedId.trim().toUpperCase() === targetId;

  const handleConfirm = async () => {
    if (!isMatch || deleting) return;
    try {
      setDeleting(true);
      setError(null);
      await onConfirm(shipment.shipmentId);
      onClose();
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Unable to delete shipment.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.dialog}>
          <View style={styles.header}>
            <Text style={styles.title}>DELETE SHIPMENT ({shipment.shipmentId})</Text>
            <Pressable onPress={onClose} style={styles.closeBtn} disabled={deleting}>
              <Text style={styles.closeBtnText}>✕</Text>
            </Pressable>
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.body}>

            <View style={styles.metaCard}>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>SHIPMENT ID</Text>
                <Text style={styles.metaValueMono}>{shipment.shipmentId}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>CLIENT</Text>
                <Text style={styles.metaValue}>{shipment.client}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>RECIPIENT</Text>
                <Text style={styles.metaValue}>{shipment.recipientDetails?.fullName || shipment.recipient}</Text>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaLabel}>PARCELS / TOTAL</Text>
                <Text style={styles.metaValueMono}>
                  {shipment.quantity || shipment.units?.length || 0} pcs · ₱{Number(shipment.totalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </Text>
              </View>
            </View>

            {isBlocked ? (
              <View style={styles.blockedBox}>
                <Text style={styles.blockedTitle}>DELETION BLOCKED</Text>
                <Text style={styles.blockedText}>
                  {shipment.deleteBlockedReason || 'This shipment can no longer be deleted because operational or billing activity has already been recorded.'}
                </Text>
              </View>
            ) : (
              <>
                <View style={styles.warningBox}>
                  <Text style={styles.warningTitle}>PERMANENT REMOVAL</Text>
                  <Text style={styles.warningText}>
                    This will permanently delete shipment <Text style={styles.boldText}>{shipment.shipmentId}</Text>, all of its parcel units, and its registration/print history. This action cannot be undone.
                  </Text>
                </View>

                <View style={styles.fieldGroup}>
                  <Text style={styles.fieldLabel}>
                    TYPE SHIPMENT ID <Text style={styles.requiredTarget}>{targetId}</Text> TO CONFIRM *
                  </Text>
                  <TextInput
                    style={[styles.input, styles.monoInput]}
                    placeholder={`Type ${targetId}`}
                    placeholderTextColor={colors.inkFaint}
                    value={typedId}
                    onChangeText={setTypedId}
                    autoCapitalize="characters"
                    autoFocus
                  />
                </View>
              </>
            )}
          </View>

          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={onClose} disabled={deleting}>
              <Text style={styles.cancelBtnText}>{isBlocked ? 'Close' : 'Cancel'}</Text>
            </Pressable>
            {!isBlocked ? (
              <Pressable
                style={[styles.deleteBtn, (!isMatch || deleting) && styles.btnDisabled]}
                onPress={handleConfirm}
                disabled={!isMatch || deleting}
              >
                {deleting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.deleteBtnText}>Confirm Delete</Text>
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
    maxWidth: 480,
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
    color: colors.danger,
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
  body: {
    padding: spacing.xl,
    gap: spacing.lg,
  },
  metaCard: {
    backgroundColor: '#F2F0E8',
    borderWidth: 1,
    borderColor: '#C8C5B9',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 6,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.md,
  },
  metaLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkSoft,
    letterSpacing: 0.7,
  },
  metaValue: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'right',
    flexShrink: 1,
  },
  metaValueMono: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.ink,
  },
  blockedBox: {
    backgroundColor: colors.warningSoft,
    borderWidth: 1,
    borderColor: '#E8D5A3',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 4,
  },
  blockedTitle: {
    ...type.label,
    fontSize: 10,
    color: colors.warning,
    letterSpacing: 0.8,
  },
  blockedText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.ink,
    lineHeight: 18,
  },
  warningBox: {
    backgroundColor: '#FDF4F0',
    borderWidth: 1,
    borderColor: '#F6D0C7',
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 6,
  },
  warningTitle: {
    ...type.label,
    fontSize: 10,
    color: colors.danger,
    letterSpacing: 0.8,
    marginBottom: 2,
  },
  warningText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.ink,
    lineHeight: 18,
  },
  boldText: {
    fontWeight: '700',
    color: colors.ink,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkSoft,
    letterSpacing: 0.7,
  },
  requiredTarget: {
    fontFamily: fonts.mono,
    fontWeight: '800',
    color: colors.danger,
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
    paddingVertical: 9,
  },
  monoInput: {
    fontFamily: fonts.mono,
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 0.5,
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
  deleteBtn: {
    backgroundColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 20,
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 140,
  },
  deleteBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  btnDisabled: {
    opacity: 0.35,
  },
});
