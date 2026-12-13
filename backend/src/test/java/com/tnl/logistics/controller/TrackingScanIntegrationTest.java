package com.tnl.logistics.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tnl.logistics.config.JwtTokenProvider;
import com.tnl.logistics.dto.*;
import com.tnl.logistics.model.*;
import com.tnl.logistics.repository.*;
import com.tnl.logistics.service.ShipmentService;
import com.tnl.logistics.service.SseService;
import com.tnl.logistics.service.TrackingService;
import com.tnl.logistics.service.impl.TrackingTransitionPolicy;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.SpyBean;
import org.springframework.http.MediaType;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
public class TrackingScanIntegrationTest {

    @Autowired
    private com.tnl.logistics.support.TestSessionTokenFactory sessionTokens;

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private ShipmentService shipmentService;

    @Autowired
    private TrackingService trackingService;

    @Autowired
    private TrackingTransitionPolicy transitionPolicy;

    @Autowired
    private com.tnl.logistics.config.DataSeeder dataSeeder;

    @Autowired
    private ShipmentRepository shipmentRepository;

    @Autowired
    private ParcelUnitRepository parcelUnitRepository;

    @Autowired
    private TrackingEventRepository trackingEventRepository;

    @Autowired
    private VehicleRepository vehicleRepository;

    @Autowired
    private ClientRepository clientRepository;

    @Autowired
    private PaymentRepository paymentRepository;

    @Autowired
    private WaybillRepository waybillRepository;

    @Autowired
    private AppUserRepository appUserRepository;

    @Autowired
    private BCryptPasswordEncoder passwordEncoder;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @Autowired
    private com.tnl.logistics.service.SystemSettingService systemSettingService;

    @SpyBean
    private SseService sseService;

    private String fieldToken;
    private String haulerToken;
    private String generalFieldToken;
    private String officeToken;
    private String adminToken;

    @BeforeEach
    public void setup() throws Exception {
        jdbcTemplate.update("UPDATE system_setting SET rate_per_kilo = 100.00 WHERE setting_id = 1");
        systemSettingService.refreshCachedSettings();

        vehicleRepository.deleteById("VH-SCAN-001");
        vehicleRepository.deleteById("VH-SCAN-002");
        vehicleRepository.deleteById("VH-INACTIVE");
        vehicleRepository.deleteById("VH-NONE");
        vehicleRepository.deleteById("VH-CONCUR");

        if (shipmentRepository.count() == 0) {
            dataSeeder.run();
        }

        // Seed users
        AppUser fieldUser = appUserRepository.findById("USR-FIELD").orElse(null);
        if (fieldUser == null) {
            fieldUser = new AppUser("USR-FIELD", "field_staff", passwordEncoder.encode("field123"), "Courier Staff User", UserRole.COURIER_STAFF);
        }
        fieldUser.setRole(UserRole.COURIER_STAFF);
        fieldUser.setMustChangePassword(false);
        fieldUser.setActive(true);
        appUserRepository.save(fieldUser);

        AppUser haulerUser = appUserRepository.findById("USR-HAULER").orElseGet(() ->
                new AppUser("USR-HAULER", "hauler_staff", passwordEncoder.encode("hauler123"),
                        "Dispatch Staff User", UserRole.DISPATCH_STAFF));
        haulerUser.setRole(UserRole.DISPATCH_STAFF);
        haulerUser.setMustChangePassword(false);
        haulerUser.setActive(true);
        appUserRepository.save(haulerUser);

        AppUser generalFieldUser = appUserRepository.findById("USR-FIELD-GENERAL").orElseGet(() ->
                new AppUser("USR-FIELD-GENERAL", "general_field", passwordEncoder.encode("general123"),
                        "General Courier User", UserRole.COURIER_STAFF));
        generalFieldUser.setRole(UserRole.COURIER_STAFF);
        generalFieldUser.setMustChangePassword(false);
        generalFieldUser.setActive(true);
        appUserRepository.save(generalFieldUser);

        AppUser officeUser = appUserRepository.findById("USR-OFFICE").orElse(null);
        if (officeUser == null) {
            officeUser = new AppUser("USR-OFFICE", "office_staff", passwordEncoder.encode("office123"), "Receiving Staff User", UserRole.RECEIVING_STAFF);
            appUserRepository.save(officeUser);
        }
        officeUser.setRole(UserRole.RECEIVING_STAFF);
        appUserRepository.save(officeUser);

        AppUser adminUser = appUserRepository.findById("USR-ADMIN").orElse(null);
        if (adminUser == null) {
            adminUser = new AppUser("USR-ADMIN", "admin", passwordEncoder.encode("admin123"), "Admin User", UserRole.ADMIN);
            appUserRepository.save(adminUser);
        }

        fieldToken = "Bearer " + sessionTokens.generateToken("USR-FIELD", "COURIER_STAFF");
        haulerToken = "Bearer " + sessionTokens.generateToken("USR-HAULER", "DISPATCH_STAFF");
        generalFieldToken = "Bearer " + sessionTokens.generateToken("USR-FIELD-GENERAL", "COURIER_STAFF");
        officeToken = "Bearer " + sessionTokens.generateToken("USR-OFFICE", "RECEIVING_STAFF");
        adminToken = "Bearer " + sessionTokens.generateToken("USR-ADMIN", "ADMIN");

        Client client = clientRepository.findById("CL-001").orElse(null);
        if (client == null) {
            clientRepository.save(new Client("CL-001", "Acme Logistics Client", "Manila", "09170000000", "client@acme.com", ChargeModel.FLAT, true));
        } else if (!Boolean.TRUE.equals(client.getActive())) {
            client.setActive(true);
            clientRepository.save(client);
        }
    }

    private String createTestShipment(int quantity) {
        ShipmentRegistrationRequest regReq = new ShipmentRegistrationRequest();
        regReq.setClientId("CL-001");
        regReq.setRecipientName("Juan Dela Cruz");
        regReq.setRecipientAddress("Baguio City");
        regReq.setRecipientContact("09181234567");
        regReq.setQuantity(quantity);
        regReq.setChargeModel(ChargeModel.FLAT);
        regReq.setShippingFee(new BigDecimal("350.00"));
        regReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        regReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        regReq.setExpectedVolumetricDivisor(5000);

        List<ParcelUnitRequest> parcels = new ArrayList<>();
        for (int i = 1; i <= quantity; i++) {
            parcels.add(new ParcelUnitRequest(i, new BigDecimal("2.5"), new BigDecimal("20"), new BigDecimal("15"), new BigDecimal("10")));
        }
        regReq.setParcels(parcels);

        ShipmentResponse shipResp = shipmentService.registerShipment(regReq, "USR-OFFICE");
        return shipResp.getTrackingIds().get(0);
    }

    private List<String> createTestShipmentAllIds(int quantity) {
        ShipmentRegistrationRequest regReq = new ShipmentRegistrationRequest();
        regReq.setClientId("CL-001");
        regReq.setRecipientName("Batch Test Recipient");
        regReq.setRecipientAddress("Cebu City");
        regReq.setRecipientContact("09187654321");
        regReq.setQuantity(quantity);
        regReq.setChargeModel(ChargeModel.FLAT);
        regReq.setShippingFee(new BigDecimal("500.00"));
        regReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        regReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        regReq.setExpectedVolumetricDivisor(5000);

        List<ParcelUnitRequest> parcels = new ArrayList<>();
        for (int i = 1; i <= quantity; i++) {
            parcels.add(new ParcelUnitRequest(i, new BigDecimal("2.0"), new BigDecimal("10"), new BigDecimal("10"), new BigDecimal("10")));
        }
        regReq.setParcels(parcels);

        ShipmentResponse shipResp = shipmentService.registerShipment(regReq, "USR-OFFICE");
        return shipResp.getTrackingIds();
    }

    // 1. Field staff can retrieve scan context
    @Test
    public void testFieldStaffCanRetrieveScanContext() throws Exception {
        String trackingId = createTestShipment(1);

        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId)
                        .header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.trackingId").value(trackingId))
                .andExpect(jsonPath("$.currentStatusCode").value("QR_GENERATED"))
                .andExpect(jsonPath("$.currentStatusLabel").value("QR Generated"))
                .andExpect(jsonPath("$.nextStatusCode").value("LOADED_ON_TRUCK"))
                .andExpect(jsonPath("$.nextStatusLabel").value("Loaded on Truck"))
                .andExpect(jsonPath("$.requiresVehicle").value(true))
                .andExpect(jsonPath("$.canScan").value(true));
    }

    // 2. Office staff, admin, and unauthenticated callers cannot retrieve field scan context
    @Test
    public void testNonFieldStaffCannotRetrieveScanContext() throws Exception {
        String trackingId = createTestShipment(1);

        // Office staff -> 403
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId)
                        .header("Authorization", officeToken))
                .andExpect(status().isForbidden());

        // Admin -> 403
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId)
                        .header("Authorization", adminToken))
                .andExpect(status().isForbidden());

        // Unauthenticated -> 401
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId))
                .andExpect(status().isUnauthorized());
    }

    // 3. Scan context remains lifecycle-driven for all field roles
    @Test
    public void testStatusMappingAcrossLifecycle() throws Exception {
        String trackingId = createTestShipment(1);
        ParcelUnit unit = parcelUnitRepository.findById(trackingId).orElseThrow();

        // 3a. REGISTERED
        unit.setCurrentStatus(ParcelStatus.REGISTERED);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextStatusCode").value("QR_GENERATED"))
                .andExpect(jsonPath("$.requiresVehicle").value(false))
                .andExpect(jsonPath("$.canScan").value(true));

        // 3b. QR_GENERATED
        unit.setCurrentStatus(ParcelStatus.QR_GENERATED);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextStatusCode").value("LOADED_ON_TRUCK"))
                .andExpect(jsonPath("$.requiresVehicle").value(true))
                .andExpect(jsonPath("$.canScan").value(true));

        // 3c. LOADED_ON_TRUCK
        unit.setCurrentStatus(ParcelStatus.LOADED_ON_TRUCK);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextStatusCode").value("ARRIVED_AT_TNL"))
                .andExpect(jsonPath("$.requiresVehicle").value(false))
                .andExpect(jsonPath("$.canScan").value(true));

        // 3d. ARRIVED_AT_TNL
        unit.setCurrentStatus(ParcelStatus.ARRIVED_AT_TNL);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextStatusCode").value("LOADED_TO_HAULER"))
                .andExpect(jsonPath("$.requiresVehicle").value(false))
                .andExpect(jsonPath("$.canScan").value(true));

        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", haulerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nextStatusCode").value("LOADED_TO_HAULER"))
                .andExpect(jsonPath("$.requiresVehicle").value(false))
                .andExpect(jsonPath("$.canScan").value(true));
    }

    // 4. No-waybill parcels advertise direct completion and COMPLETED remains terminal
    @Test
    public void testTerminalStatusesReturnCannotScan() throws Exception {
        String trackingId = createTestShipment(1);
        ParcelUnit unit = parcelUnitRepository.findById(trackingId).orElseThrow();

        // LOADED_TO_HAULER
        unit.setCurrentStatus(ParcelStatus.LOADED_TO_HAULER);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.canScan").value(true))
                .andExpect(jsonPath("$.nextStatusCode").value("COMPLETED"))
                .andExpect(jsonPath("$.nextStatusLabel").value("Completed"));

        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", haulerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.canScan").value(true))
                .andExpect(jsonPath("$.nextStatusCode").value("COMPLETED"));

        // COMPLETED
        unit.setCurrentStatus(ParcelStatus.COMPLETED);
        parcelUnitRepository.saveAndFlush(unit);
        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.canScan").value(false))
                .andExpect(jsonPath("$.nextStatusCode").doesNotExist());
    }

    // 5. Context response contains no recipient, address, payment, or client fields
    @Test
    public void testScanContextContainsNoPiiOrBilling() throws Exception {
        String trackingId = createTestShipment(1);

        mockMvc.perform(get("/api/v1/tracking-events/scan-context/" + trackingId).header("Authorization", fieldToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.recipientName").doesNotExist())
                .andExpect(jsonPath("$.recipientAddress").doesNotExist())
                .andExpect(jsonPath("$.recipientContact").doesNotExist())
                .andExpect(jsonPath("$.shippingFee").doesNotExist())
                .andExpect(jsonPath("$.client").doesNotExist())
                .andExpect(jsonPath("$.clientId").doesNotExist());
    }

    // 6. Valid single transitions across every scanner-supported step
    @Test
    public void testValidSingleTransitionsAcrossScannerSteps() throws Exception {
        Vehicle vehicle = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "SCAN-PL-001", "Truck 1"));
        String trackingId = createTestShipment(1);

        // QR_GENERATED -> LOADED_ON_TRUCK
        TrackingScanRequest req1 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Loaded");
        MvcResult res1 = mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true))
                .andExpect(jsonPath("$.previousStatusCode").value("QR_GENERATED"))
                .andExpect(jsonPath("$.newStatusCode").value("LOADED_ON_TRUCK"))
                .andExpect(jsonPath("$.vehicleId").value("VH-SCAN-001"))
                .andReturn();

        // LOADED_ON_TRUCK -> ARRIVED_AT_TNL
        TrackingScanRequest req2 = new TrackingScanRequest(trackingId, ParcelStatus.ARRIVED_AT_TNL, null, "Arrived");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req2)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true))
                .andExpect(jsonPath("$.previousStatusCode").value("LOADED_ON_TRUCK"))
                .andExpect(jsonPath("$.newStatusCode").value("ARRIVED_AT_TNL"))
                .andExpect(jsonPath("$.vehicleId").doesNotExist());

        // ARRIVED_AT_TNL -> LOADED_TO_HAULER
        TrackingScanRequest req3 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_TO_HAULER, null, "To Hauler");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req3)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true))
                .andExpect(jsonPath("$.previousStatusCode").value("ARRIVED_AT_TNL"))
                .andExpect(jsonPath("$.newStatusCode").value("LOADED_TO_HAULER"));

        // No-waybill direct completion remains available to Dispatch Staff.
        TrackingScanRequest req4 = new TrackingScanRequest(trackingId, ParcelStatus.COMPLETED, null, "Delivered");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req4)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true))
                .andExpect(jsonPath("$.previousStatusCode").value("LOADED_TO_HAULER"))
                .andExpect(jsonPath("$.newStatusCode").value("COMPLETED"));
        assertEquals(ParcelStatus.COMPLETED,
                parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());
    }

    // 7. LOADED_ON_TRUCK rejects missing vehicle
    @Test
    public void testLoadedOnTruckRejectsMissingVehicle() throws Exception {
        String trackingId = createTestShipment(1);

        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, null, "No vehicle");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isBadRequest());
    }

    // 8. Inactive and nonexistent vehicles are rejected
    @Test
    public void testInactiveAndNonexistentVehiclesRejected() throws Exception {
        Vehicle inactive = new Vehicle("VH-INACTIVE", "INA-0000", "Inactive Truck");
        inactive.setActive(false);
        vehicleRepository.saveAndFlush(inactive);

        String trackingId = createTestShipment(1);

        // Inactive vehicle
        TrackingScanRequest reqInactive = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-INACTIVE", "Inactive");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(reqInactive)))
                .andExpect(status().isBadRequest());

        // Nonexistent vehicle
        TrackingScanRequest reqNotFound = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-NONE", "Missing");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(reqNotFound)))
                .andExpect(status().isBadRequest());
    }

    // 9. Exact same-target retry returns 200 with transitionApplied = false
    // 10. Idempotent retry creates no duplicate tracking event
    @Test
    public void testIdempotentRetryReturnsFalseAndCreatesNoEvent() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        String trackingId = createTestShipment(1);

        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "First scan");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true));

        long eventCountBefore = trackingEventRepository.count();

        // Exact retry
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(false))
                .andExpect(jsonPath("$.previousStatusCode").value("LOADED_ON_TRUCK"))
                .andExpect(jsonPath("$.newStatusCode").value("LOADED_ON_TRUCK"));

        long eventCountAfter = trackingEventRepository.count();
        assertEquals(eventCountBefore, eventCountAfter);
    }

    // 11. Loaded-on-truck retry with another vehicle returns 409
    @Test
    public void testLoadedOnTruckRetryWithDifferentVehicleReturns409() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-002", "XYZ-5678", "Truck 2"));
        String trackingId = createTestShipment(1);

        TrackingScanRequest req1 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "First scan");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true));

        // Retry with VH-002 -> 409 Conflict
        TrackingScanRequest req2 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-002", "Different truck");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req2)))
                .andExpect(status().isConflict());
    }

    // 12. Valid batch updates all parcels
    @Test
    public void testValidBatchScanUpdatesAllParcels() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(3);

        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Batch load");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].transitionApplied").value(true))
                .andExpect(jsonPath("$[1].transitionApplied").value(true))
                .andExpect(jsonPath("$[2].transitionApplied").value(true));

        for (String id : ids) {
            ParcelUnit p = parcelUnitRepository.findById(id).orElseThrow();
            assertEquals(ParcelStatus.LOADED_ON_TRUCK, p.getCurrentStatus());
            assertEquals("VH-SCAN-001", p.getCurrentVehicle().getVehicleId());
        }
    }

    // 13. Mixed valid/invalid batch rolls back every parcel and event
    @Test
    public void testMixedBatchRollsBackEntirely() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Move second parcel to COMPLETED so it cannot move to LOADED_ON_TRUCK
        ParcelUnit p2 = parcelUnitRepository.findById(ids.get(1)).orElseThrow();
        p2.setCurrentStatus(ParcelStatus.COMPLETED);
        parcelUnitRepository.saveAndFlush(p2);

        long eventCountBefore = trackingEventRepository.count();

        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Batch load");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isBadRequest());

        // First parcel must not have transitioned (rolled back)
        ParcelUnit p1 = parcelUnitRepository.findById(ids.get(0)).orElseThrow();
        assertEquals(ParcelStatus.QR_GENERATED, p1.getCurrentStatus());
        assertEquals(eventCountBefore, trackingEventRepository.count());
    }

    // 14. Duplicate IDs are rejected
    @Test
    public void testDuplicateIdsInBatchRejected() throws Exception {
        String trackingId = createTestShipment(1);
        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(
                List.of(trackingId, trackingId),
                ParcelStatus.LOADED_ON_TRUCK,
                "VH-SCAN-001",
                "Duplicates"
        );
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isBadRequest());
    }

    // 15. Blank IDs are rejected
    @Test
    public void testBlankIdsInBatchRejected() throws Exception {
        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(
                List.of("   "),
                ParcelStatus.LOADED_ON_TRUCK,
                "VH-SCAN-001",
                "Blank"
        );
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isBadRequest());
    }

    // 16. Batch size above 100 is rejected
    @Test
    public void testBatchSizeAbove100Rejected() throws Exception {
        List<String> largeBatch = new ArrayList<>();
        for (int i = 0; i < 101; i++) {
            largeBatch.add("TRK-2026-" + String.format("%06d", i + 1));
        }
        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(
                largeBatch,
                ParcelStatus.ARRIVED_AT_TNL,
                null,
                "Too large"
        );
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isBadRequest());
    }

    // 17. A batch retry can contain both already-applied and pending items without duplicating events
    @Test
    public void testBatchWithAlreadyAppliedAndPendingItems() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Pre-apply first item
        TrackingScanRequest req1 = new TrackingScanRequest(ids.get(0), ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Single scan");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true));

        long eventCountBefore = trackingEventRepository.count();

        // Batch scan with both items
        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Batch with retry");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].transitionApplied").value(false))
                .andExpect(jsonPath("$[1].transitionApplied").value(true));

        // Only 1 new event should have been added
        assertEquals(eventCountBefore + 1, trackingEventRepository.count());
    }

    // 18. Genuine pessimistic-locking concurrency verification with two competing threads
    @Test
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public void testPessimisticLockingConcurrencyWithTwoThreads() throws Exception {
        Vehicle testVehicle = new Vehicle("VH-CONCUR", "XYZ-9999", "Truck Concur");
        vehicleRepository.saveAndFlush(testVehicle);

        String staffId = "USR-FIELD";
        String trackingId = null;
        String shpId = null;

        Mockito.clearInvocations(sseService);

        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            trackingId = createTestShipment(1);
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            shpId = parcel.getShipment().getShipmentId();
            long eventCountBefore = trackingEventRepository.count();

            final String finalTrackingId = trackingId;
            CountDownLatch readyLatch = new CountDownLatch(2);
            CountDownLatch startLatch = new CountDownLatch(1);

            Callable<TrackingScanResponse> scanTask = () -> {
                readyLatch.countDown();
                startLatch.await();
                TrackingScanRequest req = new TrackingScanRequest(finalTrackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-CONCUR", "Concurrent scan");
                return trackingService.processStatusScan(req, staffId);
            };

            Future<TrackingScanResponse> future1 = executor.submit(scanTask);
            Future<TrackingScanResponse> future2 = executor.submit(scanTask);

            assertTrue(readyLatch.await(5, TimeUnit.SECONDS), "Threads did not reach start line in time");
            startLatch.countDown();

            TrackingScanResponse resp1 = future1.get(10, TimeUnit.SECONDS);
            TrackingScanResponse resp2 = future2.get(10, TimeUnit.SECONDS);

            assertNotNull(resp1);
            assertNotNull(resp2);

            boolean oneApplied = (resp1.getTransitionApplied() && !resp2.getTransitionApplied())
                    || (!resp1.getTransitionApplied() && resp2.getTransitionApplied());
            assertTrue(oneApplied, "Exactly one request must apply transition and one must be idempotent");

            assertEquals("LOADED_ON_TRUCK", resp1.getNewStatusCode());
            assertEquals("LOADED_ON_TRUCK", resp2.getNewStatusCode());
            assertEquals("VH-CONCUR", resp1.getVehicleId());
            assertEquals("VH-CONCUR", resp2.getVehicleId());

            ParcelUnit parcelAfter = parcelUnitRepository.findById(trackingId).orElseThrow();
            assertEquals(ParcelStatus.LOADED_ON_TRUCK, parcelAfter.getCurrentStatus());
            assertNotNull(parcelAfter.getCurrentVehicle());
            assertEquals("VH-CONCUR", parcelAfter.getCurrentVehicle().getVehicleId());

            assertEquals(eventCountBefore + 1, trackingEventRepository.count());
            verify(sseService, Mockito.times(1)).broadcastTrackingScan(any());
        } finally {
            executor.shutdownNow();
            if (trackingId != null) {
                trackingEventRepository.findByParcelUnit_TrackingIdOrderByEventTimestampAsc(trackingId)
                        .forEach(trackingEventRepository::delete);
                parcelUnitRepository.deleteById(trackingId);
            }
            if (shpId != null) {
                shipmentRepository.deleteById(shpId);
            }
            vehicleRepository.deleteById("VH-CONCUR");
        }
    }

    // 19. Single exact retry succeeds after its assigned vehicle becomes inactive
    @Test
    public void testSingleExactRetrySucceedsWhenVehicleBecomesInactive() throws Exception {
        Vehicle v = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        String trackingId = createTestShipment(1);

        // Initial transition -> applied
        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "First scan");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(true));

        // Mark vehicle inactive
        v.setActive(false);
        vehicleRepository.saveAndFlush(v);

        // Exact retry against same inactive vehicle -> OK with transitionApplied = false
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.transitionApplied").value(false))
                .andExpect(jsonPath("$.vehicleId").value("VH-SCAN-001"));
    }

    // 20. Batch containing only exact retries succeeds after assigned vehicle becomes inactive
    @Test
    public void testBatchOnlyExactRetriesSucceedsWhenVehicleBecomesInactive() throws Exception {
        Vehicle v = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Pre-apply both
        BatchTrackingScanRequest initialBatch = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Initial batch");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(initialBatch)))
                .andExpect(status().isOk());

        // Deactivate vehicle
        v.setActive(false);
        vehicleRepository.saveAndFlush(v);

        // Retry batch with same inactive vehicle
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(initialBatch)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].transitionApplied").value(false))
                .andExpect(jsonPath("$[1].transitionApplied").value(false));
    }

    // 21. Mixed idempotent and pending batch fails atomically when vehicle is inactive
    @Test
    public void testMixedBatchFailsAtomicallyWhenVehicleInactive() throws Exception {
        Vehicle v = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Pre-apply first item
        TrackingScanRequest req1 = new TrackingScanRequest(ids.get(0), ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "First parcel");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk());

        // Deactivate vehicle
        v.setActive(false);
        vehicleRepository.saveAndFlush(v);

        // Mixed batch: item 0 is idempotent retry, item 1 is new transition -> should fail atomically
        BatchTrackingScanRequest mixedBatch = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Mixed batch");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(mixedBatch)))
                .andExpect(status().isBadRequest());

        // Verify second item was NOT transitioned
        ParcelUnit p2 = parcelUnitRepository.findById(ids.get(1)).orElseThrow();
        assertEquals(ParcelStatus.QR_GENERATED, p2.getCurrentStatus());
    }

    // 22. Same-status LOADED_ON_TRUCK parcel with a null assigned vehicle returns 409
    @Test
    public void testSameStatusLoadedOnTruckWithNullAssignedVehicleReturns409() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        String trackingId = createTestShipment(1);

        // Manually place parcel at LOADED_ON_TRUCK without a vehicle
        ParcelUnit p = parcelUnitRepository.findById(trackingId).orElseThrow();
        p.setCurrentStatus(ParcelStatus.LOADED_ON_TRUCK);
        p.setCurrentVehicle(null);
        parcelUnitRepository.saveAndFlush(p);

        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Conflict test");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isConflict());
    }

    // 23. Same-status retry with a different vehicle returns 409
    @Test
    public void testSameStatusRetryWithDifferentVehicleReturns409() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-002", "XYZ-5678", "Truck 2"));
        String trackingId = createTestShipment(1);

        // Assign to VH-001
        TrackingScanRequest req1 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Initial assign");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk());

        // Attempt retry with VH-002 -> 409 Conflict
        TrackingScanRequest req2 = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-002", "Different truck");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req2)))
                .andExpect(status().isConflict());
    }

    // 24. Failed inactive mixed batch creates no event and publishes no SSE event
    @Test
    public void testFailedInactiveMixedBatchCreatesNoEventAndPublishesNoSse() throws Exception {
        Vehicle v = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Pre-apply first item
        TrackingScanRequest req1 = new TrackingScanRequest(ids.get(0), ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "First parcel");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req1)))
                .andExpect(status().isOk());

        // Deactivate vehicle
        v.setActive(false);
        vehicleRepository.saveAndFlush(v);

        long eventCountBefore = trackingEventRepository.count();
        Mockito.clearInvocations(sseService);

        BatchTrackingScanRequest mixedBatch = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Mixed batch");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(mixedBatch)))
                .andExpect(status().isBadRequest());

        assertEquals(eventCountBefore, trackingEventRepository.count());
        verify(sseService, never()).broadcastTrackingScan(any());
    }

    // 25. Rolled-back batches publish no SSE events
    @Test
    public void testRolledBackBatchPublishesNoSseEvents() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        List<String> ids = createTestShipmentAllIds(2);

        // Sabotage second parcel
        ParcelUnit p2 = parcelUnitRepository.findById(ids.get(1)).orElseThrow();
        p2.setCurrentStatus(ParcelStatus.COMPLETED);
        parcelUnitRepository.saveAndFlush(p2);

        Mockito.clearInvocations(sseService);

        BatchTrackingScanRequest batchReq = new BatchTrackingScanRequest(ids, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Failing batch");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(batchReq)))
                .andExpect(status().isBadRequest());

        verify(sseService, never()).broadcastTrackingScan(any());
    }

    // 26. Successful commits publish SSE
    @Test
    public void testSuccessfulCommitPublishesSse() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        String trackingId = createTestShipment(1);

        Mockito.clearInvocations(sseService);

        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "SSE test");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk());

        org.springframework.transaction.support.TransactionSynchronizationUtils.triggerAfterCommit();

        verify(sseService).broadcastTrackingScan(any());
    }

    // 27. Existing authorization for single and batch mutation endpoints remains intact
    @Test
    public void testMutationAuthorizationRemainsIntact() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ABC-1234", "Truck 1"));
        String trackingId = createTestShipment(1);

        TrackingScanRequest req = new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Auth test");

        // COURIER_STAFF -> OK
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isOk());

        // Unauthenticated -> 403
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(req)))
                .andExpect(status().isUnauthorized());
    }

    @Test
    public void testCrossRoleSingleScansAndUnauthorizedRetriesReturnForbiddenWithoutWrites() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "AUTH-1001", "Authorization Truck"));
        String internalTarget = createTestShipment(1);
        ParcelUnit arrivedParcel = parcelUnitRepository.findById(internalTarget).orElseThrow();
        arrivedParcel.setCurrentStatus(ParcelStatus.ARRIVED_AT_TNL);
        parcelUnitRepository.saveAndFlush(arrivedParcel);
        String haulerTarget = createTestShipment(1);
        long eventCountBefore = trackingEventRepository.count();

        TrackingScanRequest internalCrossRole = new TrackingScanRequest(
                internalTarget, ParcelStatus.LOADED_TO_HAULER, null, "Unauthorized handover");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(internalCrossRole)))
                .andExpect(status().isForbidden());

        arrivedParcel.setCurrentStatus(ParcelStatus.LOADED_TO_HAULER);
        parcelUnitRepository.saveAndFlush(arrivedParcel);
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(internalCrossRole)))
                .andExpect(status().isForbidden());

        TrackingScanRequest haulerCrossRole = new TrackingScanRequest(
                haulerTarget, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Unauthorized truck load");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(haulerCrossRole)))
                .andExpect(status().isForbidden());

        assertEquals(ParcelStatus.LOADED_TO_HAULER,
                parcelUnitRepository.findById(internalTarget).orElseThrow().getCurrentStatus());
        assertEquals(ParcelStatus.QR_GENERATED,
                parcelUnitRepository.findById(haulerTarget).orElseThrow().getCurrentStatus());
        assertEquals(eventCountBefore, trackingEventRepository.count());
    }

    @Test
    public void testCrossRoleBatchScansReturnForbiddenAtomically() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "AUTH-1002", "Batch Authorization Truck"));
        List<String> internalTargets = createTestShipmentAllIds(2);
        for (String trackingId : internalTargets) {
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            parcel.setCurrentStatus(ParcelStatus.ARRIVED_AT_TNL);
            parcelUnitRepository.saveAndFlush(parcel);
        }
        List<String> haulerTargets = createTestShipmentAllIds(2);
        long eventCountBefore = trackingEventRepository.count();

        BatchTrackingScanRequest internalCrossRole = new BatchTrackingScanRequest(
                internalTargets, ParcelStatus.LOADED_TO_HAULER, null, "Unauthorized batch handover");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(internalCrossRole)))
                .andExpect(status().isForbidden());

        BatchTrackingScanRequest haulerCrossRole = new BatchTrackingScanRequest(
                haulerTargets, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Unauthorized batch truck load");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(haulerCrossRole)))
                .andExpect(status().isForbidden());

        for (String trackingId : internalTargets) {
            assertEquals(ParcelStatus.ARRIVED_AT_TNL,
                    parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());
        }
        for (String trackingId : haulerTargets) {
            assertEquals(ParcelStatus.QR_GENERATED,
                    parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());
        }
        assertEquals(eventCountBefore, trackingEventRepository.count());
    }

    @Test
    public void testRoleSpecificTransitionsCannotCrossAuthorityOrSkipArrival() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "AUTH-1004", "General Staff Truck"));
        String trackingId = createTestShipment(1);

        for (TrackingScanRequest request : List.of(
                new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Loaded"),
                new TrackingScanRequest(trackingId, ParcelStatus.ARRIVED_AT_TNL, null, "Arrived"))) {
            mockMvc.perform(post("/api/v1/tracking-events/scan")
                            .header("Authorization", request.getTargetStatus() == ParcelStatus.ARRIVED_AT_TNL ? haulerToken : generalFieldToken)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.transitionApplied").value(true));
        }
        TrackingScanRequest handover = new TrackingScanRequest(
                trackingId, ParcelStatus.LOADED_TO_HAULER, null, "Handover");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", generalFieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(handover)))
                .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(handover)))
                .andExpect(status().isOk());

        TrackingScanRequest genericCompletion = new TrackingScanRequest(
                trackingId, ParcelStatus.COMPLETED, null, "Completed");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(genericCompletion)))
                .andExpect(status().isOk());
        assertEquals(ParcelStatus.COMPLETED,
                parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());

        String skippedTrackingId = createTestShipment(1);
        TrackingScanRequest loadRequest = new TrackingScanRequest(
                skippedTrackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Loaded");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", generalFieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(loadRequest)))
                .andExpect(status().isOk());

        TrackingScanRequest skippedRequest = new TrackingScanRequest(
                skippedTrackingId, ParcelStatus.LOADED_TO_HAULER, null, "Skip arrival");
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(skippedRequest)))
                .andExpect(status().isBadRequest());
        assertEquals(ParcelStatus.LOADED_ON_TRUCK,
                parcelUnitRepository.findById(skippedTrackingId).orElseThrow().getCurrentStatus());
    }

    @Test
    public void testAdminAndReceivingRetainFullSequentialTransitionAccess() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "AUTH-1005", "Full Access Truck"));

        for (String token : List.of(adminToken, officeToken)) {
            String trackingId = createTestShipment(1);
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            parcel.setCurrentStatus(ParcelStatus.REGISTERED);
            parcelUnitRepository.saveAndFlush(parcel);

            for (TrackingScanRequest request : List.of(
                    new TrackingScanRequest(trackingId, ParcelStatus.QR_GENERATED, null, "QR generated"),
                    new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Loaded"),
                    new TrackingScanRequest(trackingId, ParcelStatus.ARRIVED_AT_TNL, null, "Arrived"),
                    new TrackingScanRequest(trackingId, ParcelStatus.LOADED_TO_HAULER, null, "Handover"),
                    new TrackingScanRequest(trackingId, ParcelStatus.COMPLETED, null, "Completed"))) {
                mockMvc.perform(post("/api/v1/tracking-events/scan")
                                .header("Authorization", token)
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(objectMapper.writeValueAsString(request)))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.transitionApplied").value(true));
            }

            assertEquals(ParcelStatus.COMPLETED,
                    parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());
        }
    }

    @Test
    public void testCompleteRoleTransitionAuthorityMatrix() {
        assertTransitionAuthority(UserRole.ADMIN, Set.of(ParcelStatus.values()));
        assertTransitionAuthority(UserRole.RECEIVING_STAFF, Set.of(ParcelStatus.values()));
        assertTransitionAuthority(UserRole.COURIER_STAFF,
                Set.of(ParcelStatus.LOADED_ON_TRUCK));
        assertTransitionAuthority(UserRole.DISPATCH_STAFF,
                Set.of(ParcelStatus.ARRIVED_AT_TNL, ParcelStatus.LOADED_TO_HAULER, ParcelStatus.COMPLETED));
    }

    @Test
    public void testBatchScanEntryPointsRemainAvailableToAllTargetRoles() throws Exception {
        vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "AUTH-1006", "Batch Matrix Truck"));

        for (String token : List.of(adminToken, officeToken, fieldToken)) {
            List<String> trackingIds = createTestShipmentAllIds(1);
            BatchTrackingScanRequest request = new BatchTrackingScanRequest(
                    trackingIds, ParcelStatus.LOADED_ON_TRUCK, "VH-SCAN-001", "Batch load");
            mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                            .header("Authorization", token)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].transitionApplied").value(true));
        }

        List<String> dispatchTrackingIds = createTestShipmentAllIds(1);
        ParcelUnit dispatchParcel = parcelUnitRepository.findById(dispatchTrackingIds.get(0)).orElseThrow();
        dispatchParcel.setCurrentStatus(ParcelStatus.ARRIVED_AT_TNL);
        parcelUnitRepository.saveAndFlush(dispatchParcel);
        BatchTrackingScanRequest dispatchRequest = new BatchTrackingScanRequest(
                dispatchTrackingIds, ParcelStatus.LOADED_TO_HAULER, null, "Batch handover");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(dispatchRequest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].transitionApplied").value(true));
    }

    @Test
    public void testOperationalMetricsCountCourierAndDispatchActivity() throws Exception {
        String trackingId = createTestShipment(1);
        ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
        AppUser courier = appUserRepository.findById("USR-FIELD").orElseThrow();
        AppUser dispatch = appUserRepository.findById("USR-HAULER").orElseThrow();
        trackingEventRepository.saveAndFlush(new TrackingEvent(
                parcel, ParcelStatus.LOADED_ON_TRUCK, null, courier, "Courier metric"));
        trackingEventRepository.saveAndFlush(new TrackingEvent(
                parcel, ParcelStatus.LOADED_TO_HAULER, null, dispatch, "Dispatch metric"));

        MvcResult result = mockMvc.perform(get("/api/v1/tracking-events/metrics")
                        .header("Authorization", adminToken))
                .andExpect(status().isOk())
                .andReturn();
        assertTrue(objectMapper.readTree(result.getResponse().getContentAsString())
                .get("activeCouriersCount").asLong() >= 2);
    }

    @Test
    public void testCourierCannotArriveOrPerformLaterTransitionsThroughEitherEndpoint() throws Exception {
        String trackingId = createTestShipment(1);
        ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
        long eventCountBefore = trackingEventRepository.count();
        for (ParcelStatus target : List.of(ParcelStatus.ARRIVED_AT_TNL,
                ParcelStatus.LOADED_TO_HAULER, ParcelStatus.COMPLETED)) {
            parcel.setCurrentStatus(target == ParcelStatus.ARRIVED_AT_TNL ? ParcelStatus.LOADED_ON_TRUCK
                    : target == ParcelStatus.LOADED_TO_HAULER ? ParcelStatus.ARRIVED_AT_TNL : ParcelStatus.LOADED_TO_HAULER);
            parcelUnitRepository.saveAndFlush(parcel);
            mockMvc.perform(post("/api/v1/tracking-events/scan")
                            .header("Authorization", fieldToken).contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(new TrackingScanRequest(trackingId, target, null, "Denied"))))
                    .andExpect(status().isForbidden());
            mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                            .header("Authorization", fieldToken).contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(new BatchTrackingScanRequest(List.of(trackingId), target, null, "Denied"))))
                    .andExpect(status().isForbidden());
        }
        assertEquals(eventCountBefore, trackingEventRepository.count());
    }

    @Test
    public void testDispatchArrivalAcrossShipmentsClearsTrucksAndReplaysWithoutDuplicateEvents() throws Exception {
        Vehicle truck = vehicleRepository.saveAndFlush(new Vehicle("VH-SCAN-001", "ARRIVAL-001", "Arrival Truck"));
        List<String> trackingIds = List.of(createTestShipment(1), createTestShipment(1));
        java.util.Map<String, List<Object>> originalState = new java.util.HashMap<>();
        for (String trackingId : trackingIds) {
            trackingService.processStatusScan(new TrackingScanRequest(trackingId, ParcelStatus.LOADED_ON_TRUCK,
                    truck.getVehicleId(), "Courier loaded"), "USR-FIELD");
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            Shipment shipment = parcel.getShipment();
            originalState.put(trackingId, java.util.Arrays.asList(parcel.getLabelStatus(), shipment.getShippingFee(),
                    shipment.getTotalAmount(), shipment.getStatementId(), shipment.getPaidAtRegistration()));
        }
        long eventCountBefore = trackingEventRepository.count();
        long waybillCountBefore = waybillRepository.count();
        long paymentCountBefore = paymentRepository.count();
        BatchTrackingScanRequest request = new BatchTrackingScanRequest(trackingIds, ParcelStatus.ARRIVED_AT_TNL, null, "Dispatch arrival");
        for (boolean isFirstAttempt : List.of(true, false)) {
            mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                            .header("Authorization", haulerToken).contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$[0].transitionApplied").value(isFirstAttempt))
                    .andExpect(jsonPath("$[1].transitionApplied").value(isFirstAttempt));
        }
        assertEquals(eventCountBefore + 2, trackingEventRepository.count());
        assertEquals(waybillCountBefore, waybillRepository.count());
        assertEquals(paymentCountBefore, paymentRepository.count());
        for (String trackingId : trackingIds) {
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            assertEquals(ParcelStatus.ARRIVED_AT_TNL, parcel.getCurrentStatus());
            assertNull(parcel.getCurrentVehicle());
            assertNull(parcel.getWaybill());
            Shipment shipment = parcel.getShipment();
            assertEquals(originalState.get(trackingId), java.util.Arrays.asList(parcel.getLabelStatus(),
                    shipment.getShippingFee(), shipment.getTotalAmount(), shipment.getStatementId(), shipment.getPaidAtRegistration()));
            List<TrackingEvent> arrivalEvents = trackingEventRepository.findByParcelUnit_TrackingIdOrderByEventTimestampAsc(trackingId)
                    .stream().filter(event -> event.getStatus() == ParcelStatus.ARRIVED_AT_TNL).toList();
            assertEquals(1, arrivalEvents.size());
            assertEquals("USR-HAULER", arrivalEvents.get(0).getStaff().getUserId());
        }
    }

    @Test
    public void testInvalidDispatchArrivalBatchRollsBackEveryParcel() throws Exception {
        List<String> trackingIds = createTestShipmentAllIds(2);
        ParcelUnit eligibleParcel = parcelUnitRepository.findById(trackingIds.get(0)).orElseThrow();
        eligibleParcel.setCurrentStatus(ParcelStatus.LOADED_ON_TRUCK);
        parcelUnitRepository.saveAndFlush(eligibleParcel);
        long eventCountBefore = trackingEventRepository.count();
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(new BatchTrackingScanRequest(
                                trackingIds, ParcelStatus.ARRIVED_AT_TNL, null, "Invalid arrival"))))
                .andExpect(status().isBadRequest());
        assertEquals(ParcelStatus.LOADED_ON_TRUCK,
                parcelUnitRepository.findById(trackingIds.get(0)).orElseThrow().getCurrentStatus());
        assertEquals(ParcelStatus.QR_GENERATED,
                parcelUnitRepository.findById(trackingIds.get(1)).orElseThrow().getCurrentStatus());
        assertEquals(eventCountBefore, trackingEventRepository.count());
    }

    @Test
    public void testDispatchArrivalRejectsLostParcelsMalformedBatchesAndUnauthenticatedRequests() throws Exception {
        List<String> trackingIds = createTestShipmentAllIds(2);
        for (String trackingId : trackingIds) {
            ParcelUnit parcel = parcelUnitRepository.findById(trackingId).orElseThrow();
            parcel.setCurrentStatus(ParcelStatus.LOADED_ON_TRUCK);
            parcel.setLost(trackingId.equals(trackingIds.get(1)));
            parcelUnitRepository.saveAndFlush(parcel);
        }
        long eventCountBefore = trackingEventRepository.count();
        BatchTrackingScanRequest request = new BatchTrackingScanRequest(trackingIds, ParcelStatus.ARRIVED_AT_TNL, null, "Lost arrival");
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isConflict());
        mockMvc.perform(post("/api/v1/tracking-events/scan")
                        .header("Authorization", haulerToken).contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(new TrackingScanRequest(
                                trackingIds.get(1), ParcelStatus.ARRIVED_AT_TNL, null, "Lost arrival"))))
                .andExpect(status().isConflict());
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(request)))
                .andExpect(status().isUnauthorized());
        for (List<String> invalidIds : List.of(List.<String>of(), List.of(" "),
                List.of(trackingIds.get(0), trackingIds.get(0)), List.of("not-a-parcel"))) {
            request.setTrackingIds(invalidIds);
            mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                            .header("Authorization", haulerToken).contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isBadRequest());
        }
        assertEquals(eventCountBefore, trackingEventRepository.count());
        for (String trackingId : trackingIds) {
            assertEquals(ParcelStatus.LOADED_ON_TRUCK,
                    parcelUnitRepository.findById(trackingId).orElseThrow().getCurrentStatus());
        }
    }

    @Test
    public void testMultiParcelBatchScanPersistsAllEventsStatusesAndRollupCorrectly() throws Exception {
        ShipmentRegistrationRequest createReq = new ShipmentRegistrationRequest();
        createReq.setClientId("CL-001");
        createReq.setRecipientAddress("Batched Arrival St");
        createReq.setRecipientContact("09175551234");
        createReq.setQuantity(10);
        createReq.setChargeModel(ChargeModel.PER_KILO);
        createReq.setShippingFee(new BigDecimal("400.00"));
        createReq.setOtherCharges(BigDecimal.ZERO);
        createReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        createReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        createReq.setExpectedVolumetricDivisor(5000);
        List<ParcelUnitRequest> parcels = new ArrayList<>();
        for (int i = 1; i <= 10; i++) {
            parcels.add(new ParcelUnitRequest(i, new BigDecimal("1.0"), new BigDecimal("10"), new BigDecimal("10"), new BigDecimal("10")));
        }
        createReq.setParcels(parcels);

        MvcResult created = mockMvc.perform(post("/api/v1/shipments")
                        .header("Authorization", adminToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(createReq)))
                .andExpect(status().isCreated())
                .andReturn();
        var createdJson = objectMapper.readTree(created.getResponse().getContentAsString());
        List<String> trackingIds = new ArrayList<>();
        createdJson.get("trackingIds").forEach(node -> trackingIds.add(node.asText()));
        assertEquals(10, trackingIds.size());

        // 1. Batch-load all 10 parcels onto truck
        BatchTrackingScanRequest loadReq = new BatchTrackingScanRequest();
        loadReq.setTrackingIds(trackingIds);
        loadReq.setTargetStatus(ParcelStatus.LOADED_ON_TRUCK);
        loadReq.setVehicleId("VH-001");
        loadReq.setRemarks("Batch truck load");

        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", fieldToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(loadReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(10))
                .andExpect(jsonPath("$[0].transitionApplied").value(true))
                .andExpect(jsonPath("$[9].statusRollup").value("10 / 10 Loaded on Truck"));

        // 2. Batch-arrive all 10 parcels in Daet
        long eventsBeforeArrival = trackingEventRepository.count();
        BatchTrackingScanRequest arriveReq = new BatchTrackingScanRequest();
        arriveReq.setTrackingIds(trackingIds);
        arriveReq.setTargetStatus(ParcelStatus.ARRIVED_AT_TNL);
        arriveReq.setRemarks("Batch arrival in Daet");

        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(arriveReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(10))
                .andExpect(jsonPath("$[0].transitionApplied").value(true))
                .andExpect(jsonPath("$[9].statusRollup").value("10 / 10 Arrived in Daet"));

        assertEquals(eventsBeforeArrival + 10, trackingEventRepository.count());
        for (String tid : trackingIds) {
            ParcelUnit unit = parcelUnitRepository.findById(tid).orElseThrow();
            assertEquals(ParcelStatus.ARRIVED_AT_TNL, unit.getCurrentStatus());
            assertNull(unit.getCurrentVehicle());
        }

        // 3. Replaying the same batch is idempotent and inserts zero extra tracking_event rows
        mockMvc.perform(post("/api/v1/tracking-events/batch-scan")
                        .header("Authorization", haulerToken)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(arriveReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].transitionApplied").value(false))
                .andExpect(jsonPath("$[9].statusRollup").value("10 / 10 Arrived in Daet"));
        assertEquals(eventsBeforeArrival + 10, trackingEventRepository.count());
    }

    private void assertTransitionAuthority(UserRole role, Set<ParcelStatus> allowedStatuses) {
        for (ParcelStatus targetStatus : ParcelStatus.values()) {
            TrackingTransitionPolicy.StaffAuthorizationDecision expected = allowedStatuses.contains(targetStatus)
                    ? TrackingTransitionPolicy.StaffAuthorizationDecision.ALLOWED
                    : TrackingTransitionPolicy.StaffAuthorizationDecision.DENIED;
            assertEquals(expected, transitionPolicy.decideStaffAuthorization(role, targetStatus),
                    role + " authority mismatch for " + targetStatus);
        }
    }
}
