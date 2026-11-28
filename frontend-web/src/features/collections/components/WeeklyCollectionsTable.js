import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { colors, fonts, spacing, radius, collectionStyles } from '../../../theme';
import { formatCurrency } from '../utils/collectionsUtils';
import { TableRowSkeleton } from '../../../components/common/Skeleton';

export default function WeeklyCollectionsTable({
  items = [],
  loading = false,
  onReviewClient,
  onGenerateClientSoa,
  isCurrentCycle = false,
  cycleLabel = '',
  actionsDisabled = false,
}) {
  if (loading && items.length === 0) {
    return (
      <View style={styles.card}>
        <View style={styles.tableHeader}>
          <Text style={[styles.thCell, { flex: 2.2 }]}>CLIENT</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'center' }]}>SHIPMENTS</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>TOTAL CHARGES</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>PAID</Text>
          <Text style={[styles.thCell, { flex: 1.1, textAlign: 'right' }]}>DEDUCTIONS</Text>
          <Text style={[styles.thCell, { flex: 1.3, textAlign: 'right' }]}>BALANCE</Text>
          <Text style={[styles.thCell, { flex: 1.3, textAlign: 'center' }]}>STATUS</Text>
          <Text style={[styles.thCell, { width: 170, textAlign: 'right', paddingRight: 10 }]}>ACTION</Text>
        </View>
        <TableRowSkeleton rows={6} columns={8} height={52} />
      </View>
    );
  }

  if (items.length === 0) {
    return (
      <View style={styles.card}>
        <View style={styles.tableHeader}>
          <Text style={[styles.thCell, { flex: 2.2 }]}>CLIENT</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'center' }]}>SHIPMENTS</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>TOTAL CHARGES</Text>
          <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>PAID</Text>
          <Text style={[styles.thCell, { flex: 1.1, textAlign: 'right' }]}>DEDUCTIONS</Text>
          <Text style={[styles.thCell, { flex: 1.3, textAlign: 'right' }]}>BALANCE</Text>
          <Text style={[styles.thCell, { flex: 1.3, textAlign: 'center' }]}>STATUS</Text>
          <Text style={[styles.thCell, { width: 170, textAlign: 'right', paddingRight: 10 }]}>ACTION</Text>
        </View>
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyText}>
            {isCurrentCycle
              ? (cycleLabel
                  ? `No shipments registered yet for the current cycle (${cycleLabel.replace(' (Current Cycle)', '')}).`
                  : 'No shipments registered yet for the current weekly cycle.')
              : 'No clients found matching the search criteria.'}
          </Text>
          <Text style={styles.emptySubText}>
            {isCurrentCycle
              ? 'Shipments registered this week will automatically appear here for billing and SOA generation.'
              : 'Try selecting a different Thursday cycle or clearing active filters.'}
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.card}>
      <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={styles.tableScrollContent}>
        <View style={styles.tableInner}>
      {/* Table Header */}
      <View style={styles.tableHeader}>
        <Text style={[styles.thCell, { flex: 2.2 }]}>CLIENT</Text>
        <Text style={[styles.thCell, { flex: 1.2, textAlign: 'center' }]}>SHIPMENTS</Text>
        <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>TOTAL CHARGES</Text>
        <Text style={[styles.thCell, { flex: 1.2, textAlign: 'right' }]}>PAID</Text>
        <Text style={[styles.thCell, { flex: 1.1, textAlign: 'right' }]}>DEDUCTIONS</Text>
        <Text style={[styles.thCell, { flex: 1.3, textAlign: 'right' }]}>BALANCE</Text>
        <Text style={[styles.thCell, { flex: 1.3, textAlign: 'center' }]}>STATUS</Text>
        <Text style={[styles.thCell, { width: 170, textAlign: 'right', paddingRight: 10 }]}>ACTION</Text>
      </View>

      {/* Table Rows */}
      {items.map((item, idx) => {
        const statusKey = item.status || (item.unbilledShipmentsCount > 0 ? 'READY_FOR_SOA' : 'SETTLED');
        const statusConfig = collectionStyles[statusKey] || collectionStyles.READY_FOR_SOA;
        const currentCharges = Number(item.currentCharges || item.totalCharges || 0);
        const paidAmount = Number(item.paid ?? item.totalPaid ?? item.amountPaid ?? 0);
        const balance = Number(item.balance ?? item.netAmountDue ?? 0);
        const shipmentsCount = item.shipmentsCount ?? item.unbilledShipmentsCount ?? 0;

        return (
          <View
            key={item.clientId || idx}
            style={[
              styles.tableRow,
              idx !== items.length - 1 && styles.rowDivider,
            ]}
          >
            {/* Client Info */}
            <View style={{ flex: 2.2, minWidth: 0, paddingRight: 8 }}>
              <View style={styles.clientTitleRow}>
                <Text style={styles.clientNameText} numberOfLines={1}>
                  {item.clientName || 'Client'}
                </Text>
                {item.clientCode ? (
                  <View style={styles.codeBadge}>
                    <Text style={styles.codeBadgeText}>{item.clientCode}</Text>
                  </View>
                ) : null}
              </View>
              {item.statementId ? (
                <Text style={styles.statementTag}>
                  SOA: {item.statementId}
                </Text>
              ) : item.contactNumber ? (
                <Text style={styles.clientContactText} numberOfLines={1}>
                  {item.contactNumber}
                </Text>
              ) : null}
            </View>

            {/* Shipments Count */}
            <View style={{ flex: 1.2, alignItems: 'center' }}>
              <View style={styles.unbilledBadge}>
                <Text style={styles.unbilledBadgeText}>
                  {shipmentsCount}
                </Text>
              </View>
            </View>

            {/* Charges */}
            <Text style={[styles.tdCell, styles.monoCell, { flex: 1.2, textAlign: 'right' }]}>
              {formatCurrency(currentCharges)}
            </Text>

            {/* Paid */}
            <Text style={[styles.tdCell, styles.monoCell, { flex: 1.2, textAlign: 'right', color: paidAmount > 0 ? '#15803D' : colors.inkSoft }]}>
              {formatCurrency(paidAmount)}
            </Text>

            {/* Deductions */}
            <Text
              style={[
                styles.tdCell,
                styles.monoCell,
                {
                  flex: 1.1,
                  textAlign: 'right',
                  color: Number(item.totalDeductions) > 0 ? '#DC2626' : colors.inkFaint,
                },
              ]}
            >
              {Number(item.totalDeductions) > 0 ? `-${formatCurrency(item.totalDeductions)}` : '-'}
            </Text>

            {/* Balance */}
            <Text
              style={[
                styles.tdCell,
                styles.monoCell,
                styles.netDueText,
                {
                  flex: 1.3,
                  textAlign: 'right',
                  color: balance > 0 ? '#DC2626' : '#15803D',
                },
              ]}
            >
              {formatCurrency(balance)}
            </Text>

            {/* Status Pill */}
            <View style={{ flex: 1.3, alignItems: 'center' }}>
              <View
                style={[
                  styles.statusPill,
                  { backgroundColor: statusConfig.bg, borderColor: statusConfig.border },
                ]}
              >
                <View
                  style={[styles.statusDot, { backgroundColor: statusConfig.dot }]}
                />
                <Text style={[styles.statusPillText, { color: statusConfig.fg }]}>
                  {statusConfig.label}
                </Text>
              </View>
            </View>

            {/* Actions Slot */}
            <View style={styles.actionGroup}>
              {item.statementId || statusKey === 'SOA_GENERATED' ? (
                <Pressable
                  disabled={actionsDisabled}
                  onPress={() => !actionsDisabled && onReviewClient?.(item, 'VIEW_SOA')}
                  style={({ hovered }) => [
                    styles.viewSoaBtn,
                    actionsDisabled && styles.btnDisabled,
                    hovered && !actionsDisabled && styles.viewSoaBtnHovered,
                  ]}
                >
                  <Text style={[styles.viewSoaBtnText, actionsDisabled && styles.btnTextDisabled]}>View SOA</Text>
                </Pressable>
              ) : (
                <Pressable
                  disabled={actionsDisabled}
                  onPress={() => !actionsDisabled && onReviewClient?.(item, 'GENERATE_SOA')}
                  style={({ hovered }) => [
                    styles.reviewBtn,
                    actionsDisabled && styles.btnDisabled,
                    hovered && !actionsDisabled && styles.reviewBtnHovered,
                  ]}
                >
                  <Text style={[styles.reviewBtnText, actionsDisabled && styles.btnTextDisabled]}>Generate SOA</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    overflow: 'hidden',
    minHeight: 380,
    zIndex: 1,
    position: 'relative',
  },
  tableScrollContent: {
    flexGrow: 1,
  },
  tableInner: {
    flex: 1,
    minWidth: 980,
  },
  loadingContainer: {
    minHeight: 280,
    paddingVertical: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.inkSoft,
  },
  emptyContainer: {
    minHeight: 280,
    paddingVertical: 36,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyText: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    fontWeight: '600',
    color: colors.ink,
    marginBottom: 4,
  },
  emptySubText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkFaint,
    textAlign: 'center',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: '#FAF9F5',
  },
  thCell: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: colors.surface,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  clientTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  clientNameText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '600',
    color: colors.ink,
    flexShrink: 1,
    minWidth: 0,
  },
  codeBadge: {
    backgroundColor: '#FAF9F5',
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 3,
  },
  codeBadgeText: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.inkSoft,
  },
  clientContactText: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    marginTop: 2,
  },
  unbilledBadge: {
    backgroundColor: '#FAF9F5',
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  unbilledBadgeText: {
    fontFamily: fonts.mono,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  tdCell: {
    fontFamily: fonts.mono,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  monoCell: {
    fontFamily: fonts.mono,
  },
  netDueText: {
    fontWeight: '700',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 3,
    borderWidth: 1,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusPillText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
  },
  statementTag: {
    fontFamily: fonts.mono,
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
    marginTop: 2,
  },
  actionGroup: {
    width: 170,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  reviewBtn: {
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#FAF9F5',
  },
  reviewBtnHovered: {
    borderColor: colors.ink,
    backgroundColor: colors.surface,
  },
  reviewBtnText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: colors.ink,
  },
  viewSoaBtn: {
    paddingVertical: 4,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    backgroundColor: '#EFF6FF',
  },
  viewSoaBtnHovered: {
    borderColor: '#2563EB',
    backgroundColor: '#DBEAFE',
  },
  viewSoaBtnText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '600',
    color: '#1D4ED8',
  },
  btnDisabled: {
    opacity: 0.45,
    borderColor: colors.border,
    backgroundColor: '#F3F4F6',
  },
  btnTextDisabled: {
    color: colors.inkFaint,
  },
});
