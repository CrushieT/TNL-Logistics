import React from 'react';
import {
  StyleSheet,
  View,
  Text,
  Modal,
  ScrollView,
  Pressable,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { colors } from '../../theme';
import { QRCodeGenerator } from './QRCodeGenerator';
import { PressableScale } from './PressableScale';
import { usePrinter } from '../../features/printer/context/PrinterContext';
import { prepareVerifiedLabelPrint } from '../../features/printer/services/escposFormatter';
import { resolveCurrentLabelBranding } from '../../features/printer/services/thermalLabelData';
import { generateQRMatrix, generateQRSvgPath } from '../../utils/qr';
import * as Print from 'expo-print';
import * as Crypto from 'expo-crypto';

export function ThermalLabelPreviewModal({
  visible,
  labelData,
  labels,
  isReprint = false,
  onClose,
  onPrintDirect,
  onAuditComplete,
}) {
  const router = useRouter();
  const {
    isConnected,
    connectedDevice,
    isPrinting: isPrinterPrinting,
    isConnecting,
    confirmSystemPrint,
    assertCanRecordPrintAudit,
    fetchBranding,
  } = usePrinter();
  const [localBranding, setLocalBranding] = React.useState(null);
  const [brandingLoading, setBrandingLoading] = React.useState(false);
  const [brandingError, setBrandingError] = React.useState(null);
  const [currentIndex, setCurrentIndex] = React.useState(0);
  const [pendingConfirmation, setPendingConfirmation] = React.useState(null);
  const [confirmationNotice, setConfirmationNotice] = React.useState(null);
  const [isDirectPrinting, setIsDirectPrinting] = React.useState(false);
  const activeSystemPrintRef = React.useRef(null);
  const directPrintInFlightRef = React.useRef(false);

  React.useEffect(() => {
    if (visible) {
      let mounted = true;
      setLocalBranding(null);
      setBrandingLoading(true);
      setBrandingError(null);
      resolveCurrentLabelBranding(fetchBranding)
        .then((data) => {
          if (mounted) {
            setLocalBranding(data);
            setBrandingLoading(false);
          }
        })
        .catch((err) => {
          if (mounted) {
            setLocalBranding(null);
            setBrandingLoading(false);
            setBrandingError(err?.message || 'Unable to retrieve company branding for label printing.');
          }
        });
      return () => {
        mounted = false;
        activeSystemPrintRef.current = null;
      };
    }
  }, [visible, fetchBranding]);

  const branding = localBranding;
  const isBrandingReady = Boolean(branding?.companyName) && !brandingLoading && !brandingError;
  const brandTitle = isBrandingReady
    ? branding.companyName.toUpperCase()
    : brandingLoading
    ? 'LOADING BRANDING...'
    : 'BRANDING UNAVAILABLE';

  const labelsList = labels && labels.length > 0 ? labels : labelData ? [labelData] : [];
  const currentLabel = labelsList[currentIndex] || labelsList[0] || null;

  React.useEffect(() => {
    if (visible) {
      setCurrentIndex(0);
      setPendingConfirmation(null);
      setConfirmationNotice(null);
      setIsDirectPrinting(false);
      directPrintInFlightRef.current = false;
    }
  }, [visible]);

  if (!visible || !currentLabel) return null;

  const handleSystemPrint = async () => {
    if (!isBrandingReady) {
      setConfirmationNotice('Cannot print: Company branding could not be verified.');
      return;
    }
    if (activeSystemPrintRef.current) return;
    const printAttempt = {};
    activeSystemPrintRef.current = printAttempt;
    setBrandingLoading(true);
    try {
      await assertCanRecordPrintAudit();
      let verifiedPrint;
      try {
        verifiedPrint = await prepareVerifiedLabelPrint(labelsList, fetchBranding);
      } catch (error) {
        if (activeSystemPrintRef.current === printAttempt) {
          setLocalBranding(null);
          setBrandingError(error?.message || 'Unable to verify company branding.');
        }
        throw error;
      }
      if (activeSystemPrintRef.current !== printAttempt) return;
      const { html, branding: currentBranding } = verifiedPrint;
      setLocalBranding(currentBranding);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        const printWindow = window.open('', '_blank');
        if (printWindow) {
          printWindow.document.write(html);
          printWindow.document.close();
          printWindow.focus();
          setTimeout(() => {
            printWindow.print();
          }, 250);
        } else {
          window.print();
        }
      } else {
        // Native iOS & Android: invoke OS print spooler & Save as PDF in Landscape
        await Print.printAsync({
          html,
          orientation: 'landscape',
          width: 425, // 150mm at 72 PPI
          height: 283, // 100mm at 72 PPI
        });
      }
      if (activeSystemPrintRef.current !== printAttempt) return;
      setPendingConfirmation({
        printJobId: Crypto.randomUUID(),
        shipmentId: labelsList[0].shipmentId,
        trackingIds: labelsList.map((label) => label.trackingId),
      });
    } catch (err) {
      if (activeSystemPrintRef.current === printAttempt) {
        setConfirmationNotice(err?.message || 'System print failed.');
      }
    } finally {
      if (activeSystemPrintRef.current === printAttempt) {
        activeSystemPrintRef.current = null;
        setBrandingLoading(false);
      }
    }
  };

  const handlePrintedSuccessfully = async () => {
    const auditStatus = await confirmSystemPrint(pendingConfirmation);
    setPendingConfirmation(null);
    onAuditComplete?.(auditStatus);
    if (auditStatus === 'SYNCED') {
      onClose();
    } else {
      setConfirmationNotice('Labels were printed, but the audit is pending. Retry it from Printer Setup without printing again.');
    }
  };

  const handleSavedAsPdf = () => {
    setPendingConfirmation(null);
    setConfirmationNotice('Saved as PDF. Parcel label status remains NOT_PRINTED.');
  };

  const handleCancelled = () => {
    setPendingConfirmation(null);
    setConfirmationNotice('No print audit was recorded.');
  };

  const handleConfigurePrinter = () => {
    if (isDirectPrinting) return;
    onClose();
    router.push('/(main)/printer');
  };

  const handleDirectPrintPress = async () => {
    if (
      directPrintInFlightRef.current
      || !isBrandingReady
      || isDirectPrinting
      || isPrinterPrinting
      || isConnecting
      || typeof onPrintDirect !== 'function'
    ) {
      return;
    }
    directPrintInFlightRef.current = true;
    setIsDirectPrinting(true);
    try {
      await onPrintDirect();
    } finally {
      directPrintInFlightRef.current = false;
      setIsDirectPrinting(false);
    }
  };

  const isThermalActionDisabled = !isBrandingReady || isDirectPrinting || isPrinterPrinting || isConnecting;
  const isDismissDisabled = isDirectPrinting || brandingLoading;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={isDismissDisabled ? () => {} : onClose}>
      <View style={styles.backdrop}>
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.dialogContainer}>
            <View style={styles.dialogHeader}>
              <View>
                <Text style={styles.dialogEyebrow}>LABEL PREVIEW</Text>
                <Text style={styles.dialogTitle}>
                  {labelsList.length > 1
                    ? `${labelsList.length} Shipping Labels`
                    : 'Shipping Label'}
                </Text>
              </View>
              <Pressable
                onPress={isDismissDisabled ? undefined : onClose}
                disabled={isDismissDisabled}
                style={[styles.closeBtn, isDismissDisabled && { opacity: 0.4 }]}
                accessibilityLabel="Close preview"
              >
                <Text style={styles.closeBtnText}>X</Text>
              </Pressable>
            </View>

            {/* Multi-unit pagination switcher */}
            {labelsList.length > 1 ? (
              <View style={styles.carouselBar}>
                <Pressable
                  accessibilityLabel="Previous label"
                  disabled={currentIndex === 0}
                  onPress={() => setCurrentIndex((idx) => Math.max(0, idx - 1))}
                  style={[styles.carouselBtn, currentIndex === 0 && styles.carouselBtnDisabled]}
                >
                  <Text
                    style={[
                      styles.carouselBtnText,
                      currentIndex === 0 && styles.carouselBtnTextDisabled,
                    ]}
                  >
                    {'<'}
                  </Text>
                </Pressable>

                <View style={styles.carouselInfo}>
                  <Text style={styles.carouselUnitText}>
                    UNIT {currentIndex + 1} OF {labelsList.length}
                  </Text>
                  <Text style={styles.carouselTrackingText}>
                    {currentLabel.trackingId}
                  </Text>
                </View>

                <Pressable
                  accessibilityLabel="Next label"
                  disabled={currentIndex === labelsList.length - 1}
                  onPress={() => setCurrentIndex((idx) => Math.min(labelsList.length - 1, idx + 1))}
                  style={[
                    styles.carouselBtn,
                    currentIndex === labelsList.length - 1 && styles.carouselBtnDisabled,
                  ]}
                >
                  <Text
                    style={[
                      styles.carouselBtnText,
                      currentIndex === labelsList.length - 1 && styles.carouselBtnTextDisabled,
                    ]}
                  >
                    {'>'}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {/* Label Card faithfully reproducing prototype qr print.png */}
            <View style={styles.labelCard}>
              {/* Header */}
              <View style={styles.labelHeader}>
                <View style={styles.brandGroup}>
                  <Text style={styles.brandTitle} numberOfLines={1} ellipsizeMode="tail">
                    {brandTitle}
                  </Text>
                </View>
                <View style={styles.pkgGroup}>
                  <View style={styles.pkgPill}>
                    <Text style={styles.pkgPillText} numberOfLines={1}>
                      PKG {currentLabel.packageIndex} / {currentLabel.packageCount}
                    </Text>
                  </View>
                  <Text style={styles.scanText}>SCAN TO TRACK</Text>
                </View>
              </View>

              {/* Solid divider */}
              <View style={styles.solidDivider} />

              {/* Body: QR on left, metadata on right */}
              <View style={styles.labelBody}>
                <View style={styles.qrContainer}>
                  <QRCodeGenerator value={currentLabel.trackingId} size={110} />
                </View>

                <View style={styles.metaContainer}>
                  <Text style={styles.recipientNameText} numberOfLines={2}>
                    {currentLabel.recipientName}
                  </Text>
                  <Text style={styles.trackingIdText} selectable>
                    {currentLabel.trackingId}
                  </Text>
                  {currentLabel.contactNumber ? (
                    <Text style={styles.recipientContactText}>{currentLabel.contactNumber}</Text>
                  ) : null}
                  {currentLabel.address ? (
                    <Text style={styles.recipientAddressText} numberOfLines={2}>
                      {currentLabel.address}
                    </Text>
                  ) : null}
                  {currentLabel.route ? <Text style={styles.destinationHubText}>{currentLabel.route}</Text> : null}
                </View>
              </View>

              {/* Dashed divider */}
              <View style={styles.dashedDivider} />

              {/* Footer: Metadata */}
              <View style={styles.labelFooter}>
                <View style={[styles.footerRow, styles.contentsRow]}>
                  <Text style={[styles.footerItem, styles.contentsField]}>
                    <Text style={styles.footerLabel}>Notes: </Text>
                    {currentLabel.contents}
                  </Text>
                </View>
                <View style={[styles.footerRow, styles.contentsRow]}>
                  <Text style={[styles.footerItem, styles.shipmentField]}>
                    <Text style={styles.footerLabel}>Shipment: </Text>
                    {currentLabel.shipmentId}
                  </Text>
                </View>
              </View>
            </View>

            {/* Hardware Status Banner */}
            <View style={styles.hardwareBar}>
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: isConnected ? colors.success : colors.danger },
                ]}
              />
              <Text style={styles.hardwareText}>
                {isConnected
                  ? `Printer Ready: ${connectedDevice?.name || 'Thermal Printer'}`
                  : 'Thermal printer not connected'}
              </Text>
            </View>

            {brandingError ? <Text style={[styles.confirmationNotice, { color: colors.danger, fontWeight: '700' }]}>{brandingError}</Text> : null}
            {confirmationNotice ? <Text style={styles.confirmationNotice}>{confirmationNotice}</Text> : null}

            {pendingConfirmation ? (
              <View style={styles.confirmationPanel}>
                <Text style={styles.confirmationTitle}>Confirm Label Printing</Text>
                <Text style={styles.confirmationText}>Did your labels print successfully on paper?</Text>
                <PressableScale contentStyle={styles.primaryBtn} onPress={handlePrintedSuccessfully}>
                  <Text style={styles.primaryBtnText}>Printed Successfully</Text>
                </PressableScale>
                <PressableScale contentStyle={styles.secondaryBtn} onPress={handleSavedAsPdf}>
                  <Text style={styles.secondaryBtnText}>Saved as PDF Only</Text>
                </PressableScale>
                <PressableScale contentStyle={styles.secondaryBtn} onPress={handleCancelled}>
                  <Text style={styles.secondaryBtnText}>Cancelled / Failed</Text>
                </PressableScale>
              </View>
            ) : null}

            {isReprint && !pendingConfirmation ? (
              <Text style={styles.reprintNotice}>
                Already printed — reprinting will log a reprint audit.
              </Text>
            ) : null}

            {/* Action Buttons */}
            {!pendingConfirmation ? (
              <View style={styles.actionStack}>
                {isConnected ? (
                  <PressableScale
                    disabled={isThermalActionDisabled}
                    style={[isThermalActionDisabled && { opacity: 0.5 }]}
                    contentStyle={styles.primaryBtn}
                    onPress={isThermalActionDisabled ? undefined : handleDirectPrintPress}
                  >
                    <Text style={styles.primaryBtnText}>
                      {isDirectPrinting || isPrinterPrinting
                        ? 'Printing...'
                        : brandingLoading
                        ? 'Loading...'
                        : labelsList.length > 1
                        ? `${isReprint ? 'Reprint' : 'Print'} ${labelsList.length} Labels`
                        : isReprint
                        ? 'Reprint Label'
                        : 'Print Label'}
                    </Text>
                  </PressableScale>
                ) : (
                  <PressableScale
                    disabled={isDirectPrinting}
                    contentStyle={styles.primaryBtn}
                    onPress={handleConfigurePrinter}
                  >
                    <Text style={styles.primaryBtnText}>Setup Printer</Text>
                  </PressableScale>
                )}

                <View style={styles.secondaryActionRow}>
                  <PressableScale
                    disabled={isDismissDisabled}
                    style={[styles.actionBtnWrapper, isDismissDisabled && { opacity: 0.5 }]}
                    contentStyle={styles.cancelBtn}
                    onPress={isDismissDisabled ? undefined : onClose}
                  >
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </PressableScale>

                  <PressableScale
                    disabled={!isBrandingReady || isDirectPrinting}
                    style={[styles.actionBtnWrapper, (!isBrandingReady || isDirectPrinting) && { opacity: 0.5 }]}
                    contentStyle={styles.secondaryActionBtn}
                    onPress={isBrandingReady && !isDirectPrinting ? handleSystemPrint : undefined}
                  >
                    <Text style={styles.secondaryBtnText}>System / PDF</Text>
                  </PressableScale>
                </View>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollView: {
    width: '100%',
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 24,
    paddingHorizontal: 16,
  },
  dialogContainer: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
    marginHorizontal: 'auto',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 8,
  },
  dialogHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  dialogEyebrow: {
    fontSize: 10.5,
    fontFamily: 'monospace',
    fontWeight: '700',
    letterSpacing: 1.2,
    color: colors.inkFaint,
  },
  dialogTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 16,
    backgroundColor: colors.canvas,
  },
  closeBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  carouselBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.canvas,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginBottom: 12,
  },
  carouselBtn: {
    width: 32,
    height: 32,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  carouselBtnDisabled: {
    opacity: 0.35,
    borderColor: colors.border,
  },
  carouselBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.ink,
  },
  carouselBtnTextDisabled: {
    color: colors.inkFaint,
  },
  carouselInfo: {
    alignItems: 'center',
  },
  carouselUnitText: {
    fontSize: 11,
    fontFamily: 'monospace',
    fontWeight: '800',
    letterSpacing: 0.6,
    color: colors.ink,
  },
  carouselTrackingText: {
    fontSize: 10,
    fontFamily: 'monospace',
    color: colors.inkSoft,
    marginTop: 1,
  },
  labelCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#000000',
    borderRadius: 4,
    padding: 14,
  },
  labelHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brandGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginRight: 10,
    minWidth: 0,
  },
  brandTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.5,
    color: '#000000',
    fontFamily: 'monospace',
  },
  pkgGroup: {
    flexShrink: 0,
    alignItems: 'flex-end',
  },
  pkgPill: {
    backgroundColor: '#000000',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 2,
    alignSelf: 'flex-end',
    flexShrink: 0,
  },
  pkgPillText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
    fontFamily: 'monospace',
    letterSpacing: 0.5,
  },
  scanText: {
    fontSize: 8.5,
    fontFamily: 'monospace',
    color: '#666666',
    marginTop: 2,
    letterSpacing: 0.5,
  },
  solidDivider: {
    height: 1.5,
    backgroundColor: '#000000',
    marginVertical: 10,
  },
  labelBody: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  qrContainer: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    padding: 3,
    backgroundColor: '#FFFFFF',
  },
  metaContainer: {
    flex: 1,
    gap: 2,
  },
  trackingIdText: {
    fontSize: 12.5,
    fontFamily: 'monospace',
    fontWeight: '700',
    color: '#111111',
  },
  recipientNameText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#000000',
    lineHeight: 18,
  },
  recipientContactText: {
    fontSize: 11,
    color: '#4B5563',
  },
  recipientAddressText: {
    fontSize: 10.5,
    color: '#4B5563',
    lineHeight: 14,
  },
  destinationHubText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#000000',
    marginTop: 2,
  },
  dashedDivider: {
    borderTopWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#9CA3AF',
    marginVertical: 10,
  },
  labelFooter: {
    gap: 3,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  footerItem: {
    fontSize: 10,
    color: '#111111',
  },
  contentsRow: {
    alignItems: 'flex-start',
    gap: 16,
  },
  contentsField: {
    flex: 1,
    minWidth: 0,
    ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}),
  },
  shipmentField: {
    flexShrink: 1,
    ...(Platform.OS === 'web' ? { overflowWrap: 'anywhere' } : {}),
  },
  footerLabel: {
    color: '#6B7280',
  },
  hardwareBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: colors.canvas,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 4,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  hardwareText: {
    fontSize: 11.5,
    fontFamily: 'monospace',
    color: colors.inkSoft,
    fontWeight: '500',
  },
  confirmationNotice: {
    marginTop: 10,
    fontSize: 11.5,
    color: colors.inkSoft,
  },
  reprintNotice: {
    marginTop: 10,
    fontSize: 11.5,
    color: colors.inkSoft,
    fontWeight: '600',
  },
  confirmationPanel: {
    marginTop: 16,
    gap: 8,
    padding: 12,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  confirmationTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: colors.ink,
  },
  confirmationText: {
    fontSize: 12,
    color: colors.inkSoft,
    marginBottom: 4,
  },
  actionStack: {
    gap: 8,
    marginTop: 16,
  },
  secondaryActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  actionBtnWrapper: {
    flex: 1,
  },
  primaryBtn: {
    backgroundColor: colors.black,
    height: 44,
    borderRadius: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  cancelBtn: {
    backgroundColor: colors.canvas,
    borderWidth: 1,
    borderColor: colors.border,
    height: 40,
    borderRadius: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtnText: {
    color: colors.inkSoft,
    fontSize: 12.5,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    height: 40,
    borderRadius: 4,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.surface,
  },
  secondaryBtn: {
    borderWidth: 1,
    borderColor: colors.borderStrong,
    height: 44,
    borderRadius: 4,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  secondaryBtnText: {
    color: colors.ink,
    fontSize: 12.5,
    fontWeight: '600',
  },
});
