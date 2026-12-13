package com.tnl.logistics.service.impl;

import com.tnl.logistics.dto.*;
import com.tnl.logistics.model.*;
import com.tnl.logistics.repository.AppUserRepository;
import com.tnl.logistics.repository.ParcelUnitRepository;
import com.tnl.logistics.repository.TrackingEventRepository;
import com.tnl.logistics.service.SseService;
import com.tnl.logistics.service.TrackingService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Service implementing 5-state parcel status flow, sequential validation,
 * vehicle fleet assignment, append-only audit event logging, and real-time SSE broadcasting.
 */
@Service
@Transactional
public class TrackingServiceImpl implements TrackingService {

    private static final Logger log = LoggerFactory.getLogger(TrackingServiceImpl.class);

    private final ParcelUnitRepository parcelUnitRepository;
    private final TrackingEventRepository trackingEventRepository;
    private final AppUserRepository appUserRepository;
    private final SseService sseService;
    private final TrackingTransitionPolicy transitionPolicy;
    private final com.tnl.logistics.service.ParcelCustodyLocks custodyLocks;
    private final JdbcTemplate jdbcTemplate;

    public TrackingServiceImpl(ParcelUnitRepository parcelUnitRepository,
                               TrackingEventRepository trackingEventRepository,
                               AppUserRepository appUserRepository,
                               SseService sseService,
                               TrackingTransitionPolicy transitionPolicy,
                               com.tnl.logistics.service.ParcelCustodyLocks custodyLocks,
                               JdbcTemplate jdbcTemplate) {
        this.parcelUnitRepository = parcelUnitRepository;
        this.trackingEventRepository = trackingEventRepository;
        this.appUserRepository = appUserRepository;
        this.sseService = sseService;
        this.transitionPolicy = transitionPolicy;
        this.custodyLocks = custodyLocks;
        this.jdbcTemplate = jdbcTemplate;
    }

    @Override
    @Transactional(readOnly = true)
    public TrackingScanContextResponse getScanContext(String trackingId) {
        if (trackingId == null || trackingId.trim().isEmpty()) {
            throw new IllegalArgumentException("Tracking ID is required");
        }
        ParcelUnit parcel = parcelUnitRepository.findByIdWithAssociations(trackingId.trim())
                .orElseThrow(() -> new IllegalArgumentException("Parcel unit not found: " + trackingId));

        ParcelStatus currentStatus = parcel.getCurrentStatus();
        String nextStatusCode = null;
        String nextStatusLabel = null;
        boolean requiresVehicle = false;
        boolean canScan = false;

        switch (currentStatus) {
            case REGISTERED:
                nextStatusCode = ParcelStatus.QR_GENERATED.name();
                nextStatusLabel = formatStatusDisplay(ParcelStatus.QR_GENERATED);
                requiresVehicle = false;
                canScan = true;
                break;
            case QR_GENERATED:
                nextStatusCode = ParcelStatus.LOADED_ON_TRUCK.name();
                nextStatusLabel = formatStatusDisplay(ParcelStatus.LOADED_ON_TRUCK);
                requiresVehicle = true;
                canScan = true;
                break;
            case LOADED_ON_TRUCK:
                nextStatusCode = ParcelStatus.ARRIVED_AT_TNL.name();
                nextStatusLabel = formatStatusDisplay(ParcelStatus.ARRIVED_AT_TNL);
                requiresVehicle = false;
                canScan = true;
                break;
            case ARRIVED_AT_TNL:
                nextStatusCode = ParcelStatus.LOADED_TO_HAULER.name();
                nextStatusLabel = formatStatusDisplay(ParcelStatus.LOADED_TO_HAULER);
                requiresVehicle = false;
                canScan = true;
                break;
            case LOADED_TO_HAULER:
                nextStatusCode = parcel.getWaybill() == null ? ParcelStatus.COMPLETED.name() : null;
                nextStatusLabel = parcel.getWaybill() == null ? formatStatusDisplay(ParcelStatus.COMPLETED) : null;
                requiresVehicle = false;
                canScan = parcel.getWaybill() == null;
                break;
            case COMPLETED:
            default:
                nextStatusCode = null;
                nextStatusLabel = null;
                requiresVehicle = false;
                canScan = false;
                break;
        }

        Shipment shipment = parcel.getShipment();
        String shipmentId = shipment != null ? shipment.getShipmentId() : null;
        Integer packageIndex = parcel.getSeq() != null ? parcel.getSeq() : 1;
        Integer packageCount = (shipment != null && shipment.getQuantity() != null) ? shipment.getQuantity() : 1;
        Vehicle currentVehicle = parcel.getCurrentVehicle();
        String assignedVehicleId = currentVehicle != null ? currentVehicle.getVehicleId() : null;
        String assignedVehiclePlateNumber = currentVehicle != null ? currentVehicle.getPlateNumber() : null;

        TrackingScanContextResponse response = new TrackingScanContextResponse(
                parcel.getTrackingId(),
                shipmentId,
                packageIndex,
                packageCount,
                currentStatus.name(),
                formatStatusDisplay(currentStatus),
                nextStatusCode,
                nextStatusLabel,
                requiresVehicle,
                assignedVehicleId,
                assignedVehiclePlateNumber,
                canScan
        );
        response.setLost(parcel.isLost());
        if (parcel.isLost()) {
            response.setCanScan(false);
            response.setNextStatusCode(null);
            response.setNextStatusLabel(null);
            response.setRequiresVehicle(false);
            response.setScanBlockedReason("Parcel is lost. Admin must mark it found before scanning.");
        }
        return response;
    }

    @Override
    public TrackingScanResponse processStatusScan(TrackingScanRequest request, String actingStaffUserId) {
        if (request == null || request.getTrackingId() == null || request.getTrackingId().trim().isEmpty()) {
            throw new IllegalArgumentException("Tracking ID is required");
        }
        if (request.getTargetStatus() == null) {
            throw new IllegalArgumentException("Target status is required");
        }

        AppUser actingStaff = requireActingStaff(actingStaffUserId);
        requireStaffAuthorization(actingStaff, request.getTargetStatus());

        String normalizedTrackingId = request.getTrackingId().trim();
        String normalizedVehicleId = request.getVehicleId() != null ? request.getVehicleId().trim() : null;

        if (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK) {
            if (normalizedVehicleId == null || normalizedVehicleId.isEmpty()) {
                throw new IllegalArgumentException("A valid vehicleId is required when transitioning to LOADED_ON_TRUCK");
            }
        }

        ParcelUnit parcel = lockScanParcels(List.of(normalizedTrackingId)).get(0);

        TrackingTransitionPolicy.Decision decision = transitionPolicy.decide(parcel.getCurrentStatus(), request.getTargetStatus(),
                vehicleId(parcel.getCurrentVehicle()), normalizedVehicleId);
        requireOnlineDecision(decision, parcel, request.getTargetStatus(), normalizedVehicleId);

        // Pre-validate vehicle entity only if transitioning
        Vehicle resolvedVehicle = null;
        if (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK && decision.kind() == TrackingTransitionPolicy.DecisionKind.APPLY) {
            resolvedVehicle = requireOnlineVehicle(normalizedVehicleId);
        }

        ScanTransitionResult result = processStatusScanInternal(
                parcel,
                request.getTargetStatus(),
                normalizedVehicleId,
                resolvedVehicle,
                request.getRemarks(),
                actingStaff
        );

        if (result.isTransitionApplied()) {
            registerBroadcastsAfterCommit(Collections.singletonList(result.getResponse()));
        }

        return result.getResponse();
    }

    @Override
    public List<TrackingScanResponse> processBatchScan(BatchTrackingScanRequest request, String actingStaffUserId) {
        if (request == null || request.getTrackingIds() == null || request.getTrackingIds().isEmpty()) {
            throw new IllegalArgumentException("At least one tracking ID must be provided");
        }
        if (request.getTrackingIds().size() > 100) {
            throw new IllegalArgumentException("Batch scan cannot exceed 100 tracking IDs");
        }
        if (request.getTargetStatus() == null) {
            throw new IllegalArgumentException("Target status is required");
        }

        AppUser actingStaff = requireActingStaff(actingStaffUserId);
        requireStaffAuthorization(actingStaff, request.getTargetStatus());

        String normalizedVehicleId = request.getVehicleId() != null ? request.getVehicleId().trim() : null;
        if (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK) {
            if (normalizedVehicleId == null || normalizedVehicleId.isEmpty()) {
                throw new IllegalArgumentException("A valid vehicleId is required when transitioning to LOADED_ON_TRUCK");
            }
        }

        List<String> rawIds = request.getTrackingIds();
        List<String> normalizedIds = new ArrayList<>(rawIds.size());
        Set<String> seen = new HashSet<>();
        for (String raw : rawIds) {
            if (raw == null || raw.trim().isEmpty()) {
                throw new IllegalArgumentException("Tracking ID must not be blank");
            }
            String trimmed = raw.trim();
            if (!seen.add(trimmed)) {
                throw new IllegalArgumentException("Duplicate tracking ID in batch: " + trimmed);
            }
            normalizedIds.add(trimmed);
        }

        // Acquire parcel locks in sorted Tracking ID order to prevent deadlocks
        List<String> sortedIds = new ArrayList<>(normalizedIds);
        Collections.sort(sortedIds);
        Map<String, ParcelUnit> lockedParcels = new HashMap<>();
        for (ParcelUnit parcel : lockScanParcels(sortedIds)) {
            lockedParcels.put(parcel.getTrackingId(), parcel);
        }

        // Pre-validate all transitions before mutating entities
        boolean hasNewTransition = false;
        Map<String, TrackingTransitionPolicy.Decision> decisionsById = new HashMap<>(normalizedIds.size());
        Set<String> distinctShipmentIds = new LinkedHashSet<>();
        for (String id : normalizedIds) {
            ParcelUnit parcel = lockedParcels.get(id);
            if (request.getTargetStatus() == ParcelStatus.COMPLETED && parcel.getWaybill() != null) {
                throw new IllegalStateException("Assigned parcel can only be completed through its returned waybill");
            }
            TrackingTransitionPolicy.Decision decision = transitionPolicy.decide(parcel.getCurrentStatus(), request.getTargetStatus(),
                    vehicleId(parcel.getCurrentVehicle()), normalizedVehicleId);
            requireOnlineDecision(decision, parcel, request.getTargetStatus(), normalizedVehicleId);
            decisionsById.put(id, decision);
            if (parcel.getShipment() != null) {
                distinctShipmentIds.add(parcel.getShipment().getShipmentId());
            }
            hasNewTransition |= decision.kind() == TrackingTransitionPolicy.DecisionKind.APPLY;
        }

        // Resolve vehicle only once if at least one parcel needs a new LOADED_ON_TRUCK transition
        Vehicle resolvedVehicle = null;
        if (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK && hasNewTransition) {
            resolvedVehicle = requireOnlineVehicle(normalizedVehicleId);
        }

        // Pre-fetch all parcels for affected shipments in 1 query for O(1) rollup computation
        Map<String, List<ParcelUnit>> parcelsByShipment = new HashMap<>();
        if (!distinctShipmentIds.isEmpty()) {
            for (ParcelUnit unit : parcelUnitRepository.findByShipment_ShipmentIdInOrderBySeqAsc(distinctShipmentIds)) {
                String sid = unit.getShipment() != null ? unit.getShipment().getShipmentId() : null;
                if (sid != null) {
                    parcelsByShipment.computeIfAbsent(sid, k -> new ArrayList<>()).add(unit);
                }
            }
        }

        String finalRemarks = (request.getRemarks() != null && !request.getRemarks().trim().isEmpty())
                ? request.getRemarks().trim()
                : "Status scan updated to " + formatStatus(request.getTargetStatus());
        LocalDateTime batchTimestamp = LocalDateTime.now();

        List<ParcelUnit> modifiedParcels = new ArrayList<>();
        List<Object[]> eventBatchArgs = new ArrayList<>();
        Map<String, ParcelStatus> previousStatusById = new HashMap<>(normalizedIds.size());

        // Mutate locked parcels in memory and collect batched audit events
        for (String id : normalizedIds) {
            ParcelUnit parcel = lockedParcels.get(id);
            ParcelStatus previousStatus = parcel.getCurrentStatus();
            previousStatusById.put(id, previousStatus);
            TrackingTransitionPolicy.Decision decision = decisionsById.get(id);
            if (decision.kind() != TrackingTransitionPolicy.DecisionKind.APPLY) {
                continue;
            }

            Vehicle assignedVehicle = null;
            if (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK) {
                assignedVehicle = resolvedVehicle;
                parcel.setCurrentVehicle(assignedVehicle);
            } else if (request.getTargetStatus() == ParcelStatus.ARRIVED_AT_TNL
                    || request.getTargetStatus() == ParcelStatus.LOADED_TO_HAULER) {
                parcel.setCurrentVehicle(null);
            }

            parcel.setCurrentStatus(request.getTargetStatus());
            modifiedParcels.add(parcel);
            eventBatchArgs.add(new Object[]{
                    parcel.getTrackingId(),
                    request.getTargetStatus().name(),
                    assignedVehicle != null ? assignedVehicle.getVehicleId() : null,
                    actingStaff.getUserId(),
                    finalRemarks,
                    java.sql.Timestamp.valueOf(batchTimestamp)
            });
        }

        if (!modifiedParcels.isEmpty()) {
            parcelUnitRepository.saveAll(modifiedParcels);
            jdbcTemplate.batchUpdate(
                    "INSERT INTO tracking_event (tracking_id, status, vehicle_id, staff_id, remarks, event_timestamp) " +
                    "VALUES (?, ?, ?, ?, ?, ?)",
                    eventBatchArgs
            );
        }

        // Compute rollup once per distinct shipment from updated managed entities
        Map<String, String> rollupByShipment = new HashMap<>(distinctShipmentIds.size());
        for (String sid : distinctShipmentIds) {
            rollupByShipment.put(sid, computeRollupFromParcels(parcelsByShipment.getOrDefault(sid, List.of())));
        }

        List<TrackingScanResponse> responses = new ArrayList<>(normalizedIds.size());
        List<TrackingScanResponse> newlyTransitioned = new ArrayList<>();

        for (String id : normalizedIds) {
            ParcelUnit parcel = lockedParcels.get(id);
            ParcelStatus previousStatus = previousStatusById.get(id);
            boolean applied = decisionsById.get(id).kind() == TrackingTransitionPolicy.DecisionKind.APPLY;
            Vehicle vehicleForResp = applied
                    ? (request.getTargetStatus() == ParcelStatus.LOADED_ON_TRUCK ? resolvedVehicle : null)
                    : parcel.getCurrentVehicle();
            String sid = parcel.getShipment() != null ? parcel.getShipment().getShipmentId() : null;
            String rollup = sid != null ? rollupByShipment.getOrDefault(sid, "0 / 0 Registered") : "0 / 0 Registered";

            TrackingScanResponse response = new TrackingScanResponse(
                    parcel.getTrackingId(),
                    formatStatus(previousStatus),
                    formatStatus(request.getTargetStatus()),
                    previousStatus.name(),
                    request.getTargetStatus().name(),
                    applied,
                    vehicleForResp != null ? vehicleForResp.getVehicleId() : null,
                    vehicleForResp != null ? vehicleForResp.getPlateNumber() : null,
                    batchTimestamp,
                    actingStaff.getFullName(),
                    sid,
                    rollup
            );
            responses.add(response);
            if (applied) {
                newlyTransitioned.add(response);
            }
        }

        if (!newlyTransitioned.isEmpty()) {
            registerBroadcastsAfterCommit(newlyTransitioned);
        }

        return responses;
    }

    private ScanTransitionResult processStatusScanInternal(
            ParcelUnit parcel,
            ParcelStatus targetStatus,
            String requestedVehicleId,
            Vehicle resolvedVehicle,
            String remarks,
            AppUser actingStaff) {

        ParcelStatus currentStatus = parcel.getCurrentStatus();
        if (targetStatus == ParcelStatus.COMPLETED && parcel.getWaybill() != null) {
            throw new IllegalStateException("Assigned parcel can only be completed through its returned waybill");
        }
        TrackingTransitionPolicy.Decision decision = transitionPolicy.decide(currentStatus, targetStatus,
                vehicleId(parcel.getCurrentVehicle()), requestedVehicleId);
        requireOnlineDecision(decision, parcel, targetStatus, requestedVehicleId);

        // 1. Idempotent check: Parcel is already at target status
        if (decision.kind() == TrackingTransitionPolicy.DecisionKind.ALREADY_APPLIED) {
            String rollup = computeRollupForShipment(parcel.getShipment());
            Vehicle v = parcel.getCurrentVehicle();
            TrackingScanResponse resp = new TrackingScanResponse(
                    parcel.getTrackingId(),
                    formatStatus(currentStatus),
                    formatStatus(targetStatus),
                    currentStatus.name(),
                    targetStatus.name(),
                    false,
                    v != null ? v.getVehicleId() : null,
                    v != null ? v.getPlateNumber() : null,
                    LocalDateTime.now(),
                    actingStaff.getFullName(),
                    parcel.getShipment().getShipmentId(),
                    rollup
            );
            return new ScanTransitionResult(resp, false);
        }

        // 2. Handle Vehicle Association & Validation
        Vehicle assignedVehicle = null;
        if (targetStatus == ParcelStatus.LOADED_ON_TRUCK) {
            assignedVehicle = resolvedVehicle;
            parcel.setCurrentVehicle(assignedVehicle);
        } else if (targetStatus == ParcelStatus.ARRIVED_AT_TNL || targetStatus == ParcelStatus.LOADED_TO_HAULER) {
            parcel.setCurrentVehicle(null);
        }

        // 3. Update Current Status & Save Entity
        parcel.setCurrentStatus(targetStatus);
        parcelUnitRepository.save(parcel);

        // 4. Append-only Tracking Audit Event
        String finalRemarks = (remarks != null && !remarks.trim().isEmpty())
                ? remarks.trim()
                : "Status scan updated to " + formatStatus(targetStatus);
        TrackingEvent event = new TrackingEvent(
                parcel,
                targetStatus,
                assignedVehicle,
                actingStaff,
                finalRemarks
        );
        trackingEventRepository.save(event);

        // 5. Compute Updated Rollup for Shipment
        String rollup = computeRollupForShipment(parcel.getShipment());

        TrackingScanResponse response = new TrackingScanResponse(
                parcel.getTrackingId(),
                formatStatus(currentStatus),
                formatStatus(targetStatus),
                currentStatus.name(),
                targetStatus.name(),
                true,
                assignedVehicle != null ? assignedVehicle.getVehicleId() : null,
                assignedVehicle != null ? assignedVehicle.getPlateNumber() : null,
                event.getEventTimestamp() != null ? event.getEventTimestamp() : LocalDateTime.now(),
                actingStaff.getFullName(),
                parcel.getShipment().getShipmentId(),
                rollup
        );

        return new ScanTransitionResult(response, true);
    }

    private void registerBroadcastsAfterCommit(List<TrackingScanResponse> responses) {
        if (responses == null || responses.isEmpty()) {
            return;
        }
        for (TrackingScanResponse resp : responses) {
            try {
                sseService.broadcastTrackingScan(resp);
            } catch (Exception ex) {
                log.warn("Failed to broadcast tracking scan SSE for {}: {}", resp.getTrackingId(), ex.getMessage());
            }
        }
    }

    private Vehicle requireOnlineVehicle(String requestedVehicleId) {
        TrackingTransitionPolicy.VehicleResolution resolution = transitionPolicy.resolveActiveVehicle(requestedVehicleId);
        if (resolution.kind() == TrackingTransitionPolicy.VehicleKind.NOT_FOUND) {
            throw new IllegalArgumentException("Vehicle not found: " + requestedVehicleId);
        }
        if (resolution.kind() == TrackingTransitionPolicy.VehicleKind.INACTIVE) {
            throw new IllegalStateException("Vehicle " + requestedVehicleId + " is inactive and cannot be assigned to shipments");
        }
        return resolution.vehicle();
    }

    private List<ParcelUnit> lockScanParcels(List<String> trackingIds) {
        try {
            return custodyLocks.lockParcels(trackingIds);
        } catch (ResponseStatusException exception) {
            if (exception.getStatusCode() == HttpStatus.NOT_FOUND) {
                throw new IllegalArgumentException("Parcel unit not found");
            }
            throw exception;
        }
    }

    private AppUser requireActingStaff(String actingStaffUserId) {
        return appUserRepository.findById(actingStaffUserId)
                .orElseThrow(() -> new IllegalArgumentException("Staff user not found: " + actingStaffUserId));
    }

    private void requireStaffAuthorization(AppUser actingStaff, ParcelStatus targetStatus) {
        TrackingTransitionPolicy.StaffAuthorizationDecision decision =
                transitionPolicy.decideStaffAuthorization(actingStaff.getRole(), targetStatus);
        if (decision == TrackingTransitionPolicy.StaffAuthorizationDecision.DENIED) {
            throw new AccessDeniedException("Staff role is not permitted to perform this tracking transition");
        }
    }

    private static String vehicleId(Vehicle vehicle) {
        return vehicle == null ? null : vehicle.getVehicleId();
    }

    private void requireOnlineDecision(TrackingTransitionPolicy.Decision decision, ParcelUnit parcel,
                                       ParcelStatus target, String requestedVehicleId) {
        if (parcel.isLost()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Parcel is lost. Admin must mark it found before scanning.");
        }
        if (target == ParcelStatus.COMPLETED && parcel.getWaybill() != null) {
            throw new IllegalStateException("Assigned parcel can only be completed through its returned waybill");
        }
        if (decision.kind() == TrackingTransitionPolicy.DecisionKind.VEHICLE_MISMATCH) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    String.format("Parcel %s is already LOADED_ON_TRUCK with vehicle %s, cannot assign different vehicle %s",
                            parcel.getTrackingId(), vehicleId(parcel.getCurrentVehicle()), requestedVehicleId));
        }
        if (decision.kind() == TrackingTransitionPolicy.DecisionKind.STALE_STATE
                || decision.kind() == TrackingTransitionPolicy.DecisionKind.INVALID_TRANSITION) {
            throwInvalidOnlineTransition(parcel.getCurrentStatus(), target, parcel.getTrackingId());
        }
    }

    private void throwInvalidOnlineTransition(ParcelStatus current, ParcelStatus target, String trackingId) {
        switch (current) {
            case REGISTERED:
                if (target != ParcelStatus.QR_GENERATED) {
                    throw new IllegalStateException(String.format(
                            "Invalid status transition for %s: Cannot move from REGISTERED directly to %s. Expected next status is QR_GENERATED.",
                            trackingId, target));
                }
                break;
            case QR_GENERATED:
                if (target != ParcelStatus.LOADED_ON_TRUCK) {
                    throw new IllegalStateException(String.format(
                            "Invalid status transition for %s: Cannot move from QR_GENERATED directly to %s. Expected next status is LOADED_ON_TRUCK.",
                            trackingId, target));
                }
                break;
            case LOADED_ON_TRUCK:
                if (target != ParcelStatus.ARRIVED_AT_TNL) {
                    throw new IllegalStateException(String.format(
                            "Invalid status transition for %s: Cannot move from LOADED_ON_TRUCK directly to %s. Expected next status is ARRIVED_AT_TNL.",
                            trackingId, target));
                }
                break;
            case ARRIVED_AT_TNL:
                if (target != ParcelStatus.LOADED_TO_HAULER) {
                    throw new IllegalStateException(String.format(
                            "Invalid status transition for %s: Cannot move from ARRIVED_AT_TNL directly to %s. Expected next status is LOADED_TO_HAULER.",
                            trackingId, target));
                }
                break;
            case LOADED_TO_HAULER:
                if (target != ParcelStatus.COMPLETED) {
                    throw new IllegalStateException(String.format(
                            "Invalid status transition for %s: Cannot move from LOADED_TO_HAULER directly to %s. Expected next status is COMPLETED.",
                            trackingId, target));
                }
                break;
            case COMPLETED:
                throw new IllegalStateException(String.format(
                        "Parcel %s is already in terminal state COMPLETED. No further status transitions allowed.",
                        trackingId));
            default:
                break;
        }
    }

    private String computeRollupForShipment(Shipment shipment) {
        if (shipment == null) return "0 / 0 Registered";
        List<ParcelUnit> parcels = parcelUnitRepository.findByShipment_ShipmentIdOrderBySeqAsc(shipment.getShipmentId());
        return computeRollupFromParcels(parcels);
    }

    private String computeRollupFromParcels(List<ParcelUnit> parcels) {
        if (parcels == null || parcels.isEmpty()) return "0 / 0 Registered";

        int total = parcels.size();
        long lostCount = parcels.stream().filter(ParcelUnit::isLost).count();
        if (lostCount > 0) {
            long delivered = parcels.stream().filter(parcel -> !parcel.isLost() && parcel.getCurrentStatus() == ParcelStatus.COMPLETED).count();
            return delivered + " / " + total + " Delivered; " + lostCount + " Lost";
        }
        Map<ParcelStatus, Long> counts = parcels.stream()
                .collect(Collectors.groupingBy(ParcelUnit::getCurrentStatus, Collectors.counting()));

        if (counts.containsKey(ParcelStatus.COMPLETED)) {
            return counts.get(ParcelStatus.COMPLETED) + " / " + total + " Completed";
        }
        if (counts.containsKey(ParcelStatus.LOADED_TO_HAULER)) {
            return counts.get(ParcelStatus.LOADED_TO_HAULER) + " / " + total + " Loaded to Hauler";
        }
        if (counts.containsKey(ParcelStatus.ARRIVED_AT_TNL)) {
            return counts.get(ParcelStatus.ARRIVED_AT_TNL) + " / " + total + " Arrived in Daet";
        }
        if (counts.containsKey(ParcelStatus.LOADED_ON_TRUCK)) {
            return counts.get(ParcelStatus.LOADED_ON_TRUCK) + " / " + total + " Loaded on Truck";
        }
        if (counts.containsKey(ParcelStatus.QR_GENERATED)) {
            return counts.get(ParcelStatus.QR_GENERATED) + " / " + total + " QR Generated";
        }

        long c = counts.getOrDefault(ParcelStatus.REGISTERED, (long) total);
        return c + " / " + total + " Registered";
    }

    @Override
    @Transactional(readOnly = true)
    public Page<TrackingLogEntryResponse> getTrackingLogs(String search, ParcelStatus status,
                                                          LocalDate startDate, LocalDate endDate,
                                                          Pageable pageable) {
        String cleanSearch = (search != null && !search.trim().isEmpty()) ? search.trim() : null;

        LocalDateTime startDateTime = (startDate != null) ? startDate.atStartOfDay() : null;
        LocalDateTime endDateTime = (endDate != null) ? endDate.atTime(23, 59, 59, 999999999) : null;

        int pageNumber = (pageable != null) ? Math.max(0, pageable.getPageNumber()) : 0;
        int pageSize = (pageable != null) ? Math.min(500, Math.max(1, pageable.getPageSize())) : 25;
        org.springframework.data.domain.Pageable clampedPageable = org.springframework.data.domain.PageRequest.of(
                pageNumber, pageSize,
                org.springframework.data.domain.Sort.by(org.springframework.data.domain.Sort.Order.desc("eventTimestamp"), org.springframework.data.domain.Sort.Order.desc("eventId")));

        Page<TrackingEvent> eventsPage = trackingEventRepository.findAdminTrackingEvents(
                cleanSearch, status, startDateTime, endDateTime, clampedPageable);

        DateTimeFormatter formatter = DateTimeFormatter.ofPattern("MMM d, yyyy · h:mm a", Locale.ENGLISH);

        return eventsPage.map(event -> {
            ParcelUnit parcel = event.getParcelUnit();
            Shipment shipment = (parcel != null) ? parcel.getShipment() : null;
            AppUser staff = event.getStaff();
            Vehicle vehicle = event.getVehicle();

            String packageDisplay = (parcel != null && shipment != null && shipment.getQuantity() != null)
                    ? parcel.getSeq() + " of " + shipment.getQuantity()
                    : "1 of 1";

            String formattedTimestamp = (event.getEventTimestamp() != null)
                    ? event.getEventTimestamp().format(formatter)
                    : "";

            String statusDisplay = formatStatusDisplay(event.getStatus());

            return new TrackingLogEntryResponse(
                    event.getEventId(),
                    (parcel != null) ? parcel.getTrackingId() : null,
                    (shipment != null) ? shipment.getShipmentId() : null,
                    packageDisplay,
                    (event.getStatus() != null) ? event.getStatus().name() : null,
                    statusDisplay,
                    (vehicle != null) ? vehicle.getVehicleId() : null,
                    (vehicle != null) ? vehicle.getPlateNumber() : null,
                    (staff != null) ? staff.getUsername() : null,
                    (staff != null) ? staff.getFullName() : null,
                    (staff != null && staff.getRole() != null) ? staff.getRole().name() : null,
                    event.getRemarks(),
                    event.getEventTimestamp(),
                    formattedTimestamp
            );
        });
    }

    @Override
    @Transactional(readOnly = true)
    public TrackingMetricsResponse getTodayTrackingMetrics() {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(23, 59, 59, 999999999);

        com.tnl.logistics.repository.TodayTrackingMetricsSummary summary =
                trackingEventRepository.getTodayTrackingMetricsSummary(startOfDay, endOfDay);
        if (summary == null) {
            return new TrackingMetricsResponse(0L, 0L, 0L, 0L);
        }

        long totalScans = summary.getTodayTotalScans() != null ? summary.getTodayTotalScans() : 0L;
        long activeCouriers = summary.getActiveCouriersCount() != null ? summary.getActiveCouriersCount() : 0L;
        long loadedOnTruck = summary.getLoadedOnTruckToday() != null ? summary.getLoadedOnTruckToday() : 0L;
        long handedToHauler = summary.getHandedToHaulerToday() != null ? summary.getHandedToHaulerToday() : 0L;

        return new TrackingMetricsResponse(totalScans, activeCouriers, loadedOnTruck, handedToHauler);
    }

    @Override
    @Transactional(readOnly = true)
    public Page<PersonalTrackingEventResponse> getPersonalTrackingEvents(
            String actingStaffUserId,
            String search,
            ParcelStatus status,
            Pageable pageable) {
        return trackingEventRepository.findPersonalEvents(
                actingStaffUserId, normalizePersonalHistorySearch(search), status, pageable)
                .map(this::mapToPersonalTrackingEventResponse);
    }

    @Override
    @Transactional(readOnly = true)
    public org.springframework.data.domain.Slice<PersonalTrackingEventResponse> getPersonalTrackingEventSlice(
            String actingStaffUserId, String search, ParcelStatus status, Pageable pageable) {
        return trackingEventRepository.findPersonalEventSlice(
                actingStaffUserId, normalizePersonalHistorySearch(search), status, pageable)
                .map(this::mapToPersonalTrackingEventResponse);
    }

    private String normalizePersonalHistorySearch(String search) {
        String cleanSearch = (search != null && !search.trim().isEmpty()) ? search.trim() : null;
        if (cleanSearch != null && cleanSearch.length() > 50) {
            cleanSearch = cleanSearch.substring(0, 50);
        }

        return cleanSearch;
    }

    @Override
    @Transactional(readOnly = true)
    public PersonalScanMetricsResponse getPersonalScanMetrics(String actingStaffUserId) {
        LocalDate today = LocalDate.now();
        LocalDateTime startOfDay = today.atStartOfDay();
        LocalDateTime endOfDay = today.atTime(23, 59, 59, 999999999);

        List<Object[]> rows = trackingEventRepository.countPersonalEventsByStatusBetween(
                actingStaffUserId, startOfDay, endOfDay);

        long totalScans = 0;
        long loadedOnTruck = 0;
        long arrivedAtTnl = 0;
        long handedToHauler = 0;

        for (Object[] row : rows) {
            ParcelStatus status = (ParcelStatus) row[0];
            long count = ((Number) row[1]).longValue();
            totalScans += count;
            if (status == ParcelStatus.LOADED_ON_TRUCK) {
                loadedOnTruck = count;
            } else if (status == ParcelStatus.ARRIVED_AT_TNL) {
                arrivedAtTnl = count;
            } else if (status == ParcelStatus.LOADED_TO_HAULER) {
                handedToHauler = count;
            }
        }

        return new PersonalScanMetricsResponse(today, totalScans, loadedOnTruck, arrivedAtTnl, handedToHauler);
    }

    @Override
    @Transactional(readOnly = true)
    public PersonalParcelHistoryResponse getPersonalParcelHistory(String actingStaffUserId, String trackingId) {
        if (trackingId == null || trackingId.trim().isEmpty()) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Tracking ID is required");
        }
        String cleanTrackingId = trackingId.trim();

        if (!trackingEventRepository.hasStaffScannedParcel(cleanTrackingId, actingStaffUserId)) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND,
                    "Parcel unit not found in personal scan history");
        }

        ParcelUnit parcel = parcelUnitRepository.findById(cleanTrackingId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND,
                        "Parcel unit not found in personal scan history"));

        List<TrackingEvent> events = trackingEventRepository.findPersonalEventsForParcel(
                cleanTrackingId, actingStaffUserId);

        List<PersonalTrackingEventResponse> eventResponses = events.stream()
                .map(this::mapToPersonalTrackingEventResponse)
                .collect(Collectors.toList());

        Shipment shipment = parcel.getShipment();
        String shipmentId = shipment != null ? shipment.getShipmentId() : null;
        Integer packageIndex = parcel.getSeq() != null ? parcel.getSeq() : 1;
        Integer packageCount = (shipment != null && shipment.getQuantity() != null) ? shipment.getQuantity() : 1;

        Vehicle currentVehicle = parcel.getCurrentVehicle();
        String currentVehicleId = currentVehicle != null ? currentVehicle.getVehicleId() : null;
        String currentVehiclePlateNumber = currentVehicle != null ? currentVehicle.getPlateNumber() : null;

        String currentStatusCode = parcel.getCurrentStatus() != null ? parcel.getCurrentStatus().name() : null;
        String currentStatusDisplay = formatStatusDisplay(parcel.getCurrentStatus());
        String labelStatusCode = parcel.getLabelStatus() != null ? parcel.getLabelStatus().name() : LabelStatus.NOT_PRINTED.name();
        String labelStatusDisplay = formatLabelStatus(parcel.getLabelStatus());

        PersonalParcelHistoryResponse response = new PersonalParcelHistoryResponse(
                parcel.getTrackingId(),
                shipmentId,
                packageIndex,
                packageCount,
                currentStatusCode,
                currentStatusDisplay,
                labelStatusCode,
                labelStatusDisplay,
                currentVehicleId,
                currentVehiclePlateNumber,
                eventResponses
        );
        response.setLost(parcel.isLost());
        return response;
    }

    private PersonalTrackingEventResponse mapToPersonalTrackingEventResponse(TrackingEvent event) {
        ParcelUnit parcel = event.getParcelUnit();
        Shipment shipment = parcel != null ? parcel.getShipment() : null;
        Vehicle vehicle = event.getVehicle();

        String trackingId = parcel != null ? parcel.getTrackingId() : null;
        String shipmentId = shipment != null ? shipment.getShipmentId() : null;
        Integer packageIndex = parcel != null && parcel.getSeq() != null ? parcel.getSeq() : 1;
        Integer packageCount = (shipment != null && shipment.getQuantity() != null) ? shipment.getQuantity() : 1;
        String statusCode = event.getStatus() != null ? event.getStatus().name() : null;
        String statusDisplay = formatStatusDisplay(event.getStatus());
        String vehicleId = vehicle != null ? vehicle.getVehicleId() : null;
        String vehiclePlateNumber = vehicle != null ? vehicle.getPlateNumber() : null;
        LocalDateTime timestamp = event.getEventTimestamp();
        return new PersonalTrackingEventResponse(
                event.getEventId(),
                trackingId,
                shipmentId,
                packageIndex,
                packageCount,
                statusCode,
                statusDisplay,
                vehicleId,
                vehiclePlateNumber,
                timestamp
        );
    }

    private String formatLabelStatus(LabelStatus labelStatus) {
        if (labelStatus == null) return "Pending";
        switch (labelStatus) {
            case PRINTED: return "Printed";
            case REPRINTED: return "Reprinted";
            case NOT_PRINTED:
            default: return "Pending";
        }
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

    private String formatStatusDisplay(ParcelStatus status) {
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

    private static class ScanTransitionResult {
        private final TrackingScanResponse response;
        private final boolean transitionApplied;

        public ScanTransitionResult(TrackingScanResponse response, boolean transitionApplied) {
            this.response = response;
            this.transitionApplied = transitionApplied;
        }

        public TrackingScanResponse getResponse() {
            return response;
        }

        public boolean isTransitionApplied() {
            return transitionApplied;
        }
    }
}
