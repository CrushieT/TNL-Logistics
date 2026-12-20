import React, { useEffect } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Modal,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { usePrinter } from '../context/PrinterContext';
import { colors, radius, spacing } from '../../../theme';

/**
 * Global non-dismissible overlay shown while Bluetooth thermal labels are
 * transmitting so staff cannot navigate back, switch screens, or double-print.
 */
export function ThermalPrintProgressModal() {
  const { isPrinting, printProgress } = usePrinter();

  useEffect(() => {
    if (!isPrinting) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [isPrinting]);

  if (!isPrinting) return null;

  const total = printProgress?.total || 0;
  const current = printProgress?.current || 0;
  const trackingId = printProgress?.trackingId || null;
  const progressPercent = total > 1 ? Math.min(100, Math.round((current / total) * 100)) : 0;

  return (
    <Modal
      visible={isPrinting}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <ActivityIndicator size="large" color={colors.ink} style={styles.spinner} />
          <Text style={styles.title}>
            {total === 1 ? 'Printing Label' : 'Printing Labels'}
          </Text>
          <Text style={styles.statusText}>
            {current > 0 && total > 0
              ? `Sending label ${current} of ${total}`
              : 'Preparing printer...'}
          </Text>
          {trackingId ? (
            <Text style={styles.trackingId}>{trackingId}</Text>
          ) : null}
          {total > 1 ? (
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${progressPercent}%` }]} />
            </View>
          ) : null}
          <Text style={styles.notice}>
            Please wait until all stickers finish printing. Do not close the app or turn off the printer.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    padding: spacing.xl,
    alignItems: 'center',
  },
  spinner: {
    marginBottom: spacing.md,
  },
  title: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.ink,
    marginBottom: 6,
  },
  statusText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 4,
  },
  trackingId: {
    fontFamily: 'monospace',
    fontSize: 12,
    fontWeight: '700',
    color: colors.inkSoft,
    marginBottom: spacing.sm,
  },
  progressTrack: {
    width: '100%',
    height: 8,
    backgroundColor: colors.surfaceMuted || '#E5E7EB',
    borderRadius: 4,
    overflow: 'hidden',
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent || '#D97706',
  },
  notice: {
    fontSize: 12,
    color: colors.inkSoft,
    textAlign: 'center',
    lineHeight: 17,
    marginTop: spacing.xs,
  },
});
