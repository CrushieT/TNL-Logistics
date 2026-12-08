package com.tnl.logistics.controller;

import com.tnl.logistics.dto.*;
import com.tnl.logistics.service.ShipmentService;
import jakarta.validation.Valid;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/**
 * Controller handling shipment registration, paginated listing, and detail inspection.
 */
@RestController
@RequestMapping("/api/v1/shipments")
public class ShipmentController {

    private static final int MAX_PAGE_SIZE = 100;

    private final ShipmentService shipmentService;

    public ShipmentController(ShipmentService shipmentService) {
        this.shipmentService = shipmentService;
    }

    @PostMapping
    @PreAuthorize("hasAnyRole('ADMIN', 'RECEIVING_STAFF')")
    public ResponseEntity<ShipmentResponse> registerShipment(@Valid @RequestBody ShipmentRegistrationRequest request) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || auth.getName() == null || auth.getName().isBlank()) {
            throw new AccessDeniedException("Authenticated user context is required");
        }
        String actingStaffUserId = auth.getName();
        ShipmentResponse response = shipmentService.registerShipment(request, actingStaffUserId);
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    @GetMapping
    @PreAuthorize("hasAnyRole('ADMIN', 'RECEIVING_STAFF')")
    public ResponseEntity<Page<ShipmentSummaryResponse>> getShipments(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String paymentStatus,
            @RequestParam(required = false) String vehicleId,
            @RequestParam(required = false) String labelStatus
    ) {
        int safePage = Math.max(0, page);
        int safeSize = Math.min(MAX_PAGE_SIZE, Math.max(1, size));
        Pageable pageable = PageRequest.of(safePage, safeSize, Sort.by(Sort.Direction.DESC, "dateRegistered"));
        Page<ShipmentSummaryResponse> shipments = shipmentService.getShipments(search, status, paymentStatus, vehicleId, labelStatus, pageable);
        return ResponseEntity.ok(shipments);
    }

    @GetMapping("/calculation-settings")
    @PreAuthorize("hasAnyRole('ADMIN', 'RECEIVING_STAFF')")
    public ResponseEntity<ShipmentCalculationSettingsResponse> getCalculationSettings(
            @RequestParam String clientId) {
        return ResponseEntity.ok(shipmentService.getCalculationSettings(clientId));
    }

    @GetMapping("/{shipmentId}")
    @PreAuthorize("hasAnyRole('ADMIN', 'RECEIVING_STAFF')")
    public ResponseEntity<ShipmentDetailResponse> getShipmentById(@PathVariable String shipmentId) {
        ShipmentDetailResponse response = shipmentService.getShipmentById(shipmentId);
        return ResponseEntity.ok(response);
    }

    @PutMapping("/{shipmentId}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<ShipmentDetailResponse> updateShipment(
            @PathVariable String shipmentId,
            @Valid @RequestBody ShipmentUpdateRequest request
    ) {
        ShipmentDetailResponse response = shipmentService.updateShipment(shipmentId, request);
        return ResponseEntity.ok(response);
    }

    @DeleteMapping("/{shipmentId}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> deleteShipment(@PathVariable String shipmentId) {
        shipmentService.deleteShipment(shipmentId);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{shipmentId}/labels/print")
    @PreAuthorize("hasAnyRole('ADMIN', 'RECEIVING_STAFF')")
    public ResponseEntity<Void> recordLabelPrint(
            @PathVariable String shipmentId,
            @Valid @RequestBody PrintLabelRequest request
    ) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || auth.getName() == null || auth.getName().isBlank()) {
            throw new AccessDeniedException("Authenticated user context is required");
        }
        String actingStaffUserId = auth.getName();
        shipmentService.recordLabelPrint(
                request.getPrintJobId(),
                shipmentId,
                request.getPackageIds(),
                actingStaffUserId,
                request.getPrinterId()
        );
        return ResponseEntity.ok().build();
    }
}
