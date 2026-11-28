import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Switch, TouchableOpacity, useWindowDimensions } from 'react-native';
import Card from '../../../components/common/Card';
import FormField from '../../../components/common/FormField';
import SelectField from '../../../components/common/SelectField';
import Button from '../../../components/common/Button';
import StatusModal from '../../../components/common/StatusModal';
import ClientSelectDropdown from './ClientSelectDropdown';
import ParcelUnitsEditor from './ParcelUnitsEditor';
import ShipmentPricingSummary from './ShipmentPricingSummary';
import { calculateShipmentMetrics } from '../registrationCalculations.mjs';
import { calculateTotalCents } from '../fixedPointPricing.mjs';
import { clampParcelPage, getParcelPageIndex } from '../parcelPagination.mjs';
import { colors, fonts, spacing, radius, type } from '../../../theme';

const CHARGE_MODELS = [
  { value: 'FLAT', label: 'Flat (shipment-level)' },
  { value: 'PER_UNIT', label: 'Per unit' },
];
const MAX_ADDRESS_LENGTH = 80;
const MAX_DESCRIPTION_LENGTH = 120;

export default function ShipmentForm({
  clients = [],
  nextShipmentPreview,
  onSubmit,
  submitting,
  volumetricDivisor,
  ratePerKilo,
  calculationSettingsState = 'loading',
  onPricingClientChange,
  onRetryCalculationSettings,
}) {
  const { width } = useWindowDimensions();
  const isMobile = width < 768;
  const isTablet = width >= 768 && width < 1024;

  // Client Selection / Creation Mode
  const [clientMode, setClientMode] = useState('EXISTING'); // 'EXISTING' | 'NEW'
  const [clientId, setClientId] = useState(clients[0]?.id || '');
  const [newClientName, setNewClientName] = useState('');
  const [newClientAddress, setNewClientAddress] = useState('');
  const [newClientContact, setNewClientContact] = useState('');
  const [newClientEmail, setNewClientEmail] = useState('');

  // Delivery Details (recipient name is derived from billing client)
  const [address, setAddress] = useState('');
  const [contactNumber, setContactNumber] = useState('');

  // Shipment & Parcel Details
  const [description, setDescription] = useState('');
  const [quantityInput, setQuantityInput] = useState('1');
  const [parcels, setParcels] = useState([
    { id: 'unit-1', seq: 1, weightKg: '', lengthCm: '', widthCm: '', heightCm: '' },
  ]);
  const [parcelPage, setParcelPage] = useState(0);
  const [highlightedUnitSeq, setHighlightedUnitSeq] = useState(null);
  const highlightTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Charges & Options
  const [route, setRoute] = useState('Manila to Daet, Camarines Norte');
  const [otherCharges, setOtherCharges] = useState('0');
  const [paidAtRegistration, setPaidAtRegistration] = useState(false);
  const [isShippingFeeOverridden, setIsShippingFeeOverridden] = useState(false);
  const [manualShippingFee, setManualShippingFee] = useState('');

  // Field Validation Errors
  const [errors, setErrors] = useState({});

  // Discard Confirmation Modal State
  const [discardModal, setDiscardModal] = useState({
    visible: false,
    type: null, // 'remove_unit' | 'reduce_quantity'
    targetIndex: null,
    targetQty: null,
    unitSeq: null,
    discardedSeqs: [],
  });

  // Automatically sync client selection to first active client when clients list loads
  useEffect(() => {
    const activeClients = (clients || []).filter((c) => c.active !== false);
    if (activeClients.length > 0) {
      const isCurrentActive = activeClients.some((c) => (c.id || c.clientId) === clientId);
      if (!clientId || !isCurrentActive) {
        const defaultClient = activeClients[0];
        const defaultId = defaultClient.id || defaultClient.clientId || '';
        setClientId(defaultId);
        setErrors((prev) => ({ ...prev, clientId: null }));
        if (!address.trim() && defaultClient.address) {
          setAddress(defaultClient.address);
        }
        const defaultContact = defaultClient.contactNumber || defaultClient.contact || '';
        if (!contactNumber.trim() && defaultContact) {
          setContactNumber(String(defaultContact).replace(/[^0-9]/g, ''));
        }
      }
    }
  }, [clients, clientId]);

  const selectedClient = useMemo(() => {
    return (clients || []).find((c) => (c.id || c.clientId) === clientId);
  }, [clients, clientId]);

  const derivedRecipientName = clientMode === 'EXISTING'
    ? (selectedClient?.name || '')
    : (newClientName.trim() || '');

  useEffect(() => {
    onPricingClientChange?.(clientMode === 'EXISTING' ? clientId : null);
  }, [clientId, clientMode, onPricingClientChange]);

  function handleQuantityChange(value) {
    const cleaned = value.replace(/[^0-9]/g, '');
    setQuantityInput(cleaned);

    if (cleaned === '0') {
      setErrors((prev) => ({ ...prev, quantity: 'Quantity must be between 1 and 1,000.' }));
      return;
    }
    const qtyNum = parseInt(cleaned, 10);
    if (!isNaN(qtyNum) && qtyNum >= 1 && qtyNum <= 1000) {
      setErrors((prev) => ({ ...prev, quantity: null }));
      if (qtyNum > parcels.length) {
        syncQuantityToParcels(qtyNum, false);
      } else if (qtyNum < parcels.length) {
        const discarded = parcels.slice(qtyNum);
        const isPopulated = discarded.some(
          (p) => Boolean(p.weightKg?.trim() || p.lengthCm?.trim() || p.widthCm?.trim() || p.heightCm?.trim())
        );
        if (!isPopulated) {
          syncQuantityToParcels(qtyNum, false);
        }
      }
    }
  }

  function handleQuantityBlur() {
    const qtyNum = parseInt(quantityInput, 10);
    if (isNaN(qtyNum) || qtyNum < 1 || qtyNum > 1000) {
      setQuantityInput(String(Math.max(1, parcels.length)));
      setErrors((prev) => ({ ...prev, quantity: null }));
      return;
    }
    syncQuantityToParcels(qtyNum, true);
  }

  function syncQuantityToParcels(targetQty, confirmIfPopulated = true) {
    if (targetQty === parcels.length) return;

    if (targetQty > parcels.length) {
      const added = [];
      for (let i = parcels.length + 1; i <= targetQty; i++) {
        added.push({
          id: `unit-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
          seq: i,
          weightKg: '',
          lengthCm: '',
          widthCm: '',
          heightCm: '',
        });
      }
      setParcels((prev) => [...prev, ...added]);
      setQuantityInput(String(targetQty));
      setErrors((prev) => ({ ...prev, quantity: null }));
    } else {
      const discarded = parcels.slice(targetQty);
      const isPopulated = discarded.some(
        (p) => Boolean(p.weightKg?.trim() || p.lengthCm?.trim() || p.widthCm?.trim() || p.heightCm?.trim())
      );
      if (isPopulated && confirmIfPopulated) {
        setDiscardModal({
          visible: true,
          type: 'reduce_quantity',
          targetIndex: null,
          targetQty,
          unitSeq: null,
          discardedSeqs: discarded.map((p) => p.seq),
        });
        return;
      } else if (isPopulated && !confirmIfPopulated) {
        return;
      }
      performReduceQuantity(targetQty);
    }
  }

  function performReduceQuantity(targetQty) {
    setParcels((prev) => prev.slice(0, targetQty));
    setQuantityInput(String(targetQty));
    setErrors((prev) => {
      const next = { ...prev, quantity: null };
      Object.keys(next).forEach((k) => {
        if (k.startsWith('parcel_') || k.startsWith('parcels[')) delete next[k];
      });
      return next;
    });
    setParcelPage((prev) => clampParcelPage(prev, targetQty));
  }

  function addUnit() {
    if (parcels.length >= 1000) return;
    const nextSeq = parcels.length + 1;
    const lastUnit = parcels[parcels.length - 1];
    const newUnit = {
      id: `unit-${Date.now()}-${nextSeq}-${Math.random().toString(36).slice(2, 6)}`,
      seq: nextSeq,
      weightKg: lastUnit ? lastUnit.weightKg || '' : '',
      lengthCm: lastUnit ? lastUnit.lengthCm || '' : '',
      widthCm: lastUnit ? lastUnit.widthCm || '' : '',
      heightCm: lastUnit ? lastUnit.heightCm || '' : '',
    };
    setParcels((prev) => [...prev, newUnit]);
    setQuantityInput(String(nextSeq));
    setErrors((prev) => ({ ...prev, quantity: null }));
    setParcelPage(0);

    if (highlightTimerRef.current) {
      clearTimeout(highlightTimerRef.current);
    }
    setHighlightedUnitSeq(nextSeq);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedUnitSeq(null);
      highlightTimerRef.current = null;
    }, 4000);
  }

  function removeUnit(indexToRemove) {
    if (parcels.length <= 1) return;
    const unitToRemove = parcels[indexToRemove];
    const isPopulated = Boolean(
      unitToRemove.weightKg?.trim() || unitToRemove.lengthCm?.trim() ||
      unitToRemove.widthCm?.trim() || unitToRemove.heightCm?.trim()
    );
    if (isPopulated) {
      setDiscardModal({
        visible: true,
        type: 'remove_unit',
        targetIndex: indexToRemove,
        targetQty: null,
        unitSeq: unitToRemove.seq,
        discardedSeqs: [],
      });
      return;
    }
    performRemoveUnit(indexToRemove);
  }

  function performRemoveUnit(indexToRemove) {
    const nextParcels = parcels
      .filter((_, idx) => idx !== indexToRemove)
      .map((p, idx) => ({ ...p, seq: idx + 1 }));
    setParcels(nextParcels);
    setQuantityInput(String(nextParcels.length));
    setErrors((prev) => {
      const next = { ...prev, quantity: null };
      Object.keys(next).forEach((k) => {
        if (k.startsWith('parcel_') || k.startsWith('parcels[')) delete next[k];
      });
      return next;
    });
    setParcelPage((prev) => clampParcelPage(prev, nextParcels.length));
  }

  function handleConfirmDiscardModal() {
    if (discardModal.type === 'remove_unit' && discardModal.targetIndex !== null) {
      performRemoveUnit(discardModal.targetIndex);
    } else if (discardModal.type === 'reduce_quantity' && discardModal.targetQty !== null) {
      performReduceQuantity(discardModal.targetQty);
    }
    setDiscardModal({
      visible: false,
      type: null,
      targetIndex: null,
      targetQty: null,
      unitSeq: null,
      discardedSeqs: [],
    });
  }

  function handleCancelDiscardModal() {
    if (discardModal.type === 'reduce_quantity') {
      setQuantityInput(String(parcels.length));
    }
    setDiscardModal({
      visible: false,
      type: null,
      targetIndex: null,
      targetQty: null,
      unitSeq: null,
      discardedSeqs: [],
    });
  }

  function updateParcelField(index, field, value) {
    setParcels((prev) => {
      const copy = [...prev];
      copy[index] = { ...copy[index], [field]: value };
      return copy;
    });
    if (errors[`parcel_${index}_${field}`]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[`parcel_${index}_${field}`];
        return next;
      });
    }
  }

  const shipmentMetrics = useMemo(() => {
    return calculateShipmentMetrics({ parcels }, volumetricDivisor, ratePerKilo);
  }, [parcels, volumetricDivisor, ratePerKilo]);

  const effectiveShippingFee = isShippingFeeOverridden
    ? manualShippingFee
    : shipmentMetrics.shippingFee;

  const totalAmount = useMemo(() => {
    const totalCents = calculateTotalCents(effectiveShippingFee, otherCharges);
    return totalCents === null ? null : totalCents / 100;
  }, [effectiveShippingFee, otherCharges]);

  const isZeroTotal = totalAmount !== null && totalAmount === 0;

  function handleShippingFeeChange(value) {
    setIsShippingFeeOverridden(true);
    setManualShippingFee(value);
    if (errors.shippingFee) {
      setErrors((prev) => ({ ...prev, shippingFee: null }));
    }
  }

  function handleResetShippingFee() {
    setIsShippingFeeOverridden(false);
    setManualShippingFee('');
    if (errors.shippingFee) {
      setErrors((prev) => ({ ...prev, shippingFee: null }));
    }
  }

  function validateForm() {
    const newErrors = {};

    if (clientMode === 'EXISTING') {
      const activeClientId = clientId || (clients.length > 0 ? (clients[0].id || clients[0].clientId) : '');
      if (!activeClientId) newErrors.clientId = 'Please select a billing client.';

      if (!address.trim()) {
        newErrors.address = 'Complete delivery address is required.';
      } else if (address.trim().length > MAX_ADDRESS_LENGTH) {
        newErrors.address = `Complete delivery address cannot exceed ${MAX_ADDRESS_LENGTH} characters.`;
      }

      if (!contactNumber.trim() || contactNumber.trim().length < 7) {
        newErrors.contactNumber = 'Valid contact number is required (min 7 digits).';
      } else if (contactNumber.trim().length > 11) {
        newErrors.contactNumber = 'Contact number cannot exceed 11 characters.';
      } else if (!/^\d+$/.test(contactNumber.trim())) {
        newErrors.contactNumber = 'Contact number must contain digits only.';
      }
    } else {
      if (!newClientName.trim()) {
        newErrors.newClientName = 'Client / Company name is required.';
      } else if (newClientName.trim().length > 150) {
        newErrors.newClientName = 'Client / Company name cannot exceed 150 characters.';
      }

      if (!newClientAddress.trim()) {
        newErrors.newClientAddress = 'Billing address is required.';
      } else if (newClientAddress.trim().length > MAX_ADDRESS_LENGTH) {
        newErrors.newClientAddress = `Billing address cannot exceed ${MAX_ADDRESS_LENGTH} characters.`;
      }

      if (!newClientContact.trim() || newClientContact.trim().length < 7) {
        newErrors.newClientContact = 'Valid contact number is required (min 7 digits).';
      } else if (newClientContact.trim().length > 11) {
        newErrors.newClientContact = 'Contact number cannot exceed 11 characters.';
      } else if (!/^\d+$/.test(newClientContact.trim())) {
        newErrors.newClientContact = 'Contact number must contain digits only.';
      }

      if (newClientEmail.trim() && newClientEmail.trim().length > 150) {
        newErrors.newClientEmail = 'Email address cannot exceed 150 characters.';
      }
    }

    if (description.trim().length > MAX_DESCRIPTION_LENGTH) {
      newErrors.description = `Description cannot exceed ${MAX_DESCRIPTION_LENGTH} characters.`;
    }

    if (route.trim().length > 150) {
      newErrors.route = 'Route cannot exceed 150 characters.';
    }

    const qtyNum = parseInt(quantityInput, 10);
    if (!quantityInput || isNaN(qtyNum) || qtyNum < 1 || qtyNum > 1000 || parcels.length < 1) {
      newErrors.quantity = 'Quantity must be between 1 and 1,000.';
    } else if (parcels.length !== qtyNum) {
      newErrors.quantity = `Parcel count (${parcels.length}) must match quantity (${qtyNum}).`;
    }

    // Per-unit validation
    parcels.forEach((p, idx) => {
      const wtNum = parseFloat(p.weightKg);
      if (!p.weightKg || isNaN(wtNum) || wtNum <= 0) {
        newErrors[`parcel_${idx}_weightKg`] = 'Required (> 0 kg)';
      }

      const lNum = parseFloat(p.lengthCm);
      const wNum = parseFloat(p.widthCm);
      const hNum = parseFloat(p.heightCm);

      if (!p.lengthCm || isNaN(lNum) || lNum <= 0) newErrors[`parcel_${idx}_lengthCm`] = 'Required (> 0)';
      if (!p.widthCm || isNaN(wNum) || wNum <= 0) newErrors[`parcel_${idx}_widthCm`] = 'Required (> 0)';
      if (!p.heightCm || isNaN(hNum) || hNum <= 0) newErrors[`parcel_${idx}_heightCm`] = 'Required (> 0)';
    });

    if (isShippingFeeOverridden) {
      const trimmedFee = String(manualShippingFee ?? '').trim();
      if (!trimmedFee) {
        newErrors.shippingFee = 'Shipping fee is required.';
      } else if (!/^\d+(?:\.\d{1,2})?$/.test(trimmedFee)) {
        if (trimmedFee.startsWith('-')) {
          newErrors.shippingFee = 'Shipping fee cannot be negative.';
        } else if (trimmedFee.includes('.') && trimmedFee.split('.')[1].length > 2) {
          newErrors.shippingFee = 'Shipping fee cannot have more than 2 decimal places.';
        } else {
          newErrors.shippingFee = 'Enter a valid nonnegative shipping fee.';
        }
      } else {
        const feeNum = parseFloat(trimmedFee);
        if (isNaN(feeNum) || feeNum < 0) {
          newErrors.shippingFee = 'Shipping fee cannot be negative.';
        } else if (trimmedFee.split('.')[0].length > 10 || feeNum > 9999999999.99) {
          newErrors.shippingFee = 'Shipping fee exceeds maximum allowable amount.';
        }
      }
    }

    const trimmedOther = String(otherCharges ?? '').trim();
    if (trimmedOther !== '') {
      if (!/^\d+(?:\.\d{1,2})?$/.test(trimmedOther)) {
        if (trimmedOther.startsWith('-')) {
          newErrors.otherCharges = 'Charges cannot be negative.';
        } else if (trimmedOther.includes('.') && trimmedOther.split('.')[1].length > 2) {
          newErrors.otherCharges = 'Charges cannot have more than 2 decimal places.';
        } else {
          newErrors.otherCharges = 'Enter a valid nonnegative amount.';
        }
      } else if (trimmedOther.split('.')[0].length > 10 || parseFloat(trimmedOther) > 9999999999.99) {
        newErrors.otherCharges = 'Charges exceed maximum allowable amount.';
      }
    }

    if (totalAmount !== null && totalAmount > 9999999999.99) {
      newErrors.otherCharges = 'Total amount exceeds maximum allowable amount.';
    }

    if (calculationSettingsState !== 'ready' || !Number.isFinite(ratePerKilo) || ratePerKilo <= 0) {
      newErrors.calculationSettings = 'Rate per kilo is not configured.';
    }

    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) {
      const firstParcelErrorKey = Object.keys(newErrors).find(
        (k) => k.startsWith('parcel_') || k.startsWith('parcels[')
      );
      if (firstParcelErrorKey) {
        const match = firstParcelErrorKey.match(/^(?:parcel_(\d+)_|parcels\[(\d+)\]\.)/);
        if (match) {
          const errorUnitIndex = parseInt(match[1] !== undefined ? match[1] : match[2], 10);
          setParcelPage(getParcelPageIndex(errorUnitIndex, parcels.length, true));
        }
      }
    }
    return Object.keys(newErrors).length === 0;
  }

  function handleSubmit() {
    if (submitting || discardModal.visible || calculationSettingsState !== 'ready') return;
    if (!validateForm()) return;

    const deliveryAddress = (clientMode === 'NEW' ? newClientAddress : address).trim();
    const deliveryContact = (clientMode === 'NEW' ? newClientContact : contactNumber).trim();

    const basePayload = {
      recipient: {
        fullName: derivedRecipientName,
        address: deliveryAddress,
        contactNumber: deliveryContact,
      },
      recipientAddress: deliveryAddress,
      recipientContact: deliveryContact,
      description: description.trim() || 'General Goods',
      quantity: parcels.length,
      route: route.trim() || 'Manila to Daet, Camarines Norte',
      chargeModel: 'PER_KILO',
      otherCharges: parseFloat(otherCharges) || 0,
      paidAtRegistration: isZeroTotal ? false : paidAtRegistration,
      totalAmount,
      isShippingFeeOverridden,
      shippingFee: isShippingFeeOverridden ? parseFloat(manualShippingFee) : undefined,
      parcels: parcels.map((p, idx) => ({
        seq: idx + 1,
        weightKg: parseFloat(p.weightKg),
        lengthCm: parseFloat(p.lengthCm),
        widthCm: parseFloat(p.widthCm),
        heightCm: parseFloat(p.heightCm),
      })),
      expectedRatePerKilo: ratePerKilo,
      expectedVolumetricDivisor: volumetricDivisor,
    };

    if (clientMode === 'EXISTING') {
      const activeClientId = clientId || (clients.length > 0 ? (clients[0].id || clients[0].clientId) : '');
      onSubmit?.({
        ...basePayload,
        clientId: activeClientId,
      }, onClientCreated);
    } else {
      onSubmit?.({
        ...basePayload,
        newClient: {
          name: newClientName.trim(),
          address: newClientAddress.trim(),
          contactNumber: newClientContact.trim(),
          email: newClientEmail.trim() || null,
        },
      }, onClientCreated);
    }
  }

  function onClientCreated(client) {
    setClientId(client.id);
    setClientMode('EXISTING');
    setAddress(newClientAddress.trim());
    setContactNumber(newClientContact.trim());
  }

  const isRateReady = calculationSettingsState === 'ready' && Number.isFinite(ratePerKilo) && ratePerKilo > 0;
  const canSubmit = isRateReady && !submitting;

  return (
    <View style={styles.container} inert={submitting ? true : undefined} pointerEvents={submitting ? 'none' : 'auto'} aria-busy={submitting}>
      {/* Top Row: Client & Recipient */}
      <View style={[styles.topRow, isMobile && styles.topRowMobile]}>
        {/* 1. Client Card */}
        <Card
          title="Client / Billing Party"
          right={
            <View style={styles.pillToggle}>
              <TouchableOpacity
                style={[styles.pillBtn, clientMode === 'EXISTING' && styles.pillBtnActive]}
                onPress={() => {
                  setClientMode('EXISTING');
                  setErrors((prev) => ({
                    ...prev,
                    newClientName: null,
                    newClientAddress: null,
                    newClientContact: null,
                  }));
                  if (selectedClient) {
                    if (!address || address === newClientAddress) {
                      setAddress(selectedClient.address || '');
                      if (selectedClient.address) setErrors((prev) => ({ ...prev, address: null }));
                    }
                    const selectedContact = (selectedClient.contactNumber || selectedClient.contact || '').replace(/[^0-9]/g, '');
                    if (!contactNumber || contactNumber === newClientContact) {
                      setContactNumber(selectedContact);
                      if (selectedContact) setErrors((prev) => ({ ...prev, contactNumber: null }));
                    }
                  }
                }}
              >
                <Text style={[styles.pillBtnText, clientMode === 'EXISTING' && styles.pillBtnTextActive]}>
                  Existing
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pillBtn, clientMode === 'NEW' && styles.pillBtnActive]}
                onPress={() => {
                  setClientMode('NEW');
                  setErrors((prev) => ({
                    ...prev,
                    clientId: null,
                    address: null,
                    contactNumber: null,
                  }));
                }}
              >
                <Text style={[styles.pillBtnText, clientMode === 'NEW' && styles.pillBtnTextActive]}>
                  + New
                </Text>
              </TouchableOpacity>
            </View>
          }
          style={[
            clientMode === 'EXISTING' ? styles.halfCard : styles.fullWidthCard,
            isMobile && styles.cardMobile,
            styles.clientCard,
          ]}
          bodyStyle={styles.clientCardBody}
        >
          {clientMode === 'EXISTING' ? (
            <>
              <ClientSelectDropdown
                label="Select Client"
                required
                value={clientId}
                onSelectClient={(client) => {
                  if (client) {
                    if (client.address) {
                      setAddress(client.address);
                      setErrors((prev) => ({ ...prev, address: null }));
                    }
                    const rawContact = client.contactNumber || client.contact || '';
                    if (rawContact) {
                      const sanitized = String(rawContact).replace(/[^0-9]/g, '');
                      setContactNumber(sanitized);
                      setErrors((prev) => ({ ...prev, contactNumber: null }));
                    }
                  }
                }}
                onValueChange={(val) => {
                  setClientId(val);
                  if (errors.clientId) setErrors((prev) => ({ ...prev, clientId: null }));
                }}
                clients={clients}
                error={errors.clientId}
              />
              <Text style={styles.helperNote}>
                Payments consolidate per client; multiple shipments bill as one SOA.
              </Text>
            </>
          ) : (
            <View style={styles.newClientFields}>
              <FormField
                label="Client / Company Name"
                required
                value={newClientName}
                onChangeText={(val) => {
                  setNewClientName(val);
                  if (errors.newClientName) setErrors((prev) => ({ ...prev, newClientName: null }));
                }}
                placeholder="e.g. Northbridge Trading"
                maxLength={150}
                error={errors.newClientName}
              />
              <FormField
                label="Billing Address"
                required
                value={newClientAddress}
                onChangeText={(val) => {
                  setNewClientAddress(val);
                  if (errors.newClientAddress) setErrors((prev) => ({ ...prev, newClientAddress: null }));
                }}
                placeholder="Complete street, city, province"
                multiline
                maxLength={MAX_ADDRESS_LENGTH}
                helper={`${newClientAddress.length}/${MAX_ADDRESS_LENGTH} characters`}
                error={errors.newClientAddress}
              />
              <FormField
                label="Contact Number"
                required
                value={newClientContact}
                onChangeText={(val) => {
                  const sanitized = val.replace(/[^0-9]/g, '');
                  setNewClientContact(sanitized);
                  if (errors.newClientContact) setErrors((prev) => ({ ...prev, newClientContact: null }));
                }}
                placeholder="09170000000"
                keyboardType="phone-pad"
                integerOnly
                maxLength={11}
                error={errors.newClientContact}
              />
              <FormField
                label="Email Address"
                value={newClientEmail}
                onChangeText={setNewClientEmail}
                placeholder="billing@company.com"
                keyboardType="email-address"
                maxLength={150}
                helper="For consolidated SOA billing"
              />
            </View>
          )}
        </Card>

        {/* 2. Recipient Card (shown only when selecting an EXISTING client) */}
        {clientMode === 'EXISTING' ? (
          <Card title="Recipient" style={[styles.halfCard, isMobile && styles.cardMobile]}>
            <View style={styles.derivedRecipientContainer}>
              <Text style={type.label}>RECIPIENT / CONSIGNEE</Text>
              <View style={styles.derivedRecipientBox}>
                <Text style={styles.derivedRecipientName}>
                  {derivedRecipientName || 'Select a billing client'}
                </Text>
                <Text style={styles.derivedRecipientSub}>
                  Automatically derived from billing client
                </Text>
              </View>
            </View>
            <FormField
              label="Complete Address"
              required
              value={address}
              onChangeText={(val) => {
                setAddress(val);
                if (errors.address) setErrors((prev) => ({ ...prev, address: null }));
              }}
              placeholder="Unit, Street, Barangay, City, Province"
              multiline
              maxLength={MAX_ADDRESS_LENGTH}
              helper={`${address.length}/${MAX_ADDRESS_LENGTH} characters`}
              error={errors.address}
            />
            <FormField
              label="Contact Number"
              required
              value={contactNumber}
              onChangeText={(val) => {
                const sanitized = val.replace(/[^0-9]/g, '');
                setContactNumber(sanitized);
                if (errors.contactNumber) setErrors((prev) => ({ ...prev, contactNumber: null }));
              }}
              placeholder="09170000000"
              keyboardType="phone-pad"
              integerOnly
              maxLength={11}
              error={errors.contactNumber}
            />
          </Card>
        ) : null}
      </View>

      {/* 3. Shipment & Charges Card */}
      <Card title="Shipment & Charges" style={styles.fullWidthCard}>
        {/* Row 1: Description, Route, Quantity, Add Unit Button */}
        <View style={styles.gridRow}>
          <View style={[styles.gridCol, isMobile ? styles.colFull : isTablet ? styles.colHalf : styles.colFourth]}>
            <FormField
              label="Description"
              value={description}
              onChangeText={setDescription}
              placeholder="Office supplies, electronics, etc."
              maxLength={MAX_DESCRIPTION_LENGTH}
              helper={`${description.length}/${MAX_DESCRIPTION_LENGTH} characters`}
              error={errors.description}
            />
          </View>

          <View style={[styles.gridCol, isMobile ? styles.colFull : isTablet ? styles.colHalf : styles.colFourth]}>
            <FormField
              label="Route"
              value={route}
              onChangeText={setRoute}
              placeholder="Manila to Daet, Camarines Norte"
              maxLength={150}
            />
          </View>

          <View style={[styles.gridCol, isMobile ? styles.colFull : isTablet ? styles.colHalf : styles.colFourth]}>
            <FormField
              label="Quantity (Parcel Units)"
              required
              value={quantityInput}
              onChangeText={handleQuantityChange}
              onBlur={handleQuantityBlur}
              onSubmitEditing={handleQuantityBlur}
              integerOnly
              placeholder="1"
              maxLength={4}
              helper="1–1,000 units. One QR per unit."
              error={errors.quantity}
            />
          </View>

          <View style={[styles.gridCol, isMobile ? styles.colFull : isTablet ? styles.colHalf : styles.colFourth, styles.addUnitCol]}>
            <Text style={type.label}>Add Parcel</Text>
            <TouchableOpacity
              style={[styles.addUnitButton, parcels.length >= 1000 && styles.addUnitButtonDisabled]}
              onPress={addUnit}
              disabled={parcels.length >= 1000}
              accessibilityRole="button"
              accessibilityLabel={`Add unit ${parcels.length + 1}`}
            >
              <Text style={styles.addUnitButtonText}>+ Add Unit #{parcels.length + 1}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {highlightedUnitSeq ? (
          <View style={styles.unitAddedBanner} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <View style={styles.unitAddedDot} />
            <Text style={styles.unitAddedText}>
              Unit #{highlightedUnitSeq} added at the top ({parcels.length} {parcels.length === 1 ? 'unit' : 'units'} total)
            </Text>
          </View>
        ) : null}

        {/* Row 2: Per-Unit Measurements Editor (Paginated) */}
        <ParcelUnitsEditor
          parcels={parcels}
          errors={errors}
          currentPage={parcelPage}
          onPageChange={setParcelPage}
          onUpdateParcelField={updateParcelField}
          onRemoveUnit={removeUnit}
          highlightedUnitSeq={highlightedUnitSeq}
        />

        {/* Row 3: Live Rating Breakdown & Summary */}
        <ShipmentPricingSummary
          ratePerKilo={ratePerKilo}
          volumetricDivisor={volumetricDivisor}
          shipmentMetrics={shipmentMetrics}
          shippingFee={manualShippingFee}
          isShippingFeeOverridden={isShippingFeeOverridden}
          onShippingFeeChange={handleShippingFeeChange}
          onResetShippingFee={handleResetShippingFee}
          otherCharges={otherCharges}
          onOtherChargesChange={setOtherCharges}
          totalAmount={totalAmount}
          errors={errors}
          calculationSettingsState={calculationSettingsState}
          onRetryCalculationSettings={onRetryCalculationSettings}
        />

        {/* Footer Row: Paid at Registration Toggle & Submit Button */}
        <View style={[styles.footerRow, isMobile && styles.footerRowMobile]}>
          <View style={styles.paidToggleContainer}>
            <Switch
              value={isZeroTotal ? false : paidAtRegistration}
              onValueChange={setPaidAtRegistration}
              disabled={isZeroTotal || submitting}
              trackColor={{ false: '#D1D5DB', true: colors.black }}
              thumbColor={paidAtRegistration && !isZeroTotal ? colors.accent : '#FFFFFF'}
            />
            <View style={styles.paidToggleLabels}>
              <Text style={styles.paidToggleTitle}>Paid at Registration</Text>
              <Text style={styles.paidToggleSub}>
                {isZeroTotal
                  ? 'Free shipment (₱0.00 total) · No payment record created'
                  : paidAtRegistration
                    ? 'Immediate Cash Payment (Creates Payment Record)'
                    : 'Unpaid (To be billed in Statement of Account)'}
              </Text>
            </View>
          </View>

          <View style={[styles.submitContainer, isMobile && styles.submitContainerMobile]}>
            <Button
              label={submitting ? 'Registering...' : `Register & Generate ${parcels.length} QR`}
              variant="primary"
              onPress={handleSubmit}
              loading={submitting}
              disabled={!canSubmit}
              fullWidth={isMobile}
            />
          </View>
        </View>
      </Card>

      <StatusModal
        visible={discardModal.visible}
        eyebrow="SHIPMENT REGISTRATION"
        title={
          discardModal.type === 'remove_unit'
            ? `Discard measurements for parcel unit #${discardModal.unitSeq}?`
            : 'Discard excess parcel units?'
        }
        message={
          discardModal.type === 'remove_unit'
            ? 'This unit contains entered measurements that will be removed.'
            : `Reducing quantity to ${discardModal.targetQty} will discard measurements for parcel unit(s) ${discardModal.discardedSeqs.map((s) => `#${s}`).join(', ')}.`
        }
        confirmText={discardModal.type === 'remove_unit' ? 'Discard' : 'Discard Units'}
        cancelText="Cancel"
        confirmVariant="danger"
        onConfirm={handleConfirmDiscardModal}
        onCancel={handleCancelDiscardModal}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  topRow: {
    flexDirection: 'row',
    gap: spacing.lg,
    marginBottom: spacing.lg,
    zIndex: 100,
    position: 'relative',
  },
  topRowMobile: {
    flexDirection: 'column',
    zIndex: 100,
  },
  halfCard: {
    flex: 1,
    minWidth: 240,
    maxWidth: '100%',
  },
  cardMobile: {
    width: '100%',
    minWidth: '100%',
  },
  clientCard: {
    overflow: 'visible',
    zIndex: 50,
  },
  clientCardBody: {
    overflow: 'visible',
  },
  fullWidthCard: {
    marginBottom: spacing.lg,
    width: '100%',
  },
  pillToggle: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#111111',
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  pillBtn: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    backgroundColor: '#FFFFFF',
  },
  pillBtnActive: {
    backgroundColor: '#000000',
  },
  pillBtnText: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: '#666666',
  },
  pillBtnTextActive: {
    color: '#FFFFFF',
  },
  newClientFields: {
    marginTop: 2,
  },
  helperNote: {
    fontFamily: fonts.sans,
    fontSize: 11.5,
    color: colors.inkFaint,
    marginTop: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.md,
    lineHeight: 16,
  },
  gridRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.lg,
    marginBottom: spacing.sm,
  },
  gridCol: {
    marginBottom: spacing.xs,
  },
  colFull: {
    width: '100%',
  },
  colHalf: {
    width: '47%',
    minWidth: 220,
    maxWidth: '100%',
    flex: 1,
  },
  colFourth: {
    width: '23%',
    minWidth: 160,
    flex: 1,
  },
  dimensionsBox: {
    backgroundColor: '#FAF9F6',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginBottom: spacing.lg,
  },
  dimensionsHeader: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.8,
    marginBottom: spacing.sm,
  },
  dimensionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.md,
    alignItems: 'flex-start',
  },
  dimField: {
    flex: 1,
    minWidth: 100,
  },
  metricsResultBox: {
    flex: 1.5,
    minWidth: 220,
    maxWidth: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.md,
    justifyContent: 'center',
  },
  volumeLabel: {
    fontFamily: fonts.sans,
    fontSize: 9.5,
    fontWeight: '700',
    color: colors.inkFaint,
    letterSpacing: 0.6,
  },
  metricRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    gap: spacing.md,
    marginTop: spacing.xs,
  },
  metricLabel: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkSoft,
  },
  metricValue: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.ink,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  billableRow: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: spacing.sm,
    paddingTop: spacing.sm,
  },
  billableLabel: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '800',
    color: colors.ink,
  },
  billableValue: {
    fontFamily: fonts.sans,
    fontSize: 15,
    fontWeight: '900',
    color: colors.ink,
  },
  settingsStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  settingsError: {
    marginTop: spacing.sm,
  },
  settingsMessage: {
    fontFamily: fonts.sans,
    fontSize: 10.5,
    color: colors.inkSoft,
    marginTop: spacing.sm,
    lineHeight: 15,
  },
  settingsRetry: {
    alignSelf: 'flex-start',
    paddingVertical: spacing.sm,
  },
  settingsRetryText: {
    fontFamily: fonts.sans,
    fontSize: 11,
    fontWeight: '700',
    color: colors.ink,
    textDecorationLine: 'underline',
  },
  totalBox: {
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginTop: spacing.xs + 2,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    minHeight: 70,
  },
  totalLabel: {
    fontFamily: fonts.sans,
    fontSize: 10,
    fontWeight: '800',
    color: colors.inkFaint,
    letterSpacing: 0.8,
  },
  totalValue: {
    fontFamily: fonts.sans,
    fontSize: 24,
    fontWeight: '900',
    color: colors.ink,
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  totalFormula: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
    marginTop: 2,
  },
  derivedRecipientContainer: {
    marginBottom: spacing.md,
  },
  derivedRecipientBox: {
    backgroundColor: '#FAF9F6',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginTop: spacing.xs,
  },
  derivedRecipientName: {
    fontFamily: fonts.sans,
    fontSize: 14,
    fontWeight: '700',
    color: colors.ink,
  },
  derivedRecipientSub: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
    marginTop: 2,
  },
  addUnitCol: {
    justifyContent: 'flex-start',
  },
  addUnitButton: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.ink,
    borderRadius: radius.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.xs,
    backgroundColor: '#FFFFFF',
    minHeight: 40,
  },
  addUnitButtonDisabled: {
    opacity: 0.35,
    borderColor: colors.border,
  },
  addUnitButtonText: {
    fontFamily: fonts.sans,
    fontSize: 12,
    fontWeight: '700',
    color: colors.ink,
  },
  unitAddedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF9EE',
    borderWidth: 1.5,
    borderColor: '#F59E0B',
    borderRadius: radius.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.md,
    gap: spacing.sm,
  },
  unitAddedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#D97706',
  },
  unitAddedText: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: '#92400E',
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  footerRowMobile: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  paidToggleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    flex: 1,
    minWidth: 220,
    maxWidth: '100%',
  },
  paidToggleLabels: {
    flex: 1,
  },
  paidToggleTitle: {
    fontFamily: fonts.sans,
    fontSize: 13,
    fontWeight: '700',
    color: colors.ink,
  },
  paidToggleSub: {
    fontFamily: fonts.sans,
    fontSize: 11,
    color: colors.inkFaint,
    marginTop: 1,
  },
  submitContainer: {
    alignItems: 'flex-end',
  },
  submitContainerMobile: {
    width: '100%',
    alignItems: 'stretch',
    marginTop: spacing.sm,
  },
});
