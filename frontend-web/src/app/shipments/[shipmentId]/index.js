import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, useWindowDimensions } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import AppShell from '../../../components/layout/AppShell';
import Card from '../../../components/common/Card';
import Button from '../../../components/common/Button';
import StatusBadge from '../../../components/common/StatusBadge';
import Toast from '../../../components/common/Toast';
import {
  LabelPreview,
  PrintLabelsModal,
  SingleUnitQRModal,
  EditShipmentModal,
  DeleteShipmentModal,
  EditParcelDimensionsModal,
  getShipment,
  updateShipment,
  deleteShipment,
  updateParcelUnitDimensions,
  subscribeRealtimeEvents,
} from '../../../features/shipments';
import { colors, fonts, spacing, radius, type } from '../../../theme';
import { clearSectionRoute } from '../../../services/navigation/navigationState.mjs';

export default function ShipmentDetailScreen() {
  const router = useRouter();
  const { shipmentId } = useLocalSearchParams();
  const { width } = useWindowDimensions();
  const isStacked = width < 1080;
  const [shipment, setShipment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [printModalVisible, setPrintModalVisible] = useState(false);
  const [singleQRModalUnit, setSingleQRModalUnit] = useState(null);
  const [initialPrintTrackingId, setInitialPrintTrackingId] = useState(null);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [deleteModalVisible, setDeleteModalVisible] = useState(false);
  const [editingDimensionUnit, setEditingDimensionUnit] = useState(null);
  const [toastMessage, setToastMessage] = useState('');

  const loadShipment = useCallback(async (showSpinner = true) => {
    if (!shipmentId) return;
    try {
      if (showSpinner) setLoading(true);
      const data = await getShipment(shipmentId);
      if (data) {
        setShipment(data);
      }
    } catch (err) {
      console.warn('Shipment detail fetch failed:', err?.message);
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [shipmentId]);

  useEffect(() => {
    loadShipment(true);
  }, [loadShipment]);

  // Real-time SSE listener
  useEffect(() => {
    const handleSilentRefresh = () => {
      loadShipment(false);
    };

    const unsubscribe = subscribeRealtimeEvents((event) => {
      if (event.type === 'SHIPMENT_DELETED' && event.data?.shipmentId === shipmentId) {
        clearSectionRoute('/shipments');
        router.replace('/shipments');
        return;
      }
      if (event.data?.shipmentId === shipmentId) {
        handleSilentRefresh();
      }
    });

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleSilentRefresh);
    }

    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleSilentRefresh);
      }
    };
  }, [loadShipment, shipmentId]);

  const handleBackToShipments = () => {
    clearSectionRoute('/shipments');
    router.push('/shipments');
  };

  const handleSaveEdit = async (payload) => {
    const updated = await updateShipment(shipmentId, payload);
    if (updated) {
      setShipment(updated);
    } else {
      await loadShipment(false);
    }
    setToastMessage(`Shipment ${shipmentId} updated successfully.`);
  };

  const handleConfirmDelete = async (targetShipmentId) => {
    await deleteShipment(targetShipmentId);
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem('tnl_shipments_toast', `Shipment ${targetShipmentId} deleted successfully.`);
    }
    clearSectionRoute('/shipments');
    router.replace('/shipments');
  };

  const handleSaveParcelDimensions = async (trackingId, payload, packageIndex) => {
    const updated = await updateParcelUnitDimensions(trackingId, payload);
    if (updated) {
      setShipment(updated);
    } else {
      await loadShipment(false);
    }
    setToastMessage(`Package ${packageIndex} dimensions updated successfully.`);
  };

  const handlePrintAll = () => {
    setInitialPrintTrackingId(null);
    setPrintModalVisible(true);
  };

  if (loading) {
    return (
      <AppShell>
        <Pressable onPress={handleBackToShipments}>
          <Text style={styles.backLink}>Back to Shipments</Text>
        </Pressable>
        <View style={styles.loadingContainer}>
          <ActivityIndicator color={colors.ink} size="large" />
          <Text style={styles.loadingText}>Loading shipment {shipmentId}...</Text>
        </View>
        {/* Edit Shipment Modal */}
      <EditShipmentModal
        visible={editModalVisible}
        shipment={shipment}
        onClose={() => setEditModalVisible(false)}
        onSave={handleSaveEdit}
      />

      {/* Delete Shipment Modal */}
      <DeleteShipmentModal
        visible={deleteModalVisible}
        shipment={shipment}
        onClose={() => setDeleteModalVisible(false)}
        onConfirm={handleConfirmDelete}
      />

      {/* Edit Parcel Dimensions Modal */}
      <EditParcelDimensionsModal
        visible={Boolean(editingDimensionUnit)}
        shipment={shipment}
        unit={editingDimensionUnit}
        onClose={() => setEditingDimensionUnit(null)}
        onSave={handleSaveParcelDimensions}
      />

      <Toast
        visible={Boolean(toastMessage)}
        message={toastMessage}
        onDismiss={() => setToastMessage('')}
      />
    </AppShell>
    );
  }

  if (!shipment) {
    return (
      <AppShell>
        <Pressable onPress={handleBackToShipments}>
          <Text style={styles.backLink}>Back to Shipments</Text>
        </Pressable>
        <Card>
          <Text style={styles.notFoundText}>Shipment {shipmentId} was not found.</Text>
        </Card>
        {/* Edit Shipment Modal */}
      <EditShipmentModal
        visible={editModalVisible}
        shipment={shipment}
        onClose={() => setEditModalVisible(false)}
        onSave={handleSaveEdit}
      />

      {/* Delete Shipment Modal */}
      <DeleteShipmentModal
        visible={deleteModalVisible}
        shipment={shipment}
        onClose={() => setDeleteModalVisible(false)}
        onConfirm={handleConfirmDelete}
      />

      {/* Edit Parcel Dimensions Modal */}
      <EditParcelDimensionsModal
        visible={Boolean(editingDimensionUnit)}
        shipment={shipment}
        unit={editingDimensionUnit}
        onClose={() => setEditingDimensionUnit(null)}
        onSave={handleSaveParcelDimensions}
      />

      <Toast
        visible={Boolean(toastMessage)}
        message={toastMessage}
        onDismiss={() => setToastMessage('')}
      />
    </AppShell>
    );
  }

  const balance = (shipment.totalAmount || 0) - (shipment.amountPaid || 0);
  const firstUnit = shipment.units?.[0];
  const hasMixedDimensions = Array.isArray(shipment.units) && shipment.units.length > 1 && shipment.units.some((u) => (
    Number(u.lengthCm) !== Number(firstUnit?.lengthCm)
    || Number(u.widthCm) !== Number(firstUnit?.widthCm)
    || Number(u.heightCm) !== Number(firstUnit?.heightCm)
  ));
  const appliedVolumetricDivisor = Number(shipment.appliedVolumetricDivisor) > 0
    ? Number(shipment.appliedVolumetricDivisor)
    : null;
  const formattedDivisor = appliedVolumetricDivisor
    ? appliedVolumetricDivisor.toLocaleString()
    : null;

  return (
    <AppShell>
      <Pressable onPress={handleBackToShipments}>
        <Text style={styles.backLink}>Back to Shipments</Text>
      </Pressable>

      {/* Header Row */}
      <View style={styles.headerRow}>
        <View style={styles.headerLeft}>
          <Text style={styles.eyebrow}>
            {shipment.shipmentId} | {(shipment.origin || 'DESKTOP OFFICE').toUpperCase()}
          </Text>
          <Text style={styles.title}>{(shipment.recipient || '').toUpperCase()}</Text>
        </View>
        <View style={styles.headerRight}>
          <View style={styles.badgeRow}>
            <StatusBadge value={shipment.status || 'Loaded to Hauler'} kind="status" />
            <StatusBadge value={shipment.payment || 'Unpaid'} kind="payment" />
          </View>
          <View style={styles.headerActionDivider} />
          <View style={styles.headerActionRow}>
            <Pressable
              style={({ hovered, pressed }) => [
                styles.headerEditBtn,
                (hovered || pressed) && styles.headerEditBtnHover,
              ]}
              onPress={() => setEditModalVisible(true)}
            >
              <Text style={styles.headerEditBtnText}>Edit Shipment</Text>
            </Pressable>
            <Pressable
              style={({ hovered, pressed }) => [
                styles.headerDeleteBtn,
                (hovered || pressed) && styles.headerDeleteBtnHover,
              ]}
              onPress={() => setDeleteModalVisible(true)}
            >
              {({ hovered, pressed }) => (
                <Text
                  style={[
                    styles.headerDeleteBtnText,
                    (hovered || pressed) && styles.headerDeleteBtnTextHover,
                  ]}
                >
                  Delete
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>

      <View style={[styles.row, isStacked && styles.rowStacked]}>
        {/* Left Column: Shipment Transaction Details & Parcel Units */}
        <View style={styles.mainCol}>
          {/* Card 1: Shipment / Transaction */}
          <Card title="SHIPMENT / TRANSACTION" style={styles.cardSpacing}>
            <View style={styles.gridRow}>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>SHIPMENT ID</Text>
                <Text style={styles.fieldValueMono}>{shipment.shipmentId}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>CLIENT</Text>
                <Text style={styles.fieldValue}>{shipment.client}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>ROUTE</Text>
                <Text style={styles.fieldValue}>{shipment.route}</Text>
              </View>
            </View>

            <View style={[styles.gridRow, { marginTop: spacing.lg }]}>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>RECIPIENT</Text>
                <Text style={styles.fieldValue}>{shipment.recipientDetails?.fullName || shipment.recipient}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>CONTACT</Text>
                <Text style={styles.fieldValue}>{shipment.recipientDetails?.contactNumber || '-'}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>REGISTERED</Text>
                <Text style={styles.fieldValue}>{shipment.registeredOn}</Text>
              </View>
            </View>

            <View style={[styles.gridRow, { marginTop: spacing.lg }]}>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>DESTINATION</Text>
                <Text style={styles.fieldValue}>{shipment.destination || 'TNL Baguio Hub'}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>ADDRESS</Text>
                <Text style={styles.fieldValue}>{shipment.recipientDetails?.address || '-'}</Text>
              </View>
              <View style={styles.gridCol}>
                <Text style={styles.fieldLabel}>CONTENTS</Text>
                <Text style={styles.fieldValue}>
                  {shipment.description || 'General Goods'}, {shipment.quantity} pc, {(shipment.chargeModel || 'flat').toLowerCase()}
                </Text>
              </View>
            </View>

            <View style={styles.cardDivider} />

            {/* Overall Status Row */}
            <View style={styles.statusSection}>
              <Text style={styles.fieldLabel}>OVERALL STATUS</Text>
              <Text style={styles.overallStatusValue}>{shipment.statusRollup || '1 / 1 Loaded to Hauler'}</Text>
            </View>

            {/* 4-Metric Weight & Volume Row */}
            <View style={styles.metricsRow}>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>ACTUAL WEIGHT</Text>
                <Text style={styles.metricValue}>{shipment.weightKg || '2.5'} kg</Text>
              </View>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>VOLUME (L×W×H)</Text>
                <Text style={styles.metricValue}>{Number(shipment.volumeCm3 || 70000).toLocaleString()} cm³</Text>
              </View>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>
                  {formattedDivisor ? `VOLUMETRIC WEIGHT (÷${formattedDivisor})` : 'VOLUMETRIC WEIGHT'}
                </Text>
                <Text style={styles.metricValue}>{Number(shipment.volumetricWeightKg || 14).toFixed(2)} kg</Text>
              </View>
              <View style={styles.metricItem}>
                <Text style={styles.metricLabel}>BILLABLE WEIGHT *</Text>
                <Text style={styles.metricValue}>{Number(shipment.billableWeightKg || 14).toFixed(2)} kg</Text>
                <Text style={styles.provisionalText}>* Provisional (pending confirmation)</Text>
              </View>
            </View>

            <Text style={styles.footnote}>
              {hasMixedDimensions
                ? `Per-unit dimensions vary — see Parcel Units table below | Volumetric = Volume / ${formattedDivisor || 'divisor'} | auto-computed`
                : `Dimensions: ${shipment.lengthCm || 50} cm × ${shipment.widthCm || 40} cm × ${shipment.heightCm || 35} cm per unit | Volumetric = Volume / ${formattedDivisor || 'divisor'} | auto-computed`}
            </Text>
          </Card>

          {/* Card 2: Parcel Units */}
          <Card
            title={`PARCEL UNITS (${shipment.units?.length || 0}) | ${shipment.lostCount ?? 0} LOST`}
            right={
              <Button
                label={`Print All Labels (${shipment.units?.length || 0})`}
                variant="secondary"
                onPress={handlePrintAll}
                style={styles.headerBtn}
              />
            }
          >
            <View style={styles.unitsTable}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator
                contentContainerStyle={styles.unitsScrollContent}
              >
                <View style={styles.unitsTableInner}>
                  <View style={styles.unitsHeaderRow}>
                    <Text style={[styles.unitsHeaderCell, { flex: 1 }]}>PACKAGE</Text>
                    <Text style={[styles.unitsHeaderCell, { flex: 1.6 }]}>TRACKING ID</Text>
                    <Text style={[styles.unitsHeaderCell, { flex: 1.2 }]}>STATUS</Text>
                    <Text style={[styles.unitsHeaderCell, { flex: 1 }]}>VEHICLE</Text>
                    <Text style={[styles.unitsHeaderCell, styles.unitActions]} />
                  </View>
                  {shipment.units?.map((u, idx) => (
                    <View
                      key={u.trackingId}
                      style={[styles.unitRow, idx !== shipment.units.length - 1 && styles.unitDivider]}
                    >
                      <View style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                        <Text style={styles.unitPkgTitle}>
                          Package {u.packageIndex} of {u.packageCount}
                        </Text>
                        {u.weightKg != null && u.lengthCm != null && u.widthCm != null && u.heightCm != null ? (
                          <Text style={styles.unitDimsSub}>
                            {Number(u.weightKg)} kg · {Number(u.lengthCm)}×{Number(u.widthCm)}×{Number(u.heightCm)} cm
                          </Text>
                        ) : null}
                      </View>
                      <Text style={[styles.unitCellStrong, { flex: 1.6 }]}>{u.trackingId}</Text>
                      <View style={{ flex: 1.2 }}>
                        <StatusBadge value={u.lost ? 'Lost' : u.status} kind="status" />
                        {u.lost && <Text style={styles.lastConfirmedStatus}>Last confirmed: {u.status}</Text>}
                      </View>
                      <Text style={[styles.unitCell, styles.unitVehicle]}>
                        {u.lost ? '—' : u.displayVehiclePlate?.trim() || u.displayVehicleId || '—'}
                      </Text>
                      <View style={styles.unitActions}>
                        <Pressable onPress={() => router.push(`/shipments/${shipmentId}/units/${u.trackingId}`)}>
                          <Text style={styles.unitLinkDark}>View</Text>
                        </Pressable>
                        <Pressable onPress={() => setEditingDimensionUnit(u)}>
                          <Text style={[styles.unitLinkDark, u.canEditDimensions === false && styles.unitLinkMuted]}>
                            Edit
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => {
                            setInitialPrintTrackingId(u.trackingId);
                            setPrintModalVisible(true);
                          }}
                        >
                          <Text style={styles.unitLinkOrange}>Reprint</Text>
                        </Pressable>
                      </View>
                    </View>
                  ))}
                </View>
              </ScrollView>
            </View>
            <Text style={styles.footnote}>
              Each unit is individually trackable with its own unique QR. Reprints reuse the same Tracking ID + QR (never a new parcel).
            </Text>
          </Card>
        </View>

        {/* Right Column: Live Label Preview, Payment Card & Waybill Card */}
        <View style={[styles.sideCol, isStacked && styles.sideColStacked]}>
          {firstUnit && (
            <LabelPreview
              trackingId={firstUnit.trackingId}
              packageIndex={firstUnit.packageIndex}
              packageCount={firstUnit.packageCount}
              recipientName={shipment.recipientDetails?.fullName || shipment.recipient}
              contactNumber={shipment.recipientDetails?.contactNumber}
              address={shipment.recipientDetails?.address}
              destination={shipment.destination || shipment.destinationHub || 'TNL Baguio Hub'}
              contents={shipment.description}
              shipmentId={shipment.shipmentId}
              client={shipment.client}
              route={shipment.route}
              total={shipment.totalAmount}
            />
          )}

          <Pressable style={styles.previewBtn} onPress={handlePrintAll}>
            <Text style={styles.previewBtnText}>Preview / Print Labels</Text>
          </Pressable>

          {/* Payment Card */}
          <Card title="PAYMENT: TRANSACTION" style={styles.paymentCard}>
            <Text style={styles.chargingLabel}>{(shipment.chargeModel || 'Flat')} charging</Text>
            <PaymentLine label="Shipping" value={shipment.shippingFee} />
            <PaymentLine label="Charges" value={shipment.otherCharges} />
            <PaymentLine label="Total Due" value={shipment.totalAmount} strong />
            <PaymentLine label="Amount Paid" value={shipment.amountPaid} />
            <View style={styles.paymentDivider} />
            <PaymentLine label="Balance" value={balance} strong accent={balance > 0} />

            <Pressable
              style={styles.managePaymentBtn}
              onPress={() => router.push('/payments')}
            >
              <Text style={styles.managePaymentText}>Manage Payment</Text>
            </Pressable>
          </Card>

          {/* Waybill Card */}
          <Card
            title="WAYBILL"
            right={
              <StatusBadge
                value={shipment.waybillStatus || 'Waybill: Signed / Completed'}
                kind="waybill"
              />
            }
            style={styles.waybillCard}
          >
            <View style={styles.waybillLine}>
              <Text style={styles.waybillLabel}>Hauler</Text>
              <Text style={styles.waybillValue}>{shipment.hauler || 'Cordillera Freight'}</Text>
            </View>
            <View style={styles.waybillLine}>
              <Text style={styles.waybillLabel}>Generated</Text>
              <Text style={styles.waybillValue}>{shipment.waybillGeneratedDate || 'Aug 5, 2026'}</Text>
            </View>
            <View style={styles.waybillLine}>
              <Text style={styles.waybillLabel}>Signed by</Text>
              <Text style={styles.waybillValue}>{shipment.signedBy || 'R. Aquino'}</Text>
            </View>

            <Pressable
              style={styles.managePaymentBtn}
              onPress={() => router.push('/waybills')}
            >
              <Text style={styles.managePaymentText}>Manage Waybill</Text>
            </Pressable>
          </Card>
        </View>
      </View>

      {/* Thermal Print Labels Modal */}
      <PrintLabelsModal
        visible={printModalVisible}
        shipment={shipment}
        initialTrackingId={initialPrintTrackingId}
        onClose={() => {
          setPrintModalVisible(false);
          setInitialPrintTrackingId(null);
        }}
        onAuditComplete={() => loadShipment(false)}
      />

      {/* Interactive Single-Unit QR Code Modal */}
      {singleQRModalUnit && (
        <SingleUnitQRModal
          visible={Boolean(singleQRModalUnit)}
          trackingId={singleQRModalUnit.trackingId}
          packageIndex={singleQRModalUnit.packageIndex}
          packageCount={singleQRModalUnit.packageCount}
          recipientName={shipment.recipientDetails?.fullName || shipment.recipient}
          contactNumber={shipment.recipientDetails?.contactNumber || ''}
          address={shipment.recipientDetails?.address || ''}
          contents={shipment.description || ''}
          shipmentId={shipment.shipmentId}
          route={shipment.route || ''}
          status={singleQRModalUnit.status}
          labelStatus={singleQRModalUnit.labelStatus}
          onClose={() => setSingleQRModalUnit(null)}
          onPrint={() => {
            const tid = singleQRModalUnit.trackingId;
            setSingleQRModalUnit(null);
            setInitialPrintTrackingId(tid);
            setPrintModalVisible(true);
          }}
          onViewFull={() => {
            const tid = singleQRModalUnit.trackingId;
            setSingleQRModalUnit(null);
            router.push(`/shipments/${shipmentId}/units/${tid}`);
          }}
        />
      )}
      {/* Edit Shipment Modal */}
      <EditShipmentModal
        visible={editModalVisible}
        shipment={shipment}
        onClose={() => setEditModalVisible(false)}
        onSave={handleSaveEdit}
      />

      {/* Delete Shipment Modal */}
      <DeleteShipmentModal
        visible={deleteModalVisible}
        shipment={shipment}
        onClose={() => setDeleteModalVisible(false)}
        onConfirm={handleConfirmDelete}
      />

      {/* Edit Parcel Dimensions Modal */}
      <EditParcelDimensionsModal
        visible={Boolean(editingDimensionUnit)}
        shipment={shipment}
        unit={editingDimensionUnit}
        onClose={() => setEditingDimensionUnit(null)}
        onSave={handleSaveParcelDimensions}
      />

      <Toast
        visible={Boolean(toastMessage)}
        message={toastMessage}
        onDismiss={() => setToastMessage('')}
      />
    </AppShell>
  );
}

function PaymentLine({ label, value, strong, accent }) {
  return (
    <View style={styles.paymentLine}>
      <Text style={[styles.paymentLabel, strong && styles.paymentLabelStrong]}>{label}</Text>
      <Text
        style={[
          styles.paymentValue,
          strong && styles.paymentValueStrong,
          accent && styles.paymentValueAccent,
        ]}
      >
        ₱{Number(value || 0).toLocaleString()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  lastConfirmedStatus: {
    fontFamily: fonts.mono,
    fontSize: 10.5,
    color: colors.inkFaint,
    marginTop: 4,
  },
  backLink: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    marginBottom: spacing.md,
  },
  loadingContainer: {
    paddingVertical: 80,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  loadingText: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.inkFaint,
  },
  notFoundText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.inkSoft,
    padding: spacing.lg,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: spacing.md,
    marginBottom: spacing.xl,
  },
  headerLeft: {
    flex: 1,
    minWidth: 200,
  },
  eyebrow: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    fontWeight: '700',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  title: {
    fontFamily: fonts.sans,
    fontSize: 26,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: -0.5,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  headerActionDivider: {
    width: 1,
    height: 22,
    backgroundColor: '#C8C5B9',
  },
  headerActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  headerEditBtn: {
    backgroundColor: colors.ink,
    borderWidth: 1,
    borderColor: colors.black,
    borderRadius: radius.sm,
    paddingVertical: 7,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerEditBtnHover: {
    backgroundColor: '#30302C',
  },
  headerEditBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
    letterSpacing: 0.2,
  },
  headerDeleteBtn: {
    backgroundColor: '#FBEAE8',
    borderWidth: 1,
    borderColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 7,
    paddingHorizontal: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerDeleteBtnHover: {
    backgroundColor: colors.danger,
    borderColor: '#991B1B',
  },
  headerDeleteBtnText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: '#991B1B',
    letterSpacing: 0.2,
  },
  headerDeleteBtnTextHover: {
    color: '#FFFFFF',
  },
  row: {
    flexDirection: 'row',
    gap: spacing.xl,
    alignItems: 'flex-start',
  },
  rowStacked: {
    flexDirection: 'column',
  },
  mainCol: {
    flex: 1,
    minWidth: 0,
    width: '100%',
  },
  sideCol: {
    width: 320,
  },
  sideColStacked: {
    width: '100%',
    maxWidth: 420,
  },
  cardSpacing: {
    marginBottom: spacing.xl,
  },
  gridRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.lg,
  },
  gridCol: {
    flex: 1,
    minWidth: 160,
  },
  fieldLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkFaint,
    marginBottom: 4,
    letterSpacing: 0.8,
  },
  fieldValue: {
    ...type.body,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.ink,
  },
  fieldValueMono: {
    fontFamily: fonts.mono,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.ink,
  },
  cardDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.lg,
  },
  statusSection: {
    marginBottom: spacing.lg,
  },
  overallStatusValue: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '700',
    color: colors.ink,
    marginTop: 2,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
    marginBottom: spacing.md,
    gap: spacing.md,
  },
  metricItem: {
    flex: 1,
    minWidth: 130,
  },
  metricLabel: {
    ...type.label,
    fontSize: 9.5,
    color: colors.inkFaint,
    marginBottom: 4,
    letterSpacing: 0.6,
  },
  metricValue: {
    fontFamily: fonts.mono,
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
  },
  provisionalText: {
    fontFamily: fonts.sans,
    fontSize: 10,
    color: colors.accent,
    fontWeight: '600',
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  headerBtn: {
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  unitsTable: {
    marginTop: spacing.sm,
    marginBottom: spacing.md,
  },
  unitsScrollContent: {
    flexGrow: 1,
  },
  unitsTableInner: {
    flex: 1,
    minWidth: 620,
  },
  unitsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  unitsHeaderCell: {
    ...type.label,
    fontSize: 10,
    color: colors.inkFaint,
  },
  unitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  unitDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  unitCell: {
    minWidth: 0,
    paddingRight: 8,
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '500',
  },
  unitCellStrong: {
    minWidth: 0,
    paddingRight: 8,
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '700',
  },
  unitPkgTitle: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '500',
  },
  unitDimsSub: {
    fontFamily: fonts.mono,
    fontSize: 10.5,
    color: colors.inkFaint,
    marginTop: 2,
  },
  unitVehicle: {
    flex: 1,
    overflowWrap: 'anywhere',
  },
  unitActions: {
    width: 142,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'flex-end',
  },
  unitLinkDark: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  unitLinkMuted: {
    color: colors.inkFaint,
  },
  unitLinkOrange: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.accent,
    fontWeight: '700',
  },
  footnote: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
    marginTop: spacing.xs,
  },
  previewBtn: {
    backgroundColor: colors.black,
    paddingVertical: 11,
    borderRadius: radius.sm,
    alignItems: 'center',
    marginTop: spacing.md,
    marginBottom: spacing.xl,
  },
  previewBtnText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  paymentCard: {
    marginBottom: spacing.xl,
  },
  chargingLabel: {
    ...type.label,
    fontSize: 10.5,
    color: colors.inkFaint,
    marginBottom: spacing.md,
  },
  paymentLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  paymentLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.inkSoft,
  },
  paymentLabelStrong: {
    fontWeight: '700',
    color: colors.ink,
  },
  paymentValue: {
    fontFamily: fonts.mono,
    fontSize: 13,
    color: colors.ink,
    fontWeight: '500',
  },
  paymentValueStrong: {
    fontWeight: '800',
  },
  paymentValueAccent: {
    color: colors.ink,
  },
  paymentDivider: {
    height: 1,
    backgroundColor: colors.border,
    marginVertical: spacing.sm,
  },
  managePaymentBtn: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingVertical: 9,
    alignItems: 'center',
    marginTop: spacing.md,
    backgroundColor: '#FFFFFF',
  },
  managePaymentText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.ink,
  },
  waybillCard: {
    marginBottom: spacing.xl,
  },
  waybillLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 9,
  },
  waybillLabel: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.inkFaint,
  },
  waybillValue: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
    textAlign: 'right',
  },
});
