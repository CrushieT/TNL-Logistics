import React from 'react';
import { View, Text, StyleSheet, useWindowDimensions } from 'react-native';
import { colors, fonts } from '../../../theme';

export default function ReportsKpiBar({ kpis, loading }) {
  const { width } = useWindowDimensions();
  const isCompact = width < 1360;
  const formatCurrency = (val) => {
    if (val == null) return '₱0.00';
    return `₱${Number(val).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  };

  const cards = [
    {
      label: 'TOTAL BILLED REVENUE',
      value: formatCurrency(kpis?.totalBilledRevenue),
      sublabel: `${kpis?.totalShipments || 0} period shipments`,
      accentColor: colors.ink,
    },
    {
      label: 'TOTAL COLLECTED',
      value: formatCurrency(kpis?.totalCollectedRevenue),
      sublabel: 'period cash collections',
      accentColor: colors.success,
    },
    {
      label: 'OUTSTANDING RECEIVABLES',
      value: formatCurrency(kpis?.outstandingReceivables),
      sublabel: 'live portfolio balance',
      accentColor: colors.accent,
    },
    {
      label: 'VOLUME HANDLED',
      value: `${(kpis?.totalParcels || 0).toLocaleString()} pcs`,
      sublabel: `across ${kpis?.totalShipments || 0} shipments`,
      accentColor: colors.info,
    },
    {
      label: 'DELIVERY SUCCESS RATE',
      value: `${kpis?.deliveryCompletionRate != null ? kpis.deliveryCompletionRate.toFixed(1) : '0.0'}%`,
      sublabel: 'completed parcels',
      accentColor: '#16A34A',
    },
  ];

  return (
    <View style={styles.container}>
      {cards.map((card, idx) => (
        <View key={idx} style={styles.card}>
          <Text style={styles.label}>{card.label}</Text>
          <Text style={[styles.value, isCompact && styles.valueCompact, { color: card.accentColor }]}>
            {loading && !kpis ? '-' : card.value}
          </Text>
          <Text style={styles.sublabel}>{card.sublabel}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    gap: 12,
    flexWrap: 'wrap',
    marginBottom: 24,
  },
  card: {
    flex: 1,
    minWidth: 200,
    maxWidth: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  label: {
    fontFamily: fonts.mono,
    fontSize: 10,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.8,
    marginBottom: 6,
  },
  value: {
    fontFamily: fonts.mono,
    fontSize: 21,
    fontWeight: '800',
    color: colors.ink,
    marginBottom: 4,
    fontVariant: ['tabular-nums'],
    minWidth: 0,
    flexShrink: 1,
    overflowWrap: 'anywhere',
  },
  valueCompact: {
    fontSize: 19,
  },
  sublabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkSoft,
    minWidth: 0,
    flexShrink: 1,
  },
});
