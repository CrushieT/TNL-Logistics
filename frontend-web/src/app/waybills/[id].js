import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import AppShell from '../../components/layout/AppShell';
import Button from '../../components/common/Button';
import Card from '../../components/common/Card';
import StatusBadge from '../../components/common/StatusBadge';
import ExceptionAction from '../../components/common/ExceptionAction';
import apiClient from '../../services/api/client';
import { subscribeRealtimeEvents } from '../../services/api/sseClient';
import { getWaybillByNumber, WaybillManifestCard } from '../../features/waybills';
import { getCompanyBranding } from '../../features/settings/services/settingsApi';
import {
  buildWaybillPrintHtml,
  getRenderedWaybillLogoUri,
  WAYBILL_LOGO_BASE64,
  WAYBILL_PRINT_COPY_COUNT,
} from '../../features/waybills/services/waybillPrint.mjs';
import { colors, fonts, spacing, radius } from '../../theme';
import { clearSectionRoute } from '../../services/navigation/navigationState.mjs';

export default function WaybillDetailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const waybillId = Array.isArray(params.id) ? params.id[0] : params.id;
  const [manifest, setManifest] = useState(null);
  const [reconciliationHistory, setReconciliationHistory] = useState([]);
  const [branding, setBranding] = useState(null);
  const [showPrices, setShowPrices] = useState(true);
  const [state, setState] = useState('loading');
  const requestRef = useRef({ version: 0, waybillId });
  requestRef.current.waybillId = waybillId;

  const loadManifest = useCallback(async (showSpinner = true) => {
    const requestVersion = ++requestRef.current.version;
    const isCurrentRequest = () => requestRef.current.version === requestVersion
      && requestRef.current.waybillId === waybillId;
    if (!waybillId) {
      if (isCurrentRequest()) setState('notFound');
      return null;
    }
    if (showSpinner === true && isCurrentRequest()) setState('loading');
    try {
      const [result, brandingResult] = await Promise.all([
        getWaybillByNumber(waybillId),
        getCompanyBranding().catch(() => null),
      ]);
      const { data: history } = await apiClient.get(`/waybills/${encodeURIComponent(waybillId)}/reconciliation-history`);
      if (!isCurrentRequest()) return null;
      setManifest(result);
      setReconciliationHistory(history);
      if (brandingResult) setBranding(brandingResult);
      setState('ready');
      return result;
    } catch (error) {
      if (!isCurrentRequest()) return null;
      const message = error?.response?.data?.message || '';
      const isNotFound = error?.response?.status === 404 || /waybill not found/i.test(message);
      if (showSpinner === false) {
        setState(currentState => currentState === 'loading' ? (isNotFound ? 'notFound' : 'error') : currentState);
        return null;
      }
      setManifest(null);
      setState(isNotFound ? 'notFound' : 'error');
      return null;
    }
  }, [waybillId]);

  useEffect(() => {
    loadManifest();


  return () => { requestRef.current.version += 1; };
  }, [loadManifest]);

  useEffect(() => subscribeRealtimeEvents((event) => {
    const matchesWaybill = Boolean(waybillId && event.data?.waybillId && event.data.waybillId === waybillId);
    const matchesShipment = Boolean(manifest?.shipmentId && event.data?.shipmentId && event.data.shipmentId === manifest.shipmentId);
    if (matchesWaybill || matchesShipment) loadManifest(false);
  }), [loadManifest, waybillId, manifest?.shipmentId]);

  const hasPreviousManifest = Boolean(manifest && manifest.waybillId !== waybillId);

  const printManifest = () => {
    if (!manifest || typeof document === 'undefined') return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const printDocument = frame.contentDocument;
    printDocument.open();
    const renderedLogo = getRenderedWaybillLogoUri(document);
    const logoUri = (renderedLogo && renderedLogo.startsWith('data:')) ? renderedLogo : WAYBILL_LOGO_BASE64;
    printDocument.write(buildWaybillPrintHtml(manifest, logoUri, branding, WAYBILL_PRINT_COPY_COUNT, { showPrices }));
    printDocument.close();
    setTimeout(() => {
      frame.contentWindow.focus();
      frame.contentWindow.print();
      setTimeout(() => frame.remove(), 60000);
    }, 300);
  };

  const handleBackToWaybills = () => {
    clearSectionRoute('/waybills');
    router.push('/waybills');
  };

  return (
    <AppShell>
      <Pressable accessibilityRole="link" onPress={handleBackToWaybills}>
        <Text style={styles.backLink}>Back to Waybills</Text>
      </Pressable>

      {state === 'loading' || (state === 'ready' && hasPreviousManifest) ? (
        <View style={styles.stateContainer}>
          <ActivityIndicator color={colors.ink} size="large" />
          <Text style={styles.stateText}>Loading waybill {waybillId || ''}...</Text>
        </View>
      ) : state === 'notFound' ? (
        <Card>
          <View style={styles.messageCard}>
            <Text style={styles.messageTitle}>Waybill not found</Text>
            <Text style={styles.stateText}>No manifest exists for {waybillId || 'this reference'}.</Text>
            <Button label="Retry" variant="secondary" onPress={loadManifest} style={styles.retryButton} />
          </View>
        </Card>
      ) : state === 'error' ? (
        <Card>
          <View style={styles.messageCard}>
            <Text style={styles.messageTitle}>Could not load this waybill</Text>
            <Text style={styles.stateText}>Check the connection and try again.</Text>
            <Button label="Retry" variant="secondary" onPress={loadManifest} style={styles.retryButton} />
          </View>
        </Card>
      ) : (
        <>
          <View style={styles.headerRow}>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>WAYBILL {manifest.waybillId}</Text>
              <Text style={styles.title}>{manifest.shipmentId}</Text>
              <Text style={styles.subtitle}>Printable manifest for {manifest.recipientName || 'recipient'}</Text>
            </View>
            <View style={styles.headerActions}>
              <StatusBadge value={manifest.statusLabel || manifest.status} kind="waybill" />
              <View style={styles.priceModeGroup} accessibilityRole="radiogroup" accessibilityLabel="Waybill price visibility">
                <Pressable
                  onPress={() => setShowPrices(true)}
                  style={[styles.priceModeBtn, showPrices && styles.priceModeBtnActive]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: showPrices }}
                >
                  <Text style={[styles.priceModeText, showPrices && styles.priceModeTextActive]}>With Price</Text>
                </Pressable>
                <Pressable
                  onPress={() => setShowPrices(false)}
                  style={[styles.priceModeBtn, !showPrices && styles.priceModeBtnActive]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: !showPrices }}
                >
                  <Text style={[styles.priceModeText, !showPrices && styles.priceModeTextActive]}>No Price</Text>
                </Pressable>
              </View>
              <Button label="Print two A4 copies" onPress={printManifest} />
              <ExceptionAction label="Close as All Lost" record={manifest}
                isAvailable={manifest.status !== 'SIGNED_COMPLETED' && manifest.lostCount > 0
                  && manifest.lostCount === manifest.totalQuantity}
                endpoint={`/waybills/${encodeURIComponent(waybillId)}/close-all-lost`}
                onRefresh={async () => {
                  const record = await loadManifest(false);
                  if (!record) throw new Error('Could not refresh this waybill');
                  return record;
                }} />
            </View>
          </View>
          <View style={styles.reconciliationSummary}>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>DELIVERED</Text>
              <Text style={styles.summaryValue}>{manifest.deliveredCount ?? 0}</Text>
            </View>
            <View style={[styles.summaryItem, manifest.lostCount > 0 && styles.lostSummaryItem]}>
              <Text style={[styles.summaryLabel, manifest.lostCount > 0 && styles.lostSummaryText]}>LOST</Text>
              <Text style={[styles.summaryValue, manifest.lostCount > 0 && styles.lostSummaryText]}>{manifest.lostCount ?? 0}</Text>
            </View>
            <View style={styles.summaryItem}>
              <Text style={styles.summaryLabel}>REMAINING</Text>
              <Text style={styles.summaryValue}>{manifest.remainingCount ?? 0}</Text>
            </View>
          </View>
          <WaybillManifestCard manifest={manifest} companyBranding={branding} showPrices={showPrices} />
          {reconciliationHistory.length > 0 && <Card title="RECONCILIATION HISTORY" style={styles.historyCard}>
            {reconciliationHistory.map((event) => <View key={event.eventId}
              style={[styles.historyEvent, event.outcome !== 'ALL_DELIVERED' && styles.lossHistoryEvent]}>
              <View style={styles.historyHeader}>
                <Text style={[styles.historyTitle, event.outcome !== 'ALL_DELIVERED' && styles.lossHistoryTitle]}>
                  {event.action === 'REOPENED' ? 'WAYBILL REOPENED'
                    : event.outcome === 'ALL_LOST' ? 'CLOSED AS ALL LOST'
                      : event.outcome === 'WITH_LOSS' ? 'CLOSED WITH LOSS' : 'ALL DELIVERED'}
                </Text>
                <Text style={styles.historyTime}>{new Date(event.occurredAt).toLocaleString()}</Text>
              </View>
              <Text style={styles.historyMeta}>By {event.actorId} | Previous custody: {event.custodyState}</Text>
              {event.signedBy && <Text style={styles.historyMeta}>Signed by {event.signedBy}</Text>}
              {event.reason && <Text style={styles.historyReason}>{event.reason}</Text>}
            </View>)}
          </Card>}
        </>
      )}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  reconciliationSummary: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginBottom: spacing.lg },
  summaryItem: { flex: 1, minWidth: 120, backgroundColor: colors.surface, borderWidth: 1,
    borderColor: colors.border, padding: spacing.md, gap: spacing.xs },
  lostSummaryItem: { backgroundColor: colors.dangerSoft, borderColor: colors.danger },
  summaryLabel: { fontFamily: fonts.sans, fontSize: 10, fontWeight: '800', letterSpacing: 0.8, color: colors.inkFaint },
  summaryValue: { fontFamily: fonts.mono, fontSize: 22, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'], minWidth: 0 },
  lostSummaryText: { color: colors.danger },
  historyCard: { marginTop: spacing.lg },
  historyEvent: { borderLeftWidth: 3, borderLeftColor: colors.success, backgroundColor: colors.canvas,
    padding: spacing.md, marginBottom: spacing.sm, gap: spacing.xs },
  lossHistoryEvent: { borderLeftColor: colors.danger },
  historyHeader: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm },
  historyTitle: { fontFamily: fonts.sans, fontSize: 10.5, fontWeight: '800', color: colors.success, letterSpacing: 0.7 },
  lossHistoryTitle: { color: colors.danger },
  historyTime: { fontFamily: fonts.mono, fontSize: 10.5, color: colors.inkFaint },
  historyMeta: { fontFamily: fonts.mono, fontSize: 11, color: colors.inkSoft },
  historyReason: { fontFamily: fonts.sans, fontSize: 13, color: colors.ink },
  backLink: {
    fontFamily: fonts.mono,
    fontSize: 12,
    color: colors.inkFaint,
    marginBottom: spacing.md,
  },
  stateContainer: {
    paddingVertical: 80,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
  },
  stateText: { fontFamily: fonts.sans, fontSize: 13, color: colors.inkSoft },
  messageCard: { alignItems: 'flex-start', gap: spacing.sm, padding: spacing.lg },
  messageTitle: { fontFamily: fonts.sans, fontSize: 17, fontWeight: '700', color: colors.ink },
  retryButton: { marginTop: spacing.xs },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    flexWrap: 'wrap',
    gap: spacing.lg,
    marginBottom: spacing.xl,
  },
  headerCopy: { flex: 1, minWidth: 220, gap: 3 },
  eyebrow: {
    fontFamily: fonts.mono,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.8,
    color: colors.inkFaint,
  },
  title: { fontFamily: fonts.sans, fontSize: 25, fontWeight: '800', color: colors.ink },
  subtitle: { fontFamily: fonts.sans, fontSize: 13, color: colors.inkSoft },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  priceModeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#E8E6DC',
    borderWidth: 1,
    borderColor: '#C8C5B9',
    borderRadius: radius.sm,
    padding: 3,
    gap: 2,
  },
  priceModeBtn: {
    minWidth: 88,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.sm - 1,
    borderWidth: 1,
    borderColor: 'transparent',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  priceModeBtnActive: {
    backgroundColor: colors.surface,
    borderColor: '#8A897F',
  },
  priceModeText: {
    fontFamily: fonts.sans,
    fontSize: 12.5,
    fontWeight: '600',
    color: colors.inkSoft,
  },
  priceModeTextActive: {
    color: colors.ink,
    fontWeight: '700',
  },
});
