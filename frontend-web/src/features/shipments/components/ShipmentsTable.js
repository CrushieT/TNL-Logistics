import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import StatusBadge from '../../../components/common/StatusBadge';
import Button from '../../../components/common/Button';
import { colors, fonts, spacing, radius } from '../../../theme';

const COLUMNS = [
  { key: 'shipment', label: 'SHIPMENT', flex: 1.45 },
  { key: 'client', label: 'CLIENT', flex: 1.3 },
  { key: 'notes', label: 'NOTES', flex: 1.15 },
  { key: 'qty', label: 'QTY', flex: 0.55 },
  { key: 'status', label: 'STATUS', flex: 1.4 },
  { key: 'vehicle', label: 'VEHICLE', flex: 1.0 },
  { key: 'payment', label: 'PAYMENT', flex: 0.9 },
  { key: 'balance', label: 'BALANCE', flex: 0.9 },
  { key: 'action', label: '', width: 138 },
];

export default function ShipmentsTable({
  shipments = [],
  loading = false,
  page = 0,
  totalPages = 1,
  totalElements = 0,
  pageSize = 20,
  actionLoadingId = null,
  onPageChange,
  onPageSizeChange,
  onView,
  onEdit,
  onDelete,
}) {
  return (
    <View style={styles.table}>
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={styles.tableScrollContent}>
        <View style={styles.tableInner}>
      {/* Header Row */}
      <View style={styles.headerRow}>
        {COLUMNS.map((col) => (
          <Text
            key={col.key}
            style={[
              styles.headerCell,
              col.width ? { width: col.width, flexShrink: 0 } : { flex: col.flex, flexBasis: 0 },
            ]}
          >
            {col.label}
          </Text>
        ))}
      </View>

      {/* Loading Overlay or State */}
      {loading ? (
        <View style={styles.loadingBox}>
          <ActivityIndicator color={colors.ink} size="small" />
          <Text style={styles.loadingText}>Loading shipments...</Text>
        </View>
      ) : shipments.length === 0 ? (
        /* Empty State */
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>No shipments found</Text>
          <Text style={styles.emptySub}>
            Try changing your search query or filter selection.
          </Text>
        </View>
      ) : (
        /* Shipment Data Rows */
        shipments.map((s, idx) => (
          <View key={s.shipmentId} style={[styles.row, idx !== shipments.length - 1 && styles.rowDivider]}>
            <View style={[styles.cell, { flex: COLUMNS[0].flex, flexBasis: 0 }]}>
              <Text style={styles.shipmentId}>{s.shipmentId}</Text>
              <Text style={styles.dateLabel}>{s.dateLabel}</Text>
            </View>
            <View style={[styles.cell, { flex: COLUMNS[1].flex, flexBasis: 0 }]}>
              <Text style={styles.primaryText}>{s.clientName || s.client || s.recipientName || '—'}</Text>
              {s.recipientContact ? <Text style={styles.secondaryText}>{s.recipientContact}</Text> : null}
            </View>
            <View style={[styles.cell, { flex: COLUMNS[2].flex, flexBasis: 0 }]}>
              <Text
                style={s.description?.trim() ? styles.notesText : styles.notesEmpty}
                numberOfLines={2}
                ellipsizeMode="tail"
              >
                {s.description?.trim() || '—'}
              </Text>
            </View>
            <View style={[styles.cell, { flex: COLUMNS[3].flex, flexBasis: 0 }]}>
              <Text style={styles.primaryText}>{s.quantity} pcs</Text>
            </View>
            <View style={[styles.cell, { flex: COLUMNS[4].flex, flexBasis: 0 }]}>
              <StatusBadge value={s.lostCount > 0 ? `${s.lostCount} Lost` : s.status} kind="status" />
              {s.lostCount > 0 ? (
                <Text style={styles.rollupText}>{s.deliveredCount} of {s.quantity} delivered</Text>
              ) : s.statusRollup ? <Text style={styles.rollupText}>{s.statusRollup}</Text> : null}
            </View>
            <View style={[styles.cell, { flex: COLUMNS[5].flex, flexBasis: 0 }]}>
              <Text style={styles.vehicleText}>
                {s.displayVehicleCount > 1 ? 'Multiple vehicles'
                  : s.displayVehiclePlate?.trim() || s.displayVehicleId || '—'}
              </Text>
            </View>
            <View style={[styles.cell, { flex: COLUMNS[6].flex, flexBasis: 0 }]}>
              <StatusBadge value={s.payment} kind="payment" />
            </View>
            <View style={[styles.cell, { flex: COLUMNS[7].flex, flexBasis: 0 }]}>
              <Text style={styles.primaryText}>₱{Number(s.balance || 0).toLocaleString()}</Text>
            </View>
            <View style={[styles.actionCell, { width: COLUMNS[8].width }]}>
              <Pressable onPress={() => onView?.(s)}>
                <Text style={styles.viewLink}>View</Text>
              </Pressable>
              {onEdit ? (
                <Pressable
                  onPress={() => onEdit(s)}
                  disabled={Boolean(actionLoadingId)}
                >
                  <Text style={[styles.editLink, actionLoadingId === s.shipmentId && styles.linkMuted]}>
                    Edit
                  </Text>
                </Pressable>
              ) : null}
              {onDelete ? (
                <Pressable
                  onPress={() => onDelete(s)}
                  disabled={Boolean(actionLoadingId)}
                >
                  <Text style={[styles.deleteLink, actionLoadingId === s.shipmentId && styles.linkMuted]}>
                    Delete
                  </Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ))
      )}
        </View>
      </ScrollView>

      {/* Pagination Footer */}
      <View style={styles.paginationFooter}>
        <View style={styles.paginationMeta}>
          <Text style={styles.paginationText}>
            Showing <Text style={styles.paginationStrong}>{shipments.length}</Text> of{' '}
            <Text style={styles.paginationStrong}>{totalElements}</Text> shipments | Page{' '}
            <Text style={styles.paginationStrong}>{page + 1}</Text> of{' '}
            <Text style={styles.paginationStrong}>{totalPages || 1}</Text>
          </Text>
        </View>

        <View style={styles.paginationActions}>
          {/* Page Size Selector */}
          {Platform.OS === 'web' ? (
            <View style={styles.pageSizeSelectWrap}>
              <select
                value={pageSize}
                onChange={(e) => onPageSizeChange?.(Number(e.target.value))}
                style={webSelectStyle}
              >
                <option value={10}>10 / page</option>
                <option value={20}>20 / page</option>
                <option value={50}>50 / page</option>
              </select>
            </View>
          ) : null}

          {/* Previous Button */}
          <Button
            label="Previous"
            variant="secondary"
            disabled={page <= 0 || loading}
            onPress={() => onPageChange?.(page - 1)}
            style={styles.pageBtn}
          />

          {/* Next Button */}
          <Button
            label="Next"
            variant="secondary"
            disabled={page >= totalPages - 1 || loading}
            onPress={() => onPageChange?.(page + 1)}
            style={styles.pageBtn}
          />
        </View>
      </View>
    </View>
  );
}

const webSelectStyle = {
  fontFamily: fonts.mono,
  fontSize: 12.5,
  color: colors.inkSoft,
  backgroundColor: '#FAF9F5',
  border: `1px solid ${colors.border}`,
  borderRadius: radius.sm,
  padding: '6px 10px',
  outline: 'none',
  cursor: 'pointer',
};

const styles = StyleSheet.create({
  table: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  tableScrollContent: {
    flexGrow: 1,
    width: '100%',
    minWidth: 940,
  },
  tableInner: {
    width: '100%',
    minWidth: 940,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAF9F5',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerCell: {
    minWidth: 0,
    paddingRight: 8,
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    color: colors.inkFaint,
  },
  loadingBox: {
    paddingVertical: spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
  loadingText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    color: colors.inkSoft,
  },
  emptyBox: {
    paddingVertical: spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 4,
  },
  emptySub: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkFaint,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: spacing.lg,
    backgroundColor: colors.surface,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  cell: {
    justifyContent: 'center',
    minWidth: 0,
    paddingRight: 8,
  },
  actionCell: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    flexShrink: 0,
  },
  shipmentId: {
    fontFamily: fonts.mono,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  dateLabel: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    marginTop: 2,
  },
  primaryText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.ink,
    fontWeight: '600',
  },
  secondaryText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    marginTop: 2,
  },
  notesText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.inkSoft,
    lineHeight: 18,
    overflowWrap: 'anywhere',
  },
  notesEmpty: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    color: colors.inkFaint,
  },
  rollupText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkFaint,
    marginTop: 3,
  },
  vehicleText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkSoft,
    overflowWrap: 'anywhere',
  },
  viewLink: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.accent,
  },
  editLink: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  deleteLink: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.danger,
  },
  linkMuted: {
    opacity: 0.45,
  },
  paginationFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FAF9F5',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  paginationMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  paginationText: {
    fontFamily: fonts.mono,
    fontSize: 12.5,
    color: colors.inkSoft,
  },
  paginationStrong: {
    fontFamily: fonts.mono,
    fontWeight: '700',
    color: colors.ink,
  },
  paginationActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  pageSizeSelectWrap: {
    marginRight: spacing.xs,
  },
  pageBtn: {
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
});
