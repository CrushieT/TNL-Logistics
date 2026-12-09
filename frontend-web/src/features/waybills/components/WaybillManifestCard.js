import React, { useState, useEffect, useMemo } from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import QRCodeGenerator from '../../../components/common/QRCodeGenerator';
import { colors, fonts, spacing, radius } from '../../../theme';
import { getCompanyBranding } from '../../settings/services/settingsApi';
import {
  formatPesoAmount,
  formatVolumeCm3,
  getWaybillQrPayload,
  groupParcelsByBillableWeight,
  paginateGroups,
  WAYBILL_ITEMS_PER_PAGE,
} from '../services/waybillPrint.mjs';

/**
 * Waybill Manifest Card component strictly matching prototype waybills page.png
 */
export default function WaybillManifestCard({ manifest, selectedHauler, companyBranding = null, showPrices = true }) {
  const [branding, setBranding] = useState(companyBranding || null);
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    if (companyBranding) {
      setBranding(companyBranding);
      return;
    }
    let mounted = true;
    getCompanyBranding()
      .then((res) => {
        if (mounted && res) setBranding(res);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [companyBranding]);

  if (!manifest) {
    return (
      <View style={styles.emptyCard}>
        <Text style={styles.emptyText}>No waybill manifest loaded.</Text>
      </View>
    );
  }

  const {
    waybillId,
    shipmentId,
    clientName,
    clientAddress,
    recipientName,
    recipientAddress,
    destinationHub,
    haulerName,
    vehiclePlate,
    description,
    totalQuantity = 1,
    parcels = [],
    generatedDate,
    signedBy,
    signedDate,
    releasedByAdminName,
  } = manifest;

  const displayDocNumber = waybillId ? `${waybillId} | ${shipmentId}` : shipmentId;
  const returnQrPayload = waybillId ? getWaybillQrPayload(waybillId) : null;

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const displayDocDate = generatedDate && generatedDate !== '-' ? generatedDate : todayFormatted;

  const brandName = (branding?.companyName || 'TC & CT INTEGRATED LOGISTICS').toUpperCase();
  const brandAddress = branding?.companyAddress || 'Manila Central Hub';
  const brandContact = branding?.companyContact || '0917-555-0000';
  const brandEmail = branding?.billingEmail || 'billing@tcct.ph';
  const brandSubtext = `${brandAddress} | ${brandContact} | ${brandEmail}`;

  const isCompleted = manifest.status === 'SIGNED_COMPLETED' || manifest.statusLabel === 'Signed / Completed';

  const divisor = manifest.appliedVolumetricDivisor ?? 5000;
  const grouped = useMemo(
    () => groupParcelsByBillableWeight(parcels, totalQuantity, divisor, manifest.appliedRatePerKilo),
    [parcels, totalQuantity, divisor, manifest.appliedRatePerKilo]
  );
  const displayTotalVolumeCm3 = grouped.totalVolumeCm3 > 0
    ? grouped.totalVolumeCm3
    : (manifest.totalVolumeCbm != null && Number(manifest.totalVolumeCbm) > 0
      ? Number(manifest.totalVolumeCbm) * 1000000
      : 0);
  const paginatedPages = useMemo(() => paginateGroups(grouped.rows), [grouped.rows]);
  const totalPages = paginatedPages.length;

  return (
    <View style={styles.container}>
      {paginatedPages.map((pageItems, pageIndex) => {
        const pageNumber = pageIndex + 1;
        const isLastPage = pageIndex === totalPages - 1;

        return (
          <View
            key={`waybill-page-${pageIndex}`}
            style={[
              styles.manifestCard,
              totalPages > 1 && styles.stackedPaper,
            ]}
            id={pageIndex === 0 ? 'printable-waybill-manifest' : `printable-waybill-manifest-${pageIndex}`}
            nativeID={pageIndex === 0 ? 'printable-waybill-manifest' : `printable-waybill-manifest-${pageIndex}`}
          >
            {/* Top-Centered Letterhead Brand Header */}
            <View style={styles.letterheadBlock}>
              {logoFailed ? (
                <View style={styles.logoFallback}>
                  <Text style={styles.logoFallbackText}>LOGISTICS</Text>
                </View>
              ) : (
                <View style={styles.letterheadLogoWrap}>
                  <Image
                    source={require('../../../../assets/tracking-logo.png')}
                    style={styles.brandLogo}
                    accessibilityLabel={brandName}
                    resizeMode="contain"
                    onError={() => setLogoFailed(true)}
                  />
                </View>
              )}
              <Text style={styles.companyNameCentered}>{brandName}</Text>
              <Text style={styles.companySubtextCentered}>{brandSubtext}</Text>
            </View>

            {/* Hairline Divider below Letterhead */}
            <View style={styles.letterheadDivider} />

            {/* Document Header Row: Waybill Metadata on Far Left, Return QR in Center, Consignee on Far Right */}
            <View style={styles.metaRow}>
              <View style={styles.metaCol}>
                <Text style={styles.documentTitle}>WAYBILL</Text>
                <View style={styles.metaLine}>
                  <Text style={styles.metaLabel}>Waybill No. </Text>
                  <Text style={styles.metaValueMono}>{waybillId || '-'}</Text>
                </View>
                <View style={styles.metaLine}>
                  <Text style={styles.metaLabel}>Shipment No. </Text>
                  <Text style={styles.metaValueMono}>{shipmentId || '-'}</Text>
                </View>
                <View style={styles.metaLine}>
                  <Text style={styles.metaLabel}>Date: </Text>
                  <Text style={styles.metaValue}>{displayDocDate}</Text>
                </View>
              </View>

              {returnQrPayload ? (
                <View
                  style={styles.returnQrCol}
                  accessible
                  accessibilityRole="image"
                  accessibilityLabel={returnQrPayload}
                >
                  <Text style={styles.returnQrLabel}>RETURN CONFIRMATION QR</Text>
                  <QRCodeGenerator value={returnQrPayload} size={88} quietZone={4} />
                </View>
              ) : null}

              <View style={styles.deliveryCol}>
                <Text style={styles.sectionEyebrow}>DELIVER TO / CONSIGNEE</Text>
                <Text style={styles.consigneeName}>{recipientName || '-'}</Text>
                {recipientAddress ? <Text style={styles.consigneeAddress}>{recipientAddress}</Text> : null}
                {manifest.recipientContact ? (
                  <View style={styles.consigneeMetaRow}>
                    <Text style={styles.consigneeMetaText}>
                      <Text style={styles.consigneeMetaLabel}>Contact: </Text>
                      <Text style={styles.consigneeMetaVal}>{manifest.recipientContact}</Text>
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Single Solid Black Divider */}
            <View style={styles.solidDivider} />

            {/* Cargo Tracking Items Dual-Column Grid */}
            <View style={styles.tableContainer}>
              {(() => {
                const midpoint = Math.ceil(pageItems.length / 2);
                const leftColumnItems = pageItems.slice(0, midpoint);
                const rightColumnItems = pageItems.slice(midpoint);

                const renderGroupRow = (group, idx) => (
                  <View key={idx} style={styles.tableRow}>
                    <Text style={[styles.tdCell, styles.monoText, styles.colPkgRange]}>
                      {group.rangeLabel}
                    </Text>
                    <Text style={[styles.tdCell, styles.colBoxes]}>
                      {group.boxes}
                    </Text>
                    <Text style={[styles.tdCell, styles.monoText, styles.colBw]}>
                      {group.billableWeight.toFixed(1)} kg
                    </Text>
                    {showPrices ? (
                      <Text style={[styles.tdCell, styles.monoText, styles.colAmount]}>
                        {formatPesoAmount(group.amount)}
                      </Text>
                    ) : null}
                  </View>
                );

                return (
                  <View style={styles.manifestColumnsContainer}>
                    {/* Left Column */}
                    <View style={styles.manifestColumn}>
                      <View style={styles.tableHeader}>
                        <Text style={[styles.thCell, styles.colPkgRange]}>PACKAGES</Text>
                        <Text style={[styles.thCell, styles.colBoxes]}>BOXES</Text>
                        <Text style={[styles.thCell, styles.colBw]}>BILLABLE WT.</Text>
                        {showPrices ? <Text style={[styles.thCell, styles.colAmount]}>AMOUNT</Text> : null}
                      </View>
                      {leftColumnItems.length > 0 ? (
                        leftColumnItems.map((group, idx) => renderGroupRow(group, idx))
                      ) : (
                        <View style={styles.tableRow}>
                          <Text style={[styles.tdCell, styles.monoText, styles.colPkgRange]}>Package 1 of {totalQuantity}</Text>
                          <Text style={[styles.tdCell, styles.colBoxes]}>{totalQuantity}</Text>
                          <Text style={[styles.tdCell, styles.monoText, styles.colBw]}>2.5 kg</Text>
                          {showPrices ? <Text style={[styles.tdCell, styles.monoText, styles.colAmount]}>—</Text> : null}
                        </View>
                      )}
                    </View>

                    {/* Right Column */}
                    <View style={[styles.manifestColumn, rightColumnItems.length === 0 && styles.hiddenColumn]}>
                      <View style={styles.tableHeader}>
                        <Text style={[styles.thCell, styles.colPkgRange]}>PACKAGES</Text>
                        <Text style={[styles.thCell, styles.colBoxes]}>BOXES</Text>
                        <Text style={[styles.thCell, styles.colBw]}>BILLABLE WT.</Text>
                        {showPrices ? <Text style={[styles.thCell, styles.colAmount]}>AMOUNT</Text> : null}
                      </View>
                      {rightColumnItems.map((group, idx) => renderGroupRow(group, idx))}
                    </View>
                  </View>
                );
              })()}
            </View>

            {/* Non-last page spacer */}
            {!isLastPage && <View style={styles.nonLastPageSpacer} />}

            {/* Final Page Summary and Signatures */}
            {isLastPage && (
              <>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryItem}>
                    <Text style={styles.summaryLabel}>Total Boxes: </Text>
                    <Text style={styles.summaryValue}>{grouped.totalBoxes}</Text>
                  </Text>
                  <Text style={styles.summaryItem}>
                    <Text style={styles.summaryLabel}>Total Volume: </Text>
                    <Text style={styles.summaryValue}>{formatVolumeCm3(displayTotalVolumeCm3)}</Text>
                  </Text>
                  <Text style={styles.summaryItem}>
                    <Text style={styles.summaryLabel}>Total Billable: </Text>
                    <Text style={styles.summaryValue}>{grouped.totalBillable.toFixed(1)} kg</Text>
                  </Text>
                  {showPrices && grouped.appliedRatePerKilo != null ? (
                    <Text style={styles.summaryItem}>
                      <Text style={styles.summaryLabel}>Rate: </Text>
                      <Text style={styles.summaryValue}>{formatPesoAmount(grouped.appliedRatePerKilo)}/kg</Text>
                    </Text>
                  ) : null}
                  {showPrices ? (
                    <Text style={styles.summaryItem}>
                      <Text style={styles.summaryLabel}>Total Amount: </Text>
                      <Text style={[styles.summaryValue, styles.monoText]}>{formatPesoAmount(grouped.totalAmount)}</Text>
                    </Text>
                  ) : null}
                  {grouped.lostCount > 0 ? (
                    <Text style={styles.summaryItem}>
                      <Text style={styles.lostText}>Lost Parcels: </Text>
                      <Text style={styles.lostText}>{grouped.lostCount}</Text>
                    </Text>
                  ) : null}
                  <Text style={styles.summaryItem}>
                    <Text style={styles.summaryLabel}>Truck: </Text>
                    <Text style={styles.summaryValue}>{vehiclePlate || manifest.truckPlate || manifest.plateNumber || '-'}</Text>
                  </Text>
                </View>

                <View style={styles.signaturesRow}>
                  <View style={styles.sigCol}>
                    <Text style={styles.sigEyebrow}>RELEASED BY</Text>
                    <View style={styles.sigLineContainer}>
                      <Text style={styles.sigAdminName}>{releasedByAdminName || 'Hauler Staff'}</Text>
                      <View style={styles.sigLine} />
                    </View>
                    <Text style={styles.sigSubLabel}>Signature</Text>
                  </View>

                  <View style={[styles.sigCol, styles.sigColRight]}>
                    <Text style={styles.sigEyebrow}>CLIENT SIGNATURE AND PRINTED NAME</Text>
                    <View style={styles.sigLineContainer}>
                      {isCompleted && signedBy ? (
                        <Text style={styles.sigAdminName}>{signedBy}</Text>
                      ) : (
                        <View style={styles.sigBlankSpacer} />
                      )}
                      <View style={styles.sigLine} />
                    </View>
                    <View style={styles.sigClientMetaRight}>
                      <Text style={styles.sigMetaLabel}>
                        Date:{' '}
                        <Text style={styles.sigMetaValue}>
                          {isCompleted && signedDate ? signedDate : '_________________'}
                        </Text>
                      </Text>
                    </View>
                  </View>
                </View>
              </>
            )}

            {/* Bottom Footnote on EVERY Sheet */}
            <View style={[styles.pageFootnoteRow, isLastPage && styles.pageFootnoteLast]}>
              <Text style={styles.pageFootnoteText}>
                Waybill {waybillId || shipmentId} | Manifest for {recipientName || 'Consignee'}
              </Text>
              <Text style={styles.pageNumberText}>
                Page {pageNumber} of {totalPages}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    gap: spacing.lg,
  },
  stackedPaper: {
    marginBottom: spacing.lg,
  },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E1DFD5',
    padding: spacing.xxl,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  emptyText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    color: colors.inkFaint,
  },
  manifestCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E1DFD5',
    paddingHorizontal: 36,
    paddingVertical: 32,
    borderRadius: radius.sm,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
  },
  letterheadBlock: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  letterheadLogoWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  brandLogo: {
    width: 150,
    height: 48,
  },
  logoFallback: {
    width: 150,
    height: 48,
    borderWidth: 2,
    borderColor: '#111110',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 3,
  },
  logoFallbackText: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '900',
    color: '#111110',
  },
  companyNameCentered: {
    fontFamily: fonts.sans,
    fontSize: 18,
    fontWeight: '900',
    color: '#111110',
    letterSpacing: 0.8,
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  companySubtextCentered: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkMuted,
    marginTop: 1,
    textAlign: 'center',
  },
  letterheadDivider: {
    borderTopWidth: 1,
    borderTopColor: '#E1DFD5',
    height: 0,
    marginTop: 6,
    marginBottom: 4,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    paddingTop: 4,
    marginTop: 4,
    marginBottom: 4,
  },
  metaCol: {
    flex: 1,
    alignItems: 'flex-start',
    paddingRight: spacing.md,
  },
  deliveryCol: {
    flex: 1,
    alignItems: 'flex-end',
    paddingLeft: spacing.md,
  },
  documentTitle: {
    fontFamily: fonts.sans,
    fontSize: 17,
    fontWeight: '900',
    color: '#111110',
    letterSpacing: 0.5,
    marginBottom: 3,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1.5,
  },
  metaLabel: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.inkMuted,
  },
  metaValue: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: '#111110',
    fontWeight: '700',
  },
  metaValueMono: {
    fontFamily: fonts.mono,
    fontSize: 16,
    color: '#111110',
    fontWeight: '900',
  },
  returnQrCol: {
    alignItems: 'center',
    gap: 4,
    minWidth: 100,
  },
  returnQrLabel: {
    fontFamily: fonts.mono,
    fontSize: 9.5,
    fontWeight: '700',
    color: colors.ink,
    letterSpacing: 0.5,
  },
  solidDivider: {
    borderTopWidth: 1.5,
    borderTopColor: '#111110',
    height: 0,
    marginVertical: 10,
  },
  sectionEyebrow: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: '800',
    color: colors.inkFaint,
    letterSpacing: 0.8,
    marginBottom: 2,
    textAlign: 'right',
  },
  consigneeName: {
    fontFamily: fonts.sans,
    fontSize: 16,
    fontWeight: '800',
    color: '#111110',
    textAlign: 'right',
  },
  consigneeAddress: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: colors.ink,
    marginTop: 1,
    textAlign: 'right',
  },
  consigneeMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing.lg,
    marginTop: 4,
  },
  consigneeMetaText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    color: colors.ink,
    textAlign: 'right',
  },
  consigneeMetaLabel: {
    color: colors.inkMuted,
  },
  consigneeMetaVal: {
    fontWeight: '700',
    color: '#111110',
  },
  tableContainer: {
    marginTop: spacing.xs,
    marginBottom: spacing.md,
  },
  manifestColumnsContainer: {
    flexDirection: 'row',
    gap: spacing.lg,
  },
  manifestColumn: {
    flex: 1,
    minWidth: 0,
  },
  hiddenColumn: {
    opacity: 0,
  },
  colPkgRange: {
    flex: 2.0,
  },
  colBoxes: {
    flex: 0.75,
    textAlign: 'center',
    fontWeight: '700',
  },
  colBw: {
    flex: 1.15,
    textAlign: 'right',
  },
  colAmount: {
    flex: 1.35,
    textAlign: 'right',
  },
  tableHeader: {
    flexDirection: 'row',
    paddingVertical: 4,
    borderBottomWidth: 1.5,
    borderBottomColor: '#111111',
    marginBottom: 4,
  },
  thCell: {
    fontFamily: fonts.mono,
    fontSize: 10.5,
    fontWeight: '800',
    color: colors.ink,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  tableRow: {
    flexDirection: 'row',
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#F0EFEA',
    alignItems: 'center',
  },
  totalRow: {
    borderTopWidth: 1.5,
    borderTopColor: '#111111',
    marginTop: 2,
    paddingTop: 6,
  },
  totalLabel: {
    fontWeight: '800',
    color: '#111110',
  },
  lostTableRow: { backgroundColor: colors.dangerSoft },
  lostText: {
    color: colors.danger,
    fontStyle: 'italic',
  },
  lostMarker: { color: colors.danger, fontWeight: '800', fontSize: 9.5 },
  tdCell: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    color: colors.ink,
  },
  monoText: {
    fontFamily: fonts.mono,
    fontWeight: '600',
  },
  summaryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: '#E1DFD5',
    borderBottomWidth: 1,
    borderBottomColor: '#E1DFD5',
    marginVertical: spacing.sm,
  },
  summaryItem: {
    fontFamily: fonts.sans,
    fontSize: 13,
  },
  summaryLabel: {
    color: colors.inkFaint,
    fontFamily: fonts.sans,
  },
  summaryValue: {
    fontFamily: fonts.sans,
    fontWeight: '700',
    color: colors.ink,
  },
  signaturesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.sm,
  },
  sigCol: {
    flex: 1,
    minWidth: 180,
    gap: 4,
  },
  sigColRight: {
    alignItems: 'flex-end',
  },
  sigEyebrow: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  sigLineContainer: {
    marginTop: 16,
  },
  sigBlankSpacer: {
    height: 19,
  },
  sigAdminName: {
    fontFamily: fonts.sans,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.ink,
    marginBottom: 2,
  },
  sigLine: {
    width: '100%',
    maxWidth: 220,
    borderBottomWidth: 1,
    borderBottomColor: '#111111',
    marginBottom: 6,
  },
  sigSubLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
  },
  sigClientMeta: {
    gap: 4,
  },
  sigClientMetaRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  sigMetaLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
  },
  sigMetaValue: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '600',
    color: colors.ink,
  },
  nonLastPageSpacer: {
    minHeight: 140,
    flexGrow: 1,
  },
  pageFootnoteRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: spacing.md,
    marginTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: '#E1DFD5',
  },
  pageFootnoteLast: {
    marginTop: spacing.lg,
  },
  pageFootnoteText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    color: colors.inkFaint,
  },
  pageNumberText: {
    fontFamily: fonts.mono,
    fontSize: 11,
    fontWeight: '700',
    color: colors.inkFaint,
  },
});
