import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { colors, fonts, spacing } from '../../theme';

function formatCompactTick(value) {
  const num = Number(value) || 0;
  if (num >= 1000000) {
    const scaled = num / 1000000;
    return `${Number.isInteger(scaled) ? scaled : scaled.toFixed(1)}M`;
  }
  if (num >= 10000) {
    return `${Math.round(num / 1000)}K`;
  }
  return num.toLocaleString();
}

export default function ComparisonBars({ rows = [], axisMax, axisSteps = 4 }) {
  const rawMax = Math.max(...rows.map((r) => Number(r.value) || 0), 0);
  const max = axisMax || (rawMax > 0 ? rawMax : 100);
  const step = max / axisSteps;
  const axisValues = Array.from({ length: axisSteps + 1 }, (_, i) => Math.round(step * i));

  return (
    <View>
      <View style={styles.rows}>
        {rows.map((r, idx) => (
          <View key={r.label || idx} style={styles.row}>
            <Text style={styles.rowLabel} numberOfLines={1}>{r.label}</Text>
            <View style={styles.track}>
              <View
                style={[
                  styles.fill,
                  { width: `${Math.min((r.value / max) * 100, 100)}%`, backgroundColor: r.color },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
      <View style={styles.axisRow}>
        {axisValues.map((v, index) => (
          <Text key={`axis-tick-${index}`} style={styles.axisLabel} numberOfLines={1}>
            {formatCompactTick(v)}
          </Text>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  rows: {
    gap: spacing.lg,
    marginBottom: spacing.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minWidth: 0,
  },
  rowLabel: {
    width: 74,
    flexShrink: 0,
    fontFamily: fonts.mono,
    fontSize: 11.5,
    color: colors.inkSoft,
    textAlign: 'right',
  },
  track: {
    flex: 1,
    minWidth: 0,
    height: 30,
    backgroundColor: colors.canvas,
  },
  fill: {
    height: '100%',
  },
  axisRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginLeft: 74 + 8,
    gap: 4,
    minWidth: 0,
  },
  axisLabel: {
    fontFamily: fonts.mono,
    fontSize: 10,
    color: colors.inkFaint,
    minWidth: 0,
    flexShrink: 1,
  },
});
