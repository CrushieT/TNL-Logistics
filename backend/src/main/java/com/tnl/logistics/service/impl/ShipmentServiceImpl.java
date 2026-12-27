package com.tnl.logistics.service.impl;

import com.tnl.logistics.dto.*;
import com.tnl.logistics.model.*;
import com.tnl.logistics.repository.*;
import com.tnl.logistics.service.ShipmentService;
import com.tnl.logistics.service.PaymentCollectibility;
import com.tnl.logistics.service.SseService;
import com.tnl.logistics.service.IdentifierCounterService;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.http.HttpStatus;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Service implementation for shipment processing, tracking, and retrieval.
 */
@Service
@Transactional
public class ShipmentServiceImpl implements ShipmentService {

    private static final DateTimeFormatter DATE_FORMATTER = DateTimeFormatter.ofPattern("MMM d, yyyy");
    private static final DateTimeFormatter TIME_FORMATTER = DateTimeFormatter.ofPattern("h:mm a");
    private static final BigDecimal MAX_DECIMAL_12_2 = new BigDecimal("9999999999.99");
    private static final BigDecimal MAX_CBM_10_4 = new BigDecimal("999999.9999");
    private static final BigDecimal ONE_MILLION = new BigDecimal("1000000");
    private static final BigDecimal MINIMUM_SHIPPING_FEE = new BigDecimal("40.00");

    private final ShipmentRepository shipmentRepository;
    private final ParcelUnitRepository parcelUnitRepository;
    private final ClientRepository clientRepository;
    private final PaymentRepository paymentRepository;
    private final SoaRepository soaRepository;
    private final AppUserRepository appUserRepository;
    private final TrackingEventRepository trackingEventRepository;
    private final WaybillRepository waybillRepository;
    private final SseService sseService;
    private final PrintEventRepository printEventRepository;
    private final PrintAuditJobRepository printAuditJobRepository;
    private final com.tnl.logistics.service.SystemSettingService systemSettingService;
    private final IdentifierCounterService identifierCounterService;
    private final ParcelLossEventRepository lossEvents;
    private final WaybillReturnScanRepository waybillReturnScanRepository;
    private final JdbcTemplate jdbcTemplate;

    @jakarta.persistence.PersistenceContext
    private jakarta.persistence.EntityManager entityManager;

    private record DeleteRestriction(String code, String message) {}

    public ShipmentServiceImpl(ShipmentRepository shipmentRepository,
                               ParcelUnitRepository parcelUnitRepository,
                               ClientRepository clientRepository,
                               PaymentRepository paymentRepository,
                               SoaRepository soaRepository,
                               AppUserRepository appUserRepository,
                               TrackingEventRepository trackingEventRepository,
                               WaybillRepository waybillRepository,
                               SseService sseService,
                               PrintEventRepository printEventRepository,
                               PrintAuditJobRepository printAuditJobRepository,
                               com.tnl.logistics.service.SystemSettingService systemSettingService,
                               IdentifierCounterService identifierCounterService,
                               ParcelLossEventRepository lossEvents,
                               WaybillReturnScanRepository waybillReturnScanRepository,
                               JdbcTemplate jdbcTemplate) {
        this.shipmentRepository = shipmentRepository;
        this.parcelUnitRepository = parcelUnitRepository;
        this.clientRepository = clientRepository;
        this.paymentRepository = paymentRepository;
        this.soaRepository = soaRepository;
        this.appUserRepository = appUserRepository;
        this.trackingEventRepository = trackingEventRepository;
        this.waybillRepository = waybillRepository;
        this.sseService = sseService;
        this.printEventRepository = printEventRepository;
        this.printAuditJobRepository = printAuditJobRepository;
        this.systemSettingService = systemSettingService;
        this.identifierCounterService = identifierCounterService;
        this.lossEvents = lossEvents;
        this.waybillReturnScanRepository = waybillReturnScanRepository;
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    @Transactional(readOnly = true)
    public ShipmentCalculationSettingsResponse getCalculationSettings(String clientId) {
        Client client = clientRepository.findById(clientId)
                .orElseThrow(() -> new IllegalArgumentException("Client not found with ID: " + clientId));
        if (Boolean.FALSE.equals(client.getActive())) {
            throw new IllegalArgumentException("Cannot calculate shipment charges for inactive client: " + client.getName());
        }

        Integer volumetricDivisor = systemSettingService.getVolumetricDivisor();
        if (volumetricDivisor == null || volumetricDivisor <= 0) {
            volumetricDivisor = 5000;
        }

        return new ShipmentCalculationSettingsResponse(
                client.getClientId(),
                resolveRatePerKilo(client),
                volumetricDivisor
        );
    }

    @Override
    public ShipmentResponse registerShipment(ShipmentRegistrationRequest request, String actingStaffUserId) {
        Client client = clientRepository.findById(request.getClientId())
                .orElseThrow(() -> new IllegalArgumentException("Client not found with ID: " + request.getClientId()));

        if (Boolean.FALSE.equals(client.getActive())) {
            throw new IllegalArgumentException("Cannot register shipment for inactive client: " + client.getName());
        }

        AppUser actingStaff = appUserRepository.findById(actingStaffUserId)
                .orElseThrow(() -> new IllegalArgumentException("Staff user not found: " + actingStaffUserId));

        BigDecimal effectiveRatePerKilo = resolveRatePerKilo(client);
        if (effectiveRatePerKilo == null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "RATE_PER_KILO_NOT_CONFIGURED: Neither a client rate nor the global rate per kilo is configured.");
        }

        Integer configuredDivisor = systemSettingService.getVolumetricDivisor();
        if (configuredDivisor == null || configuredDivisor <= 0) {
            configuredDivisor = 5000;
        }

        // Stale-settings guards: reject if expected settings are missing or do not match active settings
        if (request.getExpectedRatePerKilo() == null || request.getExpectedRatePerKilo().compareTo(effectiveRatePerKilo) != 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "STALE_SETTINGS: Calculation settings have changed. Please refresh and review the updated calculation before submitting.");
        }
        if (request.getExpectedVolumetricDivisor() == null || !request.getExpectedVolumetricDivisor().equals(configuredDivisor)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "STALE_SETTINGS: Calculation settings have changed. Please refresh and review the updated calculation before submitting.");
        }

        // Validate parcel items count and contiguous sequence (Item 4)
        if (request.getParcels() == null || request.getParcels().isEmpty()) {
            throw new IllegalArgumentException("Shipment must contain at least one parcel unit.");
        }

        if (request.getQuantity() == null || !request.getQuantity().equals(request.getParcels().size())) {
            throw new IllegalArgumentException(String.format(
                    "Shipment quantity (%s) must match parcel items count (%d).",
                    request.getQuantity(),
                    request.getParcels().size()
            ));
        }

        List<Integer> seqNumbers = request.getParcels().stream()
                .map(ParcelUnitRequest::getSeq)
                .sorted()
                .toList();

        for (int i = 0; i < seqNumbers.size(); i++) {
            int expectedSeq = i + 1;
            Integer actualSeq = seqNumbers.get(i);
            if (actualSeq == null || actualSeq != expectedSeq) {
                throw new IllegalArgumentException(String.format(
                        "Parcel sequence numbers must form a contiguous sequence from 1 to %d without duplicates or gaps.",
                        seqNumbers.size()
                ));
            }
        }

        // 1. Per-Unit Measurement & Rating Model Calculations
        BigDecimal divisorBd = new BigDecimal(String.valueOf(configuredDivisor));
        BigDecimal totalActualWeight = BigDecimal.ZERO;
        BigDecimal totalVolumeCm3 = BigDecimal.ZERO;
        BigDecimal totalBillableWeight = BigDecimal.ZERO;

        for (ParcelUnitRequest parcelReq : request.getParcels()) {
            if (parcelReq.getWeightKg() == null || parcelReq.getLengthCm() == null
                    || parcelReq.getHeightCm() == null || parcelReq.getWidthCm() == null) {
                throw new IllegalArgumentException("Weight, length, width, and height are required for each parcel unit.");
            }
            BigDecimal unitVolume = parcelReq.getLengthCm()
                    .multiply(parcelReq.getWidthCm())
                    .multiply(parcelReq.getHeightCm());
            BigDecimal unitVolumeCbm = unitVolume.divide(ONE_MILLION, 4, RoundingMode.HALF_UP);
            if (unitVolumeCbm.compareTo(MAX_CBM_10_4) > 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        String.format("CALCULATION_OVERFLOW: Unit #%d volume (%s m³) exceeds maximum allowed storage capacity.", parcelReq.getSeq(), unitVolumeCbm));
            }
            BigDecimal unitActualWeight = parcelReq.getWeightKg().setScale(2, RoundingMode.HALF_UP);
            BigDecimal unitVolumetricWeight = unitVolume.divide(divisorBd, 2, RoundingMode.HALF_UP);
            totalActualWeight = totalActualWeight.add(parcelReq.getWeightKg());
            totalVolumeCm3 = totalVolumeCm3.add(unitVolume);
            totalBillableWeight = totalBillableWeight.add(unitActualWeight.max(unitVolumetricWeight));
        }

        BigDecimal roundedActualWeight = totalActualWeight.setScale(2, RoundingMode.HALF_UP);
        BigDecimal totalVolumetricWeight = totalVolumeCm3.divide(divisorBd, 2, RoundingMode.HALF_UP);
        BigDecimal billableWeight = totalBillableWeight.setScale(2, RoundingMode.HALF_UP);
        BigDecimal calculatedShippingFee = billableWeight.multiply(effectiveRatePerKilo)
                .setScale(2, RoundingMode.HALF_UP)
                .max(MINIMUM_SHIPPING_FEE);
        BigDecimal shippingFee;
        if (request.getShippingFee() != null) {
            BigDecimal manualFee = request.getShippingFee();
            if (manualFee.compareTo(BigDecimal.ZERO) < 0 || manualFee.scale() > 2) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "INVALID_SHIPPING_FEE: Shipping fee must be non-negative with at most 2 decimal places.");
            }
            shippingFee = manualFee.setScale(2, RoundingMode.HALF_UP);
        } else {
            shippingFee = calculatedShippingFee;
        }
        BigDecimal otherCharges = request.getOtherCharges() != null ? request.getOtherCharges() : BigDecimal.ZERO;
        BigDecimal totalAmount = shippingFee.add(otherCharges);

        if (roundedActualWeight.compareTo(MAX_DECIMAL_12_2) > 0 ||
                totalVolumetricWeight.compareTo(MAX_DECIMAL_12_2) > 0 ||
                billableWeight.compareTo(MAX_DECIMAL_12_2) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CALCULATION_OVERFLOW: Calculated shipment weight exceeds maximum allowed capacity.");
        }
        if (shippingFee.compareTo(MAX_DECIMAL_12_2) > 0 || totalAmount.compareTo(MAX_DECIMAL_12_2) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CALCULATION_OVERFLOW: Calculated shipping fee or total amount exceeds maximum allowed capacity.");
        }

        boolean isFreeShipment = totalAmount.compareTo(BigDecimal.ZERO) == 0;
        boolean paidAtRegistration = !isFreeShipment && Boolean.TRUE.equals(request.getPaidAtRegistration());

        // 2. Generate Sequential Shipment ID: SHP-YYYY-XXX
        String currentYear = String.valueOf(LocalDate.now().getYear());
        long nextShipmentSeq = identifierCounterService.next(IdentifierCounterService.IdentifierFamily.SHIPMENT, Integer.valueOf(currentYear));
        String shipmentId = String.format("SHP-%s-%03d", currentYear, nextShipmentSeq);

        // 3. Save Shipment Entity with Snapshots (recipient name derived from client)
        String canonicalRecipientName = client.getName();
        Shipment shipment = new Shipment(
                shipmentId,
                client,
                canonicalRecipientName,
                request.getRecipientAddress(),
                request.getRecipientContact(),
                request.getQuantity(),
                ChargeModel.PER_KILO,
                shippingFee,
                otherCharges,
                totalAmount,
                paidAtRegistration,
                request.getRegisteredVia()
        );
        shipment.setDescription(request.getDescription());
        shipment.setRoute(request.getRoute());
        shipment.setAppliedRatePerKilo(effectiveRatePerKilo);
        shipment.setAppliedVolumetricDivisor(configuredDivisor);
        shipment.setTotalActualWeight(roundedActualWeight);
        shipment.setTotalVolumetricWeight(totalVolumetricWeight);
        shipment.setBillableWeight(billableWeight);
        shipmentRepository.save(shipment);

        // 4. Generate Sequential Tracking IDs (TRK-YYYY-XXXXXX) & Process Parcel Units
        int parcelCount = request.getParcels().size();
        List<String> trackingIds = new ArrayList<>(parcelCount);
        List<ParcelUnit> createdUnits = new ArrayList<>(parcelCount);
        List<Object[]> eventBatchArgs = new ArrayList<>(parcelCount * 2);
        long nextTrackingSeq = identifierCounterService.next(
                IdentifierCounterService.IdentifierFamily.TRACKING,
                Integer.valueOf(currentYear),
                parcelCount
        );
        String regRemarks = "Initial registration via " + request.getRegisteredVia();
        String staffId = actingStaff != null ? actingStaff.getUserId() : null;
        java.sql.Timestamp eventTimestamp = java.sql.Timestamp.valueOf(LocalDateTime.now());

        for (ParcelUnitRequest parcelReq : request.getParcels()) {
            String trackingId = String.format("TRK-%s-%06d", currentYear, nextTrackingSeq++);
            trackingIds.add(trackingId);

            // Auto-calculate volume in cbm: (L x H x W cm) / 1,000,000
            BigDecimal volumeCbm = null;
            if (parcelReq.getLengthCm() != null && parcelReq.getHeightCm() != null && parcelReq.getWidthCm() != null) {
                volumeCbm = parcelReq.getLengthCm()
                        .multiply(parcelReq.getHeightCm())
                        .multiply(parcelReq.getWidthCm())
                        .divide(new BigDecimal("1000000.0"), 4, RoundingMode.HALF_UP);
            }

            ParcelUnit unit = new ParcelUnit(
                    trackingId,
                    shipment,
                    parcelReq.getSeq(),
                    parcelReq.getWeightKg(),
                    parcelReq.getLengthCm(),
                    parcelReq.getHeightCm(),
                    parcelReq.getWidthCm(),
                    volumeCbm
            );
            unit.setCurrentStatus(ParcelStatus.QR_GENERATED);
            createdUnits.add(unit);

            // Audit log initial REGISTERED and QR_GENERATED tracking scan events in one batch
            eventBatchArgs.add(new Object[]{
                    trackingId,
                    ParcelStatus.REGISTERED.name(),
                    null,
                    staffId,
                    regRemarks,
                    eventTimestamp
            });
            eventBatchArgs.add(new Object[]{
                    trackingId,
                    ParcelStatus.QR_GENERATED.name(),
                    null,
                    staffId,
                    "In-memory QR vector generation",
                    eventTimestamp
            });
        }

        if (!createdUnits.isEmpty()) {
            parcelUnitRepository.saveAllAndFlush(createdUnits);
            jdbcTemplate.batchUpdate(
                    "INSERT INTO tracking_event (tracking_id, status, vehicle_id, staff_id, remarks, event_timestamp) " +
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    eventBatchArgs
            );
        }

        // 5. Process Auto-Payment if Paid at Registration
        List<Payment> createdPayments = new ArrayList<>();
        if (paidAtRegistration) {
            Payment payment = new Payment(
                    shipment,
                    totalAmount,
                    PaymentMethod.CASH,
                    LocalDate.now()
            );
            payment.setReferenceNo("PAID-AT-REGISTRATION");
            paymentRepository.save(payment);
            createdPayments.add(payment);
        }

        // 6. Broadcast real-time SSE event for new shipment using in-memory entities (avoids 4 extra SELECTs)
        try {
            sseService.broadcastShipmentCreated(
                    mapToSummaryResponse(shipment, createdUnits, createdPayments, Collections.emptyMap(), Collections.emptyMap(), null)
            );
        } catch (Exception ignored) {}

        return new ShipmentResponse(
                shipment.getShipmentId(),
                client.getClientId(),
                shipment.getRecipientName(),
                totalAmount,
                shipment.getPaidAtRegistration(),
                trackingIds,
                effectiveRatePerKilo,
                configuredDivisor,
                roundedActualWeight,
                totalVolumetricWeight,
                billableWeight,
                shippingFee,
                otherCharges
        );
    }

    @Override
    @Transactional(readOnly = true)
    public Page<ShipmentSummaryResponse> getShipments(String search, String status, String paymentStatus, String vehicleId, String labelStatus, Pageable pageable) {
        String cleanSearch = (search != null && !search.trim().isEmpty()) ? search.trim() : null;
        String cleanStatus = normalizeStatus(status);
        String cleanPayment = normalizePayment(paymentStatus);
        String cleanVehicle = normalizeVehicle(vehicleId);
        String cleanLabel = normalizeLabel(labelStatus);

        boolean isUnfiltered = (cleanSearch == null && cleanStatus == null && cleanPayment == null && cleanVehicle == null && cleanLabel == null);
        Page<Shipment> shipmentsPage = isUnfiltered
                ? shipmentRepository.findAllShipmentsWithClient(pageable)
                : shipmentRepository.searchShipmentsWithFilters(cleanSearch, cleanStatus, cleanPayment, cleanVehicle, cleanLabel, pageable);
        List<Shipment> shipments = shipmentsPage.getContent();
        if (shipments.isEmpty()) {
            return new PageImpl<>(Collections.emptyList(), pageable, shipmentsPage.getTotalElements());
        }

        List<String> shipmentIds = shipments.stream()
                .map(Shipment::getShipmentId)
                .collect(Collectors.toList());

        List<ParcelUnit> allParcels = parcelUnitRepository.findByShipment_ShipmentIdInOrderBySeqAsc(shipmentIds);
        Map<String, List<ParcelUnit>> parcelsByShipment = allParcels.stream()
                .filter(p -> p.getShipment() != null)
                .collect(Collectors.groupingBy(p -> p.getShipment().getShipmentId()));

        List<Payment> allPayments = paymentRepository.findByShipment_ShipmentIdIn(shipmentIds);
        Map<String, List<Payment>> paymentsByShipment = allPayments.stream()
                .filter(p -> p.getShipment() != null)
                .collect(Collectors.groupingBy(p -> p.getShipment().getShipmentId()));

        Set<String> statementIds = shipments.stream()
                .map(Shipment::getStatementId)
                .filter(Objects::nonNull)
                .filter(statementId -> !statementId.isBlank())
                .collect(Collectors.toSet());
        Map<String, Soa> statementsById = statementIds.isEmpty()
                ? Collections.emptyMap()
                : soaRepository.findAllById(statementIds).stream()
                        .collect(Collectors.toMap(Soa::getSoaNo, statement -> statement));

        // Check if any parcels need vehicle fallback from tracking events
        List<String> trackingIdsNeedingVehicle = allParcels.stream()
                .filter(p -> p.getCurrentVehicle() == null)
                .map(ParcelUnit::getTrackingId)
                .filter(Objects::nonNull)
                .collect(Collectors.toList());

        Map<String, TrackingEvent> latestEventWithVehicleByTrackingId = new HashMap<>();
        if (!trackingIdsNeedingVehicle.isEmpty()) {
            List<TrackingEvent> events = trackingEventRepository.findLatestVehicleEvents(trackingIdsNeedingVehicle);
            for (TrackingEvent ev : events) {
                if (ev.getParcelUnit() != null) {
                    latestEventWithVehicleByTrackingId.put(ev.getParcelUnit().getTrackingId(), ev);
                }
            }
        }

        Map<String, Vehicle> historicalDisplayVehicles = findHistoricalDisplayVehicles(allParcels);
        List<ShipmentSummaryResponse> summaries = shipments.stream()
                .map(s -> mapToSummaryResponse(
                        s,
                        parcelsByShipment.getOrDefault(s.getShipmentId(), Collections.emptyList()),
                        paymentsByShipment.getOrDefault(s.getShipmentId(), Collections.emptyList()),
                        latestEventWithVehicleByTrackingId,
                        historicalDisplayVehicles,
                        statementsById.get(s.getStatementId())
                ))
                .collect(Collectors.toList());

        return new PageImpl<>(summaries, pageable, shipmentsPage.getTotalElements());
    }

    private String normalizeVehicle(String vehicleId) {
        if (vehicleId == null || vehicleId.trim().isEmpty() || vehicleId.equalsIgnoreCase("ALL")) {
            return null;
        }
        return vehicleId.trim();
    }

    private String normalizeStatus(String status) {
        if (status == null || status.trim().isEmpty() || status.equalsIgnoreCase("ALL")) {
            return null;
        }
        if (status.trim().equalsIgnoreCase("Arrived in Daet")) {
            return ParcelStatus.ARRIVED_AT_TNL.name();
        }
        return status.trim().toUpperCase().replace(" ", "_");
    }

    private String normalizePayment(String paymentStatus) {
        if (paymentStatus == null || paymentStatus.trim().isEmpty() || paymentStatus.equalsIgnoreCase("ALL")) {
            return null;
        }
        return paymentStatus.trim().toUpperCase();
    }

    private String normalizeLabel(String labelStatus) {
        if (labelStatus == null || labelStatus.trim().isEmpty() || labelStatus.equalsIgnoreCase("ALL")) {
            return null;
        }
        return labelStatus.trim().toUpperCase().replace(" ", "_");
    }

    private String extractDestination(String route) {
        if (route == null || route.isBlank()) {
            return null;
        }
        String[] routeParts = route.trim().split("\\s*(?:→|->|(?i:\\bto\\b))\\s*", 2);
        if (routeParts.length < 2 || routeParts[1].isBlank()) {
            return null;
        }
        return routeParts[1].trim();
    }

    @Override
    @Transactional(readOnly = true)
    public ShipmentDetailResponse getShipmentById(String shipmentId) {
        Shipment shipment = shipmentRepository.findById(shipmentId)
                .orElseThrow(() -> new IllegalArgumentException("Shipment not found: " + shipmentId));

        List<ParcelUnit> parcels = parcelUnitRepository.findByShipment_ShipmentIdInOrderBySeqAsc(List.of(shipmentId));
        List<Payment> payments = paymentRepository.findByShipment_ShipmentId(shipmentId);

        BigDecimal totalPaid = payments.stream()
                .map(Payment::getAmountPaid)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal balance = shipment.getTotalAmount().subtract(totalPaid);
        if (balance.compareTo(BigDecimal.ZERO) < 0) balance = BigDecimal.ZERO;

        String paymentStr = totalPaid.compareTo(shipment.getTotalAmount()) >= 0 ? "Paid"
                : (totalPaid.compareTo(BigDecimal.ZERO) > 0 ? "Partial" : "Unpaid");

        RollupStatus rollup = computeRollupStatus(parcels);

        ShipmentDetailResponse resp = new ShipmentDetailResponse();
        resp.setShipmentId(shipment.getShipmentId());
        resp.setOrigin(shipment.getRegisteredVia() == RegisteredVia.DESKTOP_OFFICE ? "Desktop Office" : "Mobile Field");
        resp.setClientId(shipment.getClient().getClientId());
        resp.setClient(shipment.getClient().getName());
        resp.setRoute(shipment.getRoute());
        resp.setRecipient(shipment.getRecipientName());
        resp.setRecipientDetails(new RecipientDetailsDto(
                shipment.getRecipientName(),
                shipment.getRecipientContact(),
                shipment.getRecipientAddress()
        ));
        resp.setRegisteredOn(shipment.getDateRegistered() != null
                ? shipment.getDateRegistered().format(DATE_FORMATTER) + " · " + resp.getOrigin()
                : "Aug 24, 2026");
        resp.setDescription(shipment.getDescription() != null ? shipment.getDescription() : "General Goods");
        resp.setQuantity(shipment.getQuantity());
        resp.setStatus(rollup.overallStatus);
        resp.setStatusRollup(rollup.statusRollup);
        resp.setPayment(paymentStr);
        String chargeModelLabel = "Flat";
        if (shipment.getChargeModel() == ChargeModel.PER_KILO) {
            chargeModelLabel = "Per kilo";
        } else if (shipment.getChargeModel() == ChargeModel.PER_PARCEL) {
            chargeModelLabel = "Per unit";
        }
        resp.setChargeModel(chargeModelLabel);
        resp.setShippingFee(shipment.getShippingFee());
        resp.setOtherCharges(shipment.getOtherCharges());
        resp.setTotalAmount(shipment.getTotalAmount());
        resp.setAmountPaid(totalPaid);
        resp.setBalance(balance);
        resp.setPaidAtRegistration(shipment.getPaidAtRegistration());

        resp.setDestination(extractDestination(shipment.getRoute()));

        // Calculation snapshots
        resp.setAppliedRatePerKilo(shipment.getAppliedRatePerKilo());
        resp.setTotalActualWeight(shipment.getTotalActualWeight());
        resp.setTotalVolumetricWeight(shipment.getTotalVolumetricWeight());
        resp.setBillableWeight(shipment.getBillableWeight());

        // Dimensions and Weight calculation
        BigDecimal actualWeight = BigDecimal.ZERO;
        BigDecimal length = new BigDecimal("50");
        BigDecimal width = new BigDecimal("40");
        BigDecimal height = new BigDecimal("35");
        BigDecimal totalVolumeCm3 = BigDecimal.ZERO;

        if (!parcels.isEmpty()) {
            ParcelUnit first = parcels.get(0);
            if (first.getLengthCm() != null) length = first.getLengthCm();
            if (first.getWidthCm() != null) width = first.getWidthCm();
            if (first.getHeightCm() != null) height = first.getHeightCm();

            for (ParcelUnit p : parcels) {
                if (p.getWeightKg() != null) {
                    actualWeight = actualWeight.add(p.getWeightKg());
                }
                if (p.getLengthCm() != null && p.getWidthCm() != null && p.getHeightCm() != null) {
                    totalVolumeCm3 = totalVolumeCm3.add(p.getLengthCm().multiply(p.getWidthCm()).multiply(p.getHeightCm()));
                }
            }
        }
        if (actualWeight.compareTo(BigDecimal.ZERO) == 0 && shipment.getTotalActualWeight() == null) {
            actualWeight = new BigDecimal("2.5");
        }

        if (totalVolumeCm3.compareTo(BigDecimal.ZERO) == 0) {
            BigDecimal unitVolumeCm3 = length.multiply(width).multiply(height);
            totalVolumeCm3 = unitVolumeCm3.multiply(new BigDecimal(shipment.getQuantity()));
        }

        int divisor = shipment.getAppliedVolumetricDivisor() != null
                ? shipment.getAppliedVolumetricDivisor()
                : ((systemSettingService != null && systemSettingService.getVolumetricDivisor() != null)
                ? systemSettingService.getVolumetricDivisor()
                : 5000);
        resp.setAppliedVolumetricDivisor(divisor);

        BigDecimal volumetricWeight = shipment.getTotalVolumetricWeight() != null
                ? shipment.getTotalVolumetricWeight()
                : totalVolumeCm3.divide(new BigDecimal(String.valueOf(divisor)), 2, RoundingMode.HALF_UP);

        BigDecimal effectiveActualWeight = shipment.getTotalActualWeight() != null
                ? shipment.getTotalActualWeight()
                : actualWeight;

        BigDecimal billableWeight = shipment.getBillableWeight() != null
                ? shipment.getBillableWeight()
                : effectiveActualWeight.max(volumetricWeight);

        resp.setLengthCm(length);
        resp.setWidthCm(width);
        resp.setHeightCm(height);
        resp.setWeightKg(effectiveActualWeight);
        resp.setVolumeCm3(totalVolumeCm3);
        resp.setVolumetricWeightKg(volumetricWeight);
        resp.setBillableWeightKg(billableWeight);

        // Waybill summary
        List<Waybill> shipmentWaybills = waybillRepository.findByShipment_ShipmentIdOrderByGeneratedAtDesc(shipment.getShipmentId());
        Waybill waybill = shipmentWaybills.isEmpty() ? null : shipmentWaybills.get(0);
        if (waybill != null) {
            String wbStatusLabel = waybill.getStatus() == com.tnl.logistics.model.WaybillStatus.SIGNED_COMPLETED
                    ? ("ALL_LOST".equals(waybill.getReconciliationOutcome()) ? "Waybill: Closed as All Lost"
                    : "WITH_LOSS".equals(waybill.getReconciliationOutcome()) ? "Waybill: Closed with Loss" : "Waybill: Signed / Completed")
                    : (waybill.getStatus() == com.tnl.logistics.model.WaybillStatus.SENT_TO_HAULER ? "Waybill: Sent to Hauler" : "Waybill: Generated");
            long completedCount = parcels.stream().filter(parcel -> parcel.getCurrentStatus() == ParcelStatus.COMPLETED).count();
            boolean hasClosedWithLoss = "WITH_LOSS".equals(waybill.getReconciliationOutcome())
                    || "ALL_LOST".equals(waybill.getReconciliationOutcome());
            resp.setWaybillStatus(!hasClosedWithLoss && completedCount > 0 && completedCount < parcels.size()
                    ? "Waybills: " + completedCount + " of " + parcels.size() + " completed" : wbStatusLabel);
            resp.setHauler(waybill.getHaulerName());
            resp.setWaybillGeneratedDate(waybill.getGeneratedAt() != null ? waybill.getGeneratedAt().format(DATE_FORMATTER) : "—");
            resp.setSignedBy(waybill.getSignedBy());
        } else {
            resp.setWaybillStatus("Waybill: Not Generated");
            resp.setHauler("—");
            resp.setWaybillGeneratedDate("—");
            resp.setSignedBy(null);
        }

        List<ParcelUnitResponse> unitResponses = parcels.stream().map(p -> new ParcelUnitResponse(
                p.getTrackingId(),
                p.getSeq(),
                shipment.getQuantity(),
                formatStatus(p.getCurrentStatus()),
                p.getLabelStatus() == LabelStatus.PRINTED ? "Printed" : "Pending",
                p.getReprintCount(),
                p.getWeightKg(),
                p.getLengthCm(),
                p.getWidthCm(),
                p.getHeightCm(),
                p.getVolumeCbm()
        )).collect(Collectors.toList());

        resp.setUnits(unitResponses);
        Map<String, Vehicle> historicalDisplayVehicles = findHistoricalDisplayVehicles(parcels);
        Map<String, ParcelUnit> parcelsById = parcels.stream().collect(Collectors.toMap(ParcelUnit::getTrackingId, parcel -> parcel));
        for (ParcelUnitResponse unit : unitResponses) {
            ParcelUnit parcel = parcelsById.get(unit.getTrackingId());
            unit.setLost(parcel.isLost());
            unit.setRevision(parcel.getRevision());
            Vehicle displayVehicle = resolveDisplayVehicle(parcel, historicalDisplayVehicles);
            if (displayVehicle != null) {
                unit.setDisplayVehicleId(displayVehicle.getVehicleId());
                unit.setDisplayVehiclePlate(displayVehicle.getPlateNumber());
            }
            if (!parcel.isLost() && parcel.getCurrentVehicle() != null) {
                unit.setCurrentVehicleId(parcel.getCurrentVehicle().getVehicleId());
                unit.setCurrentVehiclePlate(parcel.getCurrentVehicle().getPlateNumber());
            }
        }
        long lostCount = parcels.stream().filter(ParcelUnit::isLost).count();
        long deliveredCount = parcels.stream().filter(parcel -> !parcel.isLost() && parcel.getCurrentStatus() == ParcelStatus.COMPLETED).count();
        resp.setLostCount(lostCount);
        resp.setDeliveredCount(deliveredCount);
        if (lostCount > 0) {
            resp.setStatusRollup(deliveredCount + " / " + parcels.size() + " Delivered; " + lostCount + " Lost");
            resp.setStatus("With Loss");
        }

        String soaLockNumber = resolveSoaLockNumber(shipment, payments);
        resp.setStatementId(soaLockNumber);
        resp.setSoaLocked(soaLockNumber != null);
        DeleteRestriction deleteRestriction = evaluateDeleteRestriction(shipment, parcels, payments, shipmentWaybills);
        resp.setCanDelete(deleteRestriction == null);
        resp.setDeleteBlockedReason(deleteRestriction != null ? deleteRestriction.message() : null);

        boolean isLegacyShipmentWaybill = shipmentWaybills != null && !shipmentWaybills.isEmpty()
                && parcels.stream().noneMatch(parcel -> parcel.getWaybill() != null);
        for (ParcelUnitResponse unit : unitResponses) {
            ParcelUnit parcel = parcelsById.get(unit.getTrackingId());
            DeleteRestriction dimRestriction = evaluateParcelDimensionEditRestriction(
                    soaLockNumber, parcel, isLegacyShipmentWaybill);
            unit.setCanEditDimensions(dimRestriction == null);
            unit.setEditDimensionsBlockedReason(dimRestriction != null ? dimRestriction.message() : null);
        }

        return resp;
    }

    @Override
    public ShipmentDetailResponse updateShipment(String shipmentId, ShipmentUpdateRequest request) {
        Shipment shipment = lockShipmentForMutation(shipmentId);
        List<Payment> payments = lockPaymentsForShipment(shipmentId);
        String soaLockNumber = resolveSoaLockNumber(shipment, payments);
        boolean isSoaLocked = soaLockNumber != null;

        BigDecimal shippingFee = request.getShippingFee().setScale(2, RoundingMode.HALF_UP);
        BigDecimal otherCharges = request.getOtherCharges().setScale(2, RoundingMode.HALF_UP);
        BigDecimal newTotal = shippingFee.add(otherCharges);

        if (shippingFee.compareTo(MAX_DECIMAL_12_2) > 0
                || otherCharges.compareTo(MAX_DECIMAL_12_2) > 0
                || newTotal.compareTo(MAX_DECIMAL_12_2) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CALCULATION_OVERFLOW: Shipping fee, charges, or total amount exceeds maximum allowed capacity.");
        }

        String requestedClientId = request.getClientId().trim();
        boolean isClientChanged = !Objects.equals(shipment.getClient().getClientId(), requestedClientId);
        boolean isShippingFeeChanged = shipment.getShippingFee() == null
                || shipment.getShippingFee().compareTo(shippingFee) != 0;
        boolean isOtherChargesChanged = shipment.getOtherCharges() == null
                || shipment.getOtherCharges().compareTo(otherCharges) != 0;

        if (isSoaLocked && (isClientChanged || isShippingFeeChanged || isOtherChargesChanged)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "SHIPMENT_SOA_LOCKED: Client and pricing cannot be modified because this shipment is locked in Statement of Account " + soaLockNumber + ".");
        }

        if (isClientChanged) {
            Client targetClient = clientRepository.findById(requestedClientId)
                    .orElseThrow(() -> new IllegalArgumentException("Client not found with ID: " + requestedClientId));
            if (Boolean.FALSE.equals(targetClient.getActive())) {
                throw new IllegalArgumentException("Cannot assign shipment to inactive client: " + targetClient.getName());
            }
            shipment.setClient(targetClient);
            shipment.setRecipientName(targetClient.getName());
            shipment.setRecipientContact(targetClient.getContactNumber());
            shipment.setRecipientAddress(targetClient.getAddress());
            shipment.setAppliedRatePerKilo(resolveRatePerKilo(targetClient));
        }

        BigDecimal totalPaid = payments.stream()
                .map(Payment::getAmountPaid)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        if (newTotal.compareTo(totalPaid) < 0) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, String.format(
                    "TOTAL_BELOW_PAYMENTS: Total amount (%s) cannot be less than recorded payments (%s).",
                    newTotal.toPlainString(),
                    totalPaid.setScale(2, RoundingMode.HALF_UP).toPlainString()));
        }

        shipment.setRoute(request.getRoute() != null && !request.getRoute().isBlank() ? request.getRoute().trim() : null);
        shipment.setDescription(request.getDescription() != null && !request.getDescription().isBlank() ? request.getDescription().trim() : null);
        shipment.setShippingFee(shippingFee);
        shipment.setOtherCharges(otherCharges);
        shipment.setTotalAmount(newTotal);

        shipmentRepository.saveAndFlush(shipment);

        try {
            sseService.broadcastShipmentUpdated(mapToSummaryResponse(shipment));
        } catch (Exception ignored) {}

        return getShipmentById(shipmentId);
    }

    @Override
    public void deleteShipment(String shipmentId) {
        Shipment shipment = lockShipmentForMutation(shipmentId);
        List<Waybill> waybills = lockWaybillsForShipment(shipmentId);
        List<ParcelUnit> parcels = lockParcelsForShipment(shipmentId);
        List<Payment> payments = lockPaymentsForShipment(shipmentId);

        DeleteRestriction restriction = evaluateDeleteRestriction(shipment, parcels, payments, waybills);
        if (restriction != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, restriction.code() + ": " + restriction.message());
        }

        List<String> trackingIds = parcels.stream().map(ParcelUnit::getTrackingId).toList();
        if (trackingEventRepository.existsByParcelUnit_Shipment_ShipmentIdAndStatusNotIn(
                shipmentId, List.of(ParcelStatus.REGISTERED, ParcelStatus.QR_GENERATED))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "SHIPMENT_ALREADY_SCANNED: Shipment cannot be deleted because operational tracking scans have already been recorded.");
        }
        if (!trackingIds.isEmpty() && lossEvents.existsByTrackingIdIn(trackingIds)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "SHIPMENT_HAS_LOST_PARCELS: Shipment cannot be deleted because parcel loss history exists.");
        }
        if (!trackingIds.isEmpty() && waybillReturnScanRepository.existsByParcel_TrackingIdIn(trackingIds)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "SHIPMENT_HAS_WAYBILL: Shipment cannot be deleted because waybill return scan records exist.");
        }

        if (!trackingIds.isEmpty()) {
            trackingEventRepository.deleteByParcelUnit_TrackingIdIn(trackingIds);
            printEventRepository.deleteByParcelUnit_TrackingIdIn(trackingIds);
        }
        printAuditJobRepository.deleteByShipment_ShipmentId(shipmentId);
        if (!parcels.isEmpty()) {
            parcelUnitRepository.deleteAllInBatch(parcels);
        }
        shipmentRepository.deleteByShipmentId(shipmentId);

        try {
            sseService.broadcastShipmentDeleted(shipmentId);
        } catch (Exception ignored) {}
    }

    private Shipment lockShipmentForMutation(String shipmentId) {
        Shipment shipment = shipmentRepository.findByIdForUpdate(shipmentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "SHIPMENT_NOT_FOUND: Shipment not found: " + shipmentId));
        entityManager.refresh(shipment, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        return shipment;
    }

    private List<Waybill> lockWaybillsForShipment(String shipmentId) {
        List<Waybill> waybills = entityManager.createQuery(
                        "select w from Waybill w where w.shipment.shipmentId = :shipmentId order by w.waybillId asc",
                        Waybill.class)
                .setParameter("shipmentId", shipmentId)
                .setLockMode(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
                .getResultList();
        for (Waybill waybill : waybills) {
            entityManager.refresh(waybill, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        }
        return waybills;
    }

    private List<ParcelUnit> lockParcelsForShipment(String shipmentId) {
        List<ParcelUnit> parcels = entityManager.createQuery(
                        "select p from ParcelUnit p where p.shipment.shipmentId = :shipmentId order by p.trackingId asc",
                        ParcelUnit.class)
                .setParameter("shipmentId", shipmentId)
                .setLockMode(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
                .getResultList();
        for (ParcelUnit parcel : parcels) {
            entityManager.refresh(parcel, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        }
        parcels.sort(Comparator.comparingInt(ParcelUnit::getSeq));
        return parcels;
    }

    private List<Payment> lockPaymentsForShipment(String shipmentId) {
        List<Payment> payments = paymentRepository.findByShipmentIdsForUpdate(List.of(shipmentId));
        for (Payment payment : payments) {
            entityManager.refresh(payment, jakarta.persistence.LockModeType.PESSIMISTIC_WRITE);
        }
        return payments;
    }

    private String resolveSoaLockNumber(Shipment shipment, List<Payment> payments) {
        if (shipment.getStatementId() != null && !shipment.getStatementId().isBlank()) {
            return shipment.getStatementId().trim();
        }
        for (Payment payment : payments) {
            if (payment.getStatementId() != null && !payment.getStatementId().isBlank()) {
                return payment.getStatementId().trim();
            }
        }
        return null;
    }

    private DeleteRestriction evaluateDeleteRestriction(
            Shipment shipment,
            List<ParcelUnit> parcels,
            List<Payment> payments,
            List<Waybill> waybills) {
        String soaLockNumber = resolveSoaLockNumber(shipment, payments);
        if (soaLockNumber != null) {
            return new DeleteRestriction(
                    "SHIPMENT_SOA_LOCKED",
                    "Shipment cannot be deleted because it is locked in Statement of Account " + soaLockNumber + ".");
        }
        boolean hasParcelWaybill = parcels.stream().anyMatch(parcel -> parcel.getWaybill() != null);
        if ((waybills != null && !waybills.isEmpty()) || hasParcelWaybill) {
            return new DeleteRestriction(
                    "SHIPMENT_HAS_WAYBILL",
                    "Shipment cannot be deleted because a waybill has already been generated for it.");
        }
        if (payments != null && !payments.isEmpty()) {
            return new DeleteRestriction(
                    "SHIPMENT_HAS_PAYMENTS",
                    "Shipment cannot be deleted because payment records already exist.");
        }
        boolean hasLostParcel = parcels.stream().anyMatch(ParcelUnit::isLost);
        if (hasLostParcel) {
            return new DeleteRestriction(
                    "SHIPMENT_HAS_LOST_PARCELS",
                    "Shipment cannot be deleted because one or more parcel units are marked lost.");
        }
        boolean hasOperationalScan = parcels.stream().anyMatch(parcel ->
                parcel.getCurrentStatus() != ParcelStatus.REGISTERED
                        && parcel.getCurrentStatus() != ParcelStatus.QR_GENERATED);
        if (hasOperationalScan) {
            return new DeleteRestriction(
                    "SHIPMENT_ALREADY_SCANNED",
                    "Shipment cannot be deleted because one or more parcel units have already been scanned past QR Generated.");
        }
        return null;
    }

    private DeleteRestriction evaluateParcelDimensionEditRestriction(
            String soaLockNumber,
            ParcelUnit parcel,
            boolean isLegacyShipmentWaybill) {
        if (soaLockNumber != null) {
            return new DeleteRestriction(
                    "SHIPMENT_SOA_LOCKED",
                    "Parcel dimensions cannot be edited because this shipment is locked in Statement of Account " + soaLockNumber + ".");
        }
        if (parcel.getWaybill() != null || isLegacyShipmentWaybill) {
            return new DeleteRestriction(
                    "PARCEL_HAS_WAYBILL",
                    "Parcel dimensions cannot be edited because this parcel is already assigned to a waybill.");
        }
        return null;
    }

    @Override
    public ShipmentDetailResponse updateParcelUnitDimensions(String trackingId, ParcelUnitDimensionUpdateRequest request) {
        String shipmentId = parcelUnitRepository.findShipmentIdByTrackingId(trackingId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "PARCEL_NOT_FOUND: Parcel unit not found: " + trackingId));

        Shipment shipment = lockShipmentForMutation(shipmentId);
        List<Waybill> waybills = lockWaybillsForShipment(shipmentId);
        List<ParcelUnit> parcels = lockParcelsForShipment(shipmentId);
        List<Payment> payments = lockPaymentsForShipment(shipmentId);

        ParcelUnit targetParcel = parcels.stream()
                .filter(parcel -> Objects.equals(parcel.getTrackingId(), trackingId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "PARCEL_NOT_FOUND: Parcel unit not found: " + trackingId));

        if (request.getExpectedRevision() != null && !request.getExpectedRevision().equals(targetParcel.getRevision())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "PARCEL_REVISION_CONFLICT: Parcel unit changed since you loaded it. Refresh and review again.");
        }

        String soaLockNumber = resolveSoaLockNumber(shipment, payments);
        boolean isLegacyShipmentWaybill = !waybills.isEmpty()
                && parcels.stream().noneMatch(parcel -> parcel.getWaybill() != null);
        DeleteRestriction restriction = evaluateParcelDimensionEditRestriction(
                soaLockNumber, targetParcel, isLegacyShipmentWaybill);
        if (restriction != null) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, restriction.code() + ": " + restriction.message());
        }

        BigDecimal weightKg = request.getWeightKg().setScale(2, RoundingMode.HALF_UP);
        BigDecimal lengthCm = request.getLengthCm().setScale(2, RoundingMode.HALF_UP);
        BigDecimal widthCm = request.getWidthCm().setScale(2, RoundingMode.HALF_UP);
        BigDecimal heightCm = request.getHeightCm().setScale(2, RoundingMode.HALF_UP);

        BigDecimal unitVolumeCm3 = lengthCm.multiply(widthCm).multiply(heightCm);
        BigDecimal unitVolumeCbm = unitVolumeCm3.divide(ONE_MILLION, 4, RoundingMode.HALF_UP);
        if (unitVolumeCbm.compareTo(MAX_CBM_10_4) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    String.format("CALCULATION_OVERFLOW: Parcel volume (%s m³) exceeds maximum allowed storage capacity.", unitVolumeCbm));
        }

        targetParcel.setWeightKg(weightKg);
        targetParcel.setLengthCm(lengthCm);
        targetParcel.setWidthCm(widthCm);
        targetParcel.setHeightCm(heightCm);
        targetParcel.setVolumeCbm(unitVolumeCbm);

        Integer divisor = shipment.getAppliedVolumetricDivisor();
        if (divisor == null || divisor <= 0) {
            Integer configuredDivisor = systemSettingService != null ? systemSettingService.getVolumetricDivisor() : null;
            divisor = (configuredDivisor != null && configuredDivisor > 0) ? configuredDivisor : 5000;
        }
        BigDecimal divisorBd = new BigDecimal(String.valueOf(divisor));

        BigDecimal totalActualWeight = BigDecimal.ZERO;
        BigDecimal totalVolumeCm3 = BigDecimal.ZERO;
        BigDecimal totalBillableWeight = BigDecimal.ZERO;
        for (ParcelUnit parcel : parcels) {
            BigDecimal unitActualWeight = parcel.getWeightKg() != null
                    ? parcel.getWeightKg().setScale(2, RoundingMode.HALF_UP)
                    : BigDecimal.ZERO;
            BigDecimal unitVolume = (parcel.getLengthCm() != null && parcel.getWidthCm() != null && parcel.getHeightCm() != null)
                    ? parcel.getLengthCm().multiply(parcel.getWidthCm()).multiply(parcel.getHeightCm())
                    : BigDecimal.ZERO;
            BigDecimal unitVolumetricWeight = unitVolume.divide(divisorBd, 2, RoundingMode.HALF_UP);
            if (parcel.getWeightKg() != null) {
                totalActualWeight = totalActualWeight.add(parcel.getWeightKg());
            }
            totalVolumeCm3 = totalVolumeCm3.add(unitVolume);
            totalBillableWeight = totalBillableWeight.add(unitActualWeight.max(unitVolumetricWeight));
        }

        BigDecimal roundedActualWeight = totalActualWeight.setScale(2, RoundingMode.HALF_UP);
        BigDecimal totalVolumetricWeight = totalVolumeCm3.divide(divisorBd, 2, RoundingMode.HALF_UP);
        BigDecimal billableWeight = totalBillableWeight.setScale(2, RoundingMode.HALF_UP);

        if (roundedActualWeight.compareTo(MAX_DECIMAL_12_2) > 0
                || totalVolumetricWeight.compareTo(MAX_DECIMAL_12_2) > 0
                || billableWeight.compareTo(MAX_DECIMAL_12_2) > 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "CALCULATION_OVERFLOW: Calculated shipment weight exceeds maximum allowed capacity.");
        }

        shipment.setTotalActualWeight(roundedActualWeight);
        shipment.setTotalVolumetricWeight(totalVolumetricWeight);
        shipment.setBillableWeight(billableWeight);

        if (request.isRecalculateShippingFee()) {
            BigDecimal effectiveRate = shipment.getAppliedRatePerKilo();
            if (effectiveRate == null) {
                effectiveRate = resolveRatePerKilo(shipment.getClient());
            }
            if (effectiveRate == null) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "RATE_PER_KILO_NOT_CONFIGURED: Neither a shipment rate nor an active rate per kilo is configured.");
            }
            BigDecimal recalculatedFee = billableWeight.multiply(effectiveRate)
                    .setScale(2, RoundingMode.HALF_UP)
                    .max(MINIMUM_SHIPPING_FEE);
            BigDecimal otherCharges = shipment.getOtherCharges() != null ? shipment.getOtherCharges() : BigDecimal.ZERO;
            BigDecimal newTotal = recalculatedFee.add(otherCharges);

            if (recalculatedFee.compareTo(MAX_DECIMAL_12_2) > 0 || newTotal.compareTo(MAX_DECIMAL_12_2) > 0) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                        "CALCULATION_OVERFLOW: Calculated shipping fee or total amount exceeds maximum allowed capacity.");
            }

            BigDecimal totalPaid = payments.stream()
                    .map(Payment::getAmountPaid)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            if (newTotal.compareTo(totalPaid) < 0) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, String.format(
                        "TOTAL_BELOW_PAYMENTS: Recalculated total amount (%s) cannot be less than recorded payments (%s).",
                        newTotal.toPlainString(),
                        totalPaid.setScale(2, RoundingMode.HALF_UP).toPlainString()));
            }

            shipment.setShippingFee(recalculatedFee);
            shipment.setTotalAmount(newTotal);
        }

        parcelUnitRepository.saveAndFlush(targetParcel);
        shipmentRepository.saveAndFlush(shipment);

        try {
            sseService.broadcastShipmentUpdated(mapToSummaryResponse(shipment));
        } catch (Exception ignored) {}

        return getShipmentById(shipmentId);
    }

    @Override
    @Transactional(readOnly = true)
    public ParcelUnitDetailResponse getParcelUnitByTrackingId(String trackingId) {
        ParcelUnit parcel = parcelUnitRepository.findById(trackingId)
                .orElseThrow(() -> new IllegalArgumentException("Parcel unit not found: " + trackingId));

        Shipment shipment = parcel.getShipment();
        List<TrackingEvent> events = trackingEventRepository.findByParcelUnit_TrackingIdOrderByEventTimestampAsc(trackingId);

        ParcelUnitDetailResponse resp = new ParcelUnitDetailResponse();
        resp.setTrackingId(parcel.getTrackingId());
        resp.setLost(parcel.isLost());
        resp.setRevision(parcel.getRevision());
        resp.setLossHistory(lossEvents.findByTrackingIdOrderByEventIdAsc(trackingId).stream().map(event -> {
            String actorName = appUserRepository.findById(event.getActorId()).map(AppUser::getFullName).orElse(event.getActorId());
            String formattedPrevStatus = event.getPreviousStatus();
            try {
                formattedPrevStatus = formatStatus(ParcelStatus.valueOf(event.getPreviousStatus()));
            } catch (Exception ignored) {}
            return ParcelLossEventResponse.from(event, actorName, formattedPrevStatus);
        }).toList());
        resp.setWaybillId(parcel.getWaybill() == null ? null : parcel.getWaybill().getWaybillId());
        resp.setPackageIndex(parcel.getSeq());
        resp.setPackageCount(shipment.getQuantity());
        resp.setRecipientName(shipment.getRecipientName());
        resp.setShipmentId(shipment.getShipmentId());
        resp.setStatus(formatStatus(parcel.getCurrentStatus()));
        resp.setLabelStatus(parcel.getLabelStatus() == LabelStatus.PRINTED ? "Printed" : "Pending");
        resp.setClient(shipment.getClient().getName());
        resp.setWeight(parcel.getWeightKg() != null ? parcel.getWeightKg() : BigDecimal.ONE);
        resp.setLengthCm(parcel.getLengthCm());
        resp.setWidthCm(parcel.getWidthCm());
        resp.setHeightCm(parcel.getHeightCm());
        resp.setVolumeCbm(parcel.getVolumeCbm());
        resp.setRoute(shipment.getRoute() != null ? shipment.getRoute() : "Manila → TNL Baguio");

        List<TrackingEventResponse> history = events.stream().map(e -> {
            String vehiclePlate = null;
            if (e.getVehicle() != null) {
                vehiclePlate = e.getVehicle().getPlateNumber() != null ? e.getVehicle().getPlateNumber() : e.getVehicle().getVehicleId();
            }
            return new TrackingEventResponse(
                    formatStatus(e.getStatus()),
                    e.getEventTimestamp().format(DATE_FORMATTER),
                    e.getEventTimestamp().format(TIME_FORMATTER),
                    e.getStaff() != null ? e.getStaff().getFullName() : "Office Staff",
                    null,
                    vehiclePlate,
                    true,
                    e.getEventTimestamp()
            );
        }).collect(Collectors.toList());
        resp.setHistory(history);

        int totalLabelsPrinted = parcel.getLabelStatus() == LabelStatus.PRINTED ? (1 + parcel.getReprintCount()) : 0;

        List<PrintEvent> printEvents = printEventRepository.findByParcelUnit_TrackingIdOrderByPrintTimestampDescPrintIdDesc(trackingId);
        if (!printEvents.isEmpty()) {
            List<PrintEventItemResponse> printEventResponses = printEvents.stream().map(pe -> new PrintEventItemResponse(
                    pe.getKind() == PrintKind.REPRINT ? "Reprint" : "Print",
                    pe.getStaff() != null ? pe.getStaff().getFullName() : "Office Staff",
                    pe.getPrintTimestamp() != null ? pe.getPrintTimestamp().format(DATE_FORMATTER) + " " + pe.getPrintTimestamp().format(TIME_FORMATTER) : "—",
                    pe.getPrinterId()
            )).collect(Collectors.toList());
            resp.setPrintEvents(printEventResponses);
        } else if (parcel.getLabelStatus() == LabelStatus.PRINTED) {
            String fallbackDate = shipment.getDateRegistered() != null
                    ? shipment.getDateRegistered().format(DATE_FORMATTER) + " " + shipment.getDateRegistered().format(TIME_FORMATTER)
                    : "—";
            String fallbackStaff = events.stream()
                    .filter(e -> e.getStaff() != null)
                    .map(e -> e.getStaff().getFullName())
                    .findFirst()
                    .orElse("Office Staff");
            resp.setPrintEvents(List.of(new PrintEventItemResponse("Print", fallbackStaff, fallbackDate, "Brother RJ-2035B")));
        }

        Optional<PrintEvent> latestPrintOpt = printEventRepository.findTopByParcelUnit_TrackingIdOrderByPrintTimestampDescPrintIdDesc(trackingId);
        String printStatus = parcel.getLabelStatus() == LabelStatus.PRINTED ? "Printed" : "Pending";
        String printDate;
        String printStaff;
        String printPrinter;

        if (latestPrintOpt.isPresent()) {
            PrintEvent event = latestPrintOpt.get();
            printDate = event.getPrintTimestamp() != null
                    ? event.getPrintTimestamp().format(DATE_FORMATTER) + " · " + event.getPrintTimestamp().format(TIME_FORMATTER)
                    : "—";
            printStaff = event.getStaff() != null ? event.getStaff().getFullName() : "Office Staff";
            printPrinter = event.getPrinterId() != null ? event.getPrinterId() : "Brother RJ-2035B";
        } else if (parcel.getLabelStatus() == LabelStatus.PRINTED) {
            printDate = shipment.getDateRegistered() != null
                    ? shipment.getDateRegistered().format(DATE_FORMATTER) + " · " + shipment.getDateRegistered().format(TIME_FORMATTER)
                    : "—";
            printStaff = events.stream()
                    .filter(e -> e.getStaff() != null)
                    .map(e -> e.getStaff().getFullName())
                    .findFirst()
                    .orElse("Office Staff");
            printPrinter = "Brother RJ-2035B";
        } else {
            printDate = "—";
            printStaff = "—";
            printPrinter = "—";
        }

        resp.setPrinting(new PrintInfoDto(
                printStatus,
                printDate,
                printStaff,
                printPrinter,
                totalLabelsPrinted > 0 ? totalLabelsPrinted : 0
        ));

        return resp;
    }

    @Override
    public void recordLabelPrint(UUID printJobId, String shipmentId, List<String> packageIds,
                                 String actingStaffUserId, String printerId) {
        Shipment shipment = shipmentRepository.findByIdForUpdate(shipmentId)
                .orElseThrow(() -> new IllegalArgumentException("Shipment not found with ID: " + shipmentId));

        AppUser actingStaff = appUserRepository.findById(actingStaffUserId)
                .orElseThrow(() -> new IllegalArgumentException("Staff user not found: " + actingStaffUserId));

        String assignedPrinter = normalizePrinterId(printerId);
        List<ParcelUnit> parcels = resolvePrintBatch(shipmentId, packageIds);
        List<String> trackingIds = parcels.stream()
                .map(ParcelUnit::getTrackingId)
                .sorted()
                .toList();
        String requestFingerprint = createPrintFingerprint(shipmentId, trackingIds, actingStaffUserId, assignedPrinter);
        String jobId = printJobId.toString();

        Optional<PrintAuditJob> existingJob = printAuditJobRepository.findById(jobId);
        if (existingJob.isPresent()) {
            if (existingJob.get().getRequestFingerprint().equals(requestFingerprint)) {
                return;
            }
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "Print job ID was already used with different audit details");
        }

        PrintAuditJob printAuditJob = printAuditJobRepository.saveAndFlush(
                new PrintAuditJob(jobId, shipment, actingStaff, assignedPrinter, requestFingerprint)
        );

        for (ParcelUnit parcel : parcels) {
            PrintKind printKind;
            if (parcel.getLabelStatus() == LabelStatus.NOT_PRINTED) {
                parcel.setLabelStatus(LabelStatus.PRINTED);
                printKind = PrintKind.PRINT;
            } else {
                parcel.setReprintCount(parcel.getReprintCount() + 1);
                printKind = PrintKind.REPRINT;
            }
            parcelUnitRepository.save(parcel);
            printEventRepository.save(new PrintEvent(
                    parcel, printKind, 1, actingStaff, assignedPrinter, printAuditJob
            ));
        }

        try {
            sseService.broadcastLabelPrint(shipmentId, trackingIds);
        } catch (Exception ignored) {}
    }

    private List<ParcelUnit> resolvePrintBatch(String shipmentId, List<String> packageIds) {
        if (packageIds == null || packageIds.isEmpty()) {
            List<ParcelUnit> allParcels = parcelUnitRepository.findByShipment_ShipmentIdOrderBySeqAsc(shipmentId);
            if (allParcels.isEmpty()) {
                throw new IllegalArgumentException("Shipment has no parcel units: " + shipmentId);
            }
            return allParcels;
        }

        List<String> normalizedIds = packageIds.stream().map(String::trim).toList();
        if (new HashSet<>(normalizedIds).size() != normalizedIds.size()) {
            throw new IllegalArgumentException("Tracking IDs must not contain duplicates");
        }

        List<ParcelUnit> parcels = parcelUnitRepository
                .findByShipment_ShipmentIdAndTrackingIdIn(shipmentId, normalizedIds);
        if (parcels.size() != normalizedIds.size()) {
            throw new IllegalArgumentException("One or more tracking IDs do not belong to shipment: " + shipmentId);
        }
        parcels.sort(Comparator.comparing(ParcelUnit::getSeq));
        return parcels;
    }

    private BigDecimal resolveRatePerKilo(Client client) {
        return client.getRatePerKilo() != null
                ? client.getRatePerKilo()
                : systemSettingService.getRatePerKilo();
    }

    private String normalizePrinterId(String printerId) {
        if (printerId == null || printerId.isBlank()) {
            return null;
        }
        return printerId.trim();
    }

    private String createPrintFingerprint(String shipmentId, List<String> trackingIds,
                                          String staffUserId, String printerId) {
        String canonicalRequest = String.join("\n",
                shipmentId,
                String.join(",", trackingIds),
                staffUserId,
                printerId != null ? printerId : ""
        );
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(canonicalRequest.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }


    private ShipmentSummaryResponse mapToSummaryResponse(
            Shipment s,
            List<ParcelUnit> parcels,
            List<Payment> payments,
            Map<String, TrackingEvent> latestEventWithVehicleByTrackingId,
            Map<String, Vehicle> historicalDisplayVehicles,
            Soa statement
    ) {
        if (parcels == null) parcels = Collections.emptyList();
        if (payments == null) payments = Collections.emptyList();

        BigDecimal totalPaid = payments.stream()
                .map(Payment::getAmountPaid)
                .filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal balance = s.getTotalAmount().subtract(totalPaid);
        if (balance.compareTo(BigDecimal.ZERO) < 0) balance = BigDecimal.ZERO;

        String paymentStr = totalPaid.compareTo(s.getTotalAmount()) >= 0 ? "Paid"
                : (totalPaid.compareTo(BigDecimal.ZERO) > 0 ? "Partial" : "Unpaid");
        boolean isPaid = "Paid".equals(paymentStr);
        boolean isStatementSettled = !isPaid
                && statement != null
                && statement.getOutstandingBalance() != null
                && statement.getOutstandingBalance().compareTo(BigDecimal.ZERO) <= 0;
        String financialStatus = isStatementSettled ? "Settled" : paymentStr;
        BigDecimal collectibleBalance = PaymentCollectibility.calculate(balance, statement);

        RollupStatus rollup = computeRollupStatus(parcels);

        String dateLabel = s.getDateRegistered() != null
                ? s.getDateRegistered().format(DATE_FORMATTER)
                : "Aug 24, 2026";

        String vehicleId = null;
        String vehiclePlate = null;
        for (ParcelUnit p : parcels) {
            if (p.isLost()) continue;
            if (p.getCurrentVehicle() != null) {
                vehicleId = p.getCurrentVehicle().getVehicleId();
                vehiclePlate = p.getCurrentVehicle().getPlateNumber();
                break;
            }
        }
        if (vehicleId == null && !parcels.isEmpty() && latestEventWithVehicleByTrackingId != null) {
            for (ParcelUnit p : parcels) {
                if (p.isLost()) continue;
                TrackingEvent ev = latestEventWithVehicleByTrackingId.get(p.getTrackingId());
                if (ev != null && ev.getVehicle() != null) {
                    vehicleId = ev.getVehicle().getVehicleId();
                    vehiclePlate = ev.getVehicle().getPlateNumber();
                    break;
                }
            }
        }

        String clientId = s.getClient() != null ? s.getClient().getClientId() : null;
        String clientName = s.getClient() != null ? s.getClient().getName() : "—";

        boolean allLabelsPrinted = !parcels.isEmpty() && parcels.stream().allMatch(p -> p.getLabelStatus() == LabelStatus.PRINTED);
        String registeredVia = s.getRegisteredVia() != null ? s.getRegisteredVia().name() : null;

        ShipmentSummaryResponse response = new ShipmentSummaryResponse(
                s.getShipmentId(),
                clientId,
                clientName,
                s.getRecipientName(),
                s.getRecipientContact(),
                s.getQuantity(),
                rollup.overallStatus,
                rollup.statusRollup,
                paymentStr,
                s.getTotalAmount(),
                totalPaid,
                balance,
                s.getRoute() != null ? s.getRoute() : "Manila → TNL Baguio",
                s.getDateRegistered(),
                dateLabel,
                vehicleId,
                vehiclePlate,
                registeredVia,
                allLabelsPrinted
        );
        response.setFinancialStatus(financialStatus);
        response.setDescription(s.getDescription());
        Map<String, Vehicle> currentVehicles = new HashMap<>();
        for (ParcelUnit parcel : parcels) {
            if (!parcel.isLost() && parcel.getCurrentVehicle() != null) {
                Vehicle vehicle = parcel.getCurrentVehicle();
                currentVehicles.putIfAbsent(vehicle.getVehicleId(), vehicle);
            }
        }
        response.setCurrentVehicleCount(currentVehicles.size());
        Map<String, Vehicle> displayVehicles = new HashMap<>();
        for (ParcelUnit parcel : parcels) {
            Vehicle displayVehicle = resolveDisplayVehicle(parcel, historicalDisplayVehicles);
            if (displayVehicle != null) {
                displayVehicles.putIfAbsent(displayVehicle.getVehicleId(), displayVehicle);
            }
        }
        response.setDisplayVehicleCount(displayVehicles.size());
        if (displayVehicles.size() == 1) {
            Vehicle displayVehicle = displayVehicles.values().iterator().next();
            response.setDisplayVehicleId(displayVehicle.getVehicleId());
            response.setDisplayVehiclePlate(displayVehicle.getPlateNumber());
        }
        if (currentVehicles.size() == 1) {
            Vehicle currentVehicle = currentVehicles.values().iterator().next();
            response.setCurrentVehicleId(currentVehicle.getVehicleId());
            response.setCurrentVehiclePlate(currentVehicle.getPlateNumber());
        }
        response.setCollectibleBalance(collectibleBalance);
        response.setStatementId(s.getStatementId());
        response.setLostCount(parcels.stream().filter(ParcelUnit::isLost).count());
        response.setDeliveredCount(parcels.stream().filter(parcel -> !parcel.isLost() && parcel.getCurrentStatus() == ParcelStatus.COMPLETED).count());
        return response;
    }

    private ShipmentSummaryResponse mapToSummaryResponse(Shipment s) {
        List<ParcelUnit> parcels = parcelUnitRepository.findByShipment_ShipmentIdOrderBySeqAsc(s.getShipmentId());
        List<Payment> payments = paymentRepository.findByShipment_ShipmentId(s.getShipmentId());
        Map<String, TrackingEvent> eventMap = new HashMap<>();
        if (!parcels.isEmpty()) {
            List<String> tIds = parcels.stream().map(ParcelUnit::getTrackingId).collect(Collectors.toList());
            List<TrackingEvent> events = trackingEventRepository.findLatestVehicleEvents(tIds);
            for (TrackingEvent ev : events) {
                if (ev.getParcelUnit() != null) {
                    eventMap.put(ev.getParcelUnit().getTrackingId(), ev);
                }
            }
        }
        Soa statement = s.getStatementId() != null && !s.getStatementId().isBlank()
                ? soaRepository.findById(s.getStatementId()).orElse(null)
                : null;
        return mapToSummaryResponse(s, parcels, payments, eventMap, findHistoricalDisplayVehicles(parcels), statement);
    }

    private Map<String, Vehicle> findHistoricalDisplayVehicles(List<ParcelUnit> parcels) {
        List<String> trackingIds = parcels.stream()
                .filter(parcel -> !parcel.isLost() && parcel.getCurrentVehicle() == null)
                .filter(parcel -> parcel.getCurrentStatus() == ParcelStatus.ARRIVED_AT_TNL
                        || parcel.getCurrentStatus() == ParcelStatus.LOADED_TO_HAULER
                        || parcel.getCurrentStatus() == ParcelStatus.COMPLETED)
                .map(ParcelUnit::getTrackingId)
                .toList();
        if (trackingIds.isEmpty()) return Collections.emptyMap();
        return trackingEventRepository.findLatestTruckLoadingEvents(trackingIds).stream()
                .collect(Collectors.toMap(event -> event.getParcelUnit().getTrackingId(), TrackingEvent::getVehicle));
    }

    private Vehicle resolveDisplayVehicle(ParcelUnit parcel, Map<String, Vehicle> historicalDisplayVehicles) {
        if (parcel.isLost()) return null;
        return parcel.getCurrentVehicle() != null
                ? parcel.getCurrentVehicle() : historicalDisplayVehicles.get(parcel.getTrackingId());
    }

    private static class RollupStatus {
        String overallStatus;
        String statusRollup;
        RollupStatus(String overallStatus, String statusRollup) {
            this.overallStatus = overallStatus;
            this.statusRollup = statusRollup;
        }
    }

    private RollupStatus computeRollupStatus(List<ParcelUnit> parcels) {
        if (parcels.isEmpty()) {
            return new RollupStatus("Registered", "0 / 0 Registered");
        }

        int total = parcels.size();
        long lost = parcels.stream().filter(ParcelUnit::isLost).count();
        if (lost > 0) {
            long delivered = parcels.stream().filter(parcel -> !parcel.isLost() && parcel.getCurrentStatus() == ParcelStatus.COMPLETED).count();
            return new RollupStatus("With Loss", delivered + " / " + total + " Delivered; " + lost + " Lost");
        }
        Map<ParcelStatus, Long> counts = parcels.stream()
                .collect(Collectors.groupingBy(ParcelUnit::getCurrentStatus, Collectors.counting()));

        if (counts.containsKey(ParcelStatus.COMPLETED)) {
            long c = counts.get(ParcelStatus.COMPLETED);
            return new RollupStatus(c == total ? "Completed" : "Partially Completed", c + " / " + total + " Completed");
        }
        if (counts.containsKey(ParcelStatus.LOADED_TO_HAULER)) {
            long c = counts.get(ParcelStatus.LOADED_TO_HAULER);
            return new RollupStatus("Loaded to Hauler", c + " / " + total + " Loaded to Hauler");
        }
        if (counts.containsKey(ParcelStatus.ARRIVED_AT_TNL)) {
            long c = counts.get(ParcelStatus.ARRIVED_AT_TNL);
            return new RollupStatus("Arrived in Daet", c + " / " + total + " Arrived in Daet");
        }
        if (counts.containsKey(ParcelStatus.LOADED_ON_TRUCK)) {
            long c = counts.get(ParcelStatus.LOADED_ON_TRUCK);
            return new RollupStatus("Loaded on Truck", c + " / " + total + " Loaded on Truck");
        }
        if (counts.containsKey(ParcelStatus.QR_GENERATED)) {
            long c = counts.get(ParcelStatus.QR_GENERATED);
            return new RollupStatus("QR Generated", c + " / " + total + " QR Generated");
        }

        long c = counts.getOrDefault(ParcelStatus.REGISTERED, (long) total);
        return new RollupStatus("Registered", c + " / " + total + " Registered");
    }

    private String formatStatus(ParcelStatus status) {
        if (status == null) return "Registered";
        switch (status) {
            case QR_GENERATED: return "QR Generated";
            case LOADED_ON_TRUCK: return "Loaded on Truck";
            case ARRIVED_AT_TNL: return "Arrived in Daet";
            case LOADED_TO_HAULER: return "Loaded to Hauler";
            case COMPLETED: return "Completed";
            case REGISTERED:
            default: return "Registered";
        }
    }
}
