import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
  ScrollView,
} from 'react-native';
import AppShell from '../components/layout/AppShell';
import PageHeader from '../components/layout/PageHeader';
import Toast from '../components/common/Toast';
import {
  getSystemSettings,
  updateSystemSettings,
  CompanyBrandingCard,
  CollectionWeightTrackingCard,
  AdminSecurityCard,
  ConfirmPasswordModal,
} from '../features/settings';
import { verifyPassword } from '../services/api/client';
import { subscribeRealtimeEvents } from '../features/shipments';
import { colors, fonts, spacing, radius, type } from '../theme';
import {
  getSoaBankDetailsErrors,
  normalizeSoaBankDetails,
} from '../features/settings/utils/soaBankDetails.mjs';

export default function SettingsScreen() {
  const { width } = useWindowDimensions();
  const isDesktop = width >= 1024;

  const [form, setForm] = useState({
    companyName: 'TC & CT Integrated Logistics',
    companyAddress: 'Labo, Camarines Norte',
    companyContact: '09175550000',
    billingEmail: 'billing@tnllogistics.ph',
    collectionDay: 'THURSDAY',
    volumetricDivisor: '5000',
    ratePerKilo: '',
    soaBankName: '',
    soaAccountName: '',
    soaAccountNumber: '',
    trackingPrefix: 'TRK',
    shipmentPrefix: 'SHP',
    trackingIdPrefixPreview: 'TRK-2026-',
    shipmentIdPrefixPreview: 'SHP-2026-',
  });

  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  const [isSavePasswordModalVisible, setIsSavePasswordModalVisible] = useState(false);

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMessage(null);
      const data = await getSystemSettings();
      if (data) {
        setForm({
          companyName: data.companyName || '',
          companyAddress: data.companyAddress || '',
          companyContact: (data.companyContact || '').replace(/[^0-9]/g, ''),
          billingEmail: data.billingEmail || '',
          collectionDay: data.collectionDay || 'THURSDAY',
          volumetricDivisor: String(data.volumetricDivisor || 5000),
          ratePerKilo: data.ratePerKilo != null ? String(data.ratePerKilo) : '',
          soaBankName: data.soaBankName || '',
          soaAccountName: data.soaAccountName || '',
          soaAccountNumber: data.soaAccountNumber || '',
          trackingPrefix: data.trackingPrefix || 'TRK',
          shipmentPrefix: data.shipmentPrefix || 'SHP',
          trackingIdPrefixPreview: data.trackingIdPrefixPreview || 'TRK-2026-',
          shipmentIdPrefixPreview: data.shipmentIdPrefixPreview || 'SHP-2026-',
        });
      }
    } catch (err) {
      console.warn('Failed to load system settings:', err?.message);
      setErrorMessage('Failed to load system settings from server. Displaying local configuration.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  // Real-time SSE synchronization when settings are updated
  useEffect(() => {
    const unsubscribe = subscribeRealtimeEvents((event) => {
      if (event.type === 'SETTINGS_UPDATED') {
        loadSettings();
      }
    });
    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, [loadSettings]);

  const handleChangeField = (field, value) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => ({ ...prev, [field]: null }));
    }
    setSuccessMessage(null);
    setErrorMessage(null);
  };

  const validate = () => {
    const newErrors = {};

    if (!form.companyName.trim()) {
      newErrors.companyName = 'Business name is required';
    } else if (form.companyName.trim().length > 50) {
      newErrors.companyName = 'Business name must not exceed 50 characters';
    }

    if (!form.companyAddress.trim()) {
      newErrors.companyAddress = 'Hub address is required';
    } else if (form.companyAddress.trim().length > 100) {
      newErrors.companyAddress = 'Address must not exceed 100 characters';
    }

    if (!form.companyContact.trim()) {
      newErrors.companyContact = 'Contact number is required';
    } else if (!/^\d+$/.test(form.companyContact.trim())) {
      newErrors.companyContact = 'Contact number must contain digits only';
    } else if (form.companyContact.trim().length < 7 || form.companyContact.trim().length > 11) {
      newErrors.companyContact = 'Contact number must be between 7 and 11 characters';
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!form.billingEmail.trim()) {
      newErrors.billingEmail = 'Billing email is required';
    } else if (form.billingEmail.trim().length > 50) {
      newErrors.billingEmail = 'Billing email must not exceed 50 characters';
    } else if (!emailRegex.test(form.billingEmail.trim())) {
      newErrors.billingEmail = 'Please enter a valid billing email address';
    }

    const divisorNum = parseInt(form.volumetricDivisor, 10);
    if (!form.volumetricDivisor || isNaN(divisorNum)) {
      newErrors.volumetricDivisor = 'Volumetric divisor is required';
    } else if (divisorNum < 1000 || divisorNum > 10000) {
      newErrors.volumetricDivisor = 'Divisor must be between 1,000 and 10,000';
    }

    const rateNum = parseFloat(form.ratePerKilo);
    if (!form.ratePerKilo || isNaN(rateNum) || rateNum < 0.01) {
      newErrors.ratePerKilo = 'Rate per kilo must be at least 0.01 PHP';
    } else if (!/^\d{1,10}(\.\d{1,2})?$/.test(String(form.ratePerKilo).trim())) {
      newErrors.ratePerKilo = 'Rate per kilo must have up to 10 integer digits and 2 decimal places';
    }

    Object.assign(newErrors, getSoaBankDetailsErrors(form));

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleRequestSave = () => {
    if (!validate()) {
      return;
    }
    setIsSavePasswordModalVisible(true);
  };

  const handleConfirmSave = async (password) => {
    await verifyPassword(password);

    try {
      setSaving(true);
      setErrorMessage(null);
      setSuccessMessage(null);

      const payload = {
        companyName: form.companyName.trim(),
        companyAddress: form.companyAddress.trim(),
        companyContact: form.companyContact.trim(),
        billingEmail: form.billingEmail.trim(),
        collectionDay: form.collectionDay,
        volumetricDivisor: parseInt(form.volumetricDivisor, 10),
        ratePerKilo: parseFloat(form.ratePerKilo),
        ...normalizeSoaBankDetails(form),
      };

      const updated = await updateSystemSettings(payload);
      if (updated) {
        setForm((prev) => ({
          ...prev,
          companyName: updated.companyName,
          companyAddress: updated.companyAddress,
          companyContact: (updated.companyContact || '').replace(/[^0-9]/g, ''),
          billingEmail: updated.billingEmail,
          collectionDay: updated.collectionDay,
          volumetricDivisor: String(updated.volumetricDivisor),
          ratePerKilo: updated.ratePerKilo != null ? String(updated.ratePerKilo) : '',
          soaBankName: updated.soaBankName || '',
          soaAccountName: updated.soaAccountName || '',
          soaAccountNumber: updated.soaAccountNumber || '',
        }));
      }

      setIsSavePasswordModalVisible(false);
      setSuccessMessage('Settings updated successfully.');
      setToastMessage('System settings saved.');
    } catch (err) {
      const msg = err?.response?.data?.message || err?.message || 'Failed to save system settings.';
      setErrorMessage(msg);
      throw err;
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell activeNav="/settings">
        <PageHeader eyebrow="ADMINISTRATION" title="Settings" />

        {/* Feedback Banners */}
        {successMessage ? (
          <View style={styles.successBanner}>
            <Text style={styles.successText}>{successMessage}</Text>
          </View>
        ) : null}

        {errorMessage ? (
          <View style={styles.errorBanner}>
            <Text style={styles.errorText}>{errorMessage}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loadingText}>Loading system settings...</Text>
          </View>
        ) : (
          <View style={[styles.cardsGrid, !isDesktop && styles.cardsGridStacked]}>
            {/* Left Column: Company Branding + Admin Security */}
            <View style={styles.leftColumn}>
              <CompanyBrandingCard
                form={form}
                errors={errors}
                onChangeField={handleChangeField}
              />

              <AdminSecurityCard />
            </View>

            {/* Right Column: Operational & Tracking Configuration */}
            <View style={styles.rightColumn}>
              <CollectionWeightTrackingCard
                form={form}
                errors={errors}
                onChangeField={handleChangeField}
                onSave={handleRequestSave}
                saving={saving}
              />
            </View>
          </View>
        )}

      {/* Save Settings Password Authorization Modal */}
      <ConfirmPasswordModal
        visible={isSavePasswordModalVisible}
        title="AUTHORIZE SYSTEM SETTINGS UPDATE"
        warningTitle="CONFIGURATION AUTHORIZATION"
        description="Updating global system configuration impacts organization-wide operations, collection cycles, and volumetric billing. Enter your administrator password to authorize and persist changes."
        passwordLabel="ADMINISTRATOR PASSWORD *"
        confirmLabel="Save Settings"
        confirmVariant="primary"
        onClose={() => setIsSavePasswordModalVisible(false)}
        onConfirm={handleConfirmSave}
      />

      {toastMessage ? (
        <Toast
          message={toastMessage}
          type="success"
          onDismiss={() => setToastMessage(null)}
        />
      ) : null}
    </AppShell>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: spacing.xl,
    paddingBottom: spacing.xxl,
  },
  loadingContainer: {
    paddingVertical: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    ...type.body,
    color: colors.inkMuted,
    marginTop: spacing.md,
  },
  cardsGrid: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.xl,
  },
  cardsGridStacked: {
    flexDirection: 'column',
    gap: spacing.lg,
  },
  leftColumn: {
    flex: 1,
    minWidth: 280,
    maxWidth: '100%',
    gap: spacing.xl,
  },
  rightColumn: {
    flex: 1,
    minWidth: 280,
    maxWidth: '100%',
  },
  successBanner: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: radius.xs,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: spacing.lg,
  },
  successText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: '#15803D',
    fontWeight: '500',
  },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radius.xs,
    paddingVertical: 10,
    paddingHorizontal: 14,
    marginBottom: spacing.lg,
  },
  errorText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    color: '#B91C1C',
    fontWeight: '500',
  },
});
