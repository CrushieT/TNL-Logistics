package com.tnl.logistics.controller;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tnl.logistics.dto.ParcelUnitRequest;
import com.tnl.logistics.dto.PaymentRecordRequest;
import com.tnl.logistics.dto.SaveStatementRequest;
import com.tnl.logistics.dto.ShipmentRegistrationRequest;
import com.tnl.logistics.model.ChargeModel;
import com.tnl.logistics.model.Client;
import com.tnl.logistics.model.PaymentMethod;
import com.tnl.logistics.model.RegisteredVia;
import com.tnl.logistics.model.Soa;
import com.tnl.logistics.model.SoaBatch;
import com.tnl.logistics.repository.ClientRepository;
import com.tnl.logistics.repository.SoaBatchRepository;
import com.tnl.logistics.repository.SoaRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.test.context.support.WithMockUser;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Transactional
public class SoaIntegrationTest {

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private ClientRepository clientRepository;

    @Autowired
    private SoaBatchRepository soaBatchRepository;

    @Autowired
    private SoaRepository soaRepository;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbcTemplate;

    @Autowired
    private com.tnl.logistics.service.SystemSettingService systemSettingService;

    @Autowired
    private com.tnl.logistics.service.CollectionsService collectionsService;

    private LocalDate activeCycleDate() {
        return collectionsService.calculateActiveCycleDate(LocalDate.now(ZoneId.of("Asia/Manila")));
    }

    @BeforeEach
    void setUp() {
        jdbcTemplate.update("UPDATE system_setting SET rate_per_kilo = 100.00 WHERE setting_id = 1");
        systemSettingService.refreshCachedSettings();

        Client client = clientRepository.findById("CL-001").orElse(null);
        if (client != null) {
            client.setActive(true);
            clientRepository.save(client);
        }

        Client client2 = clientRepository.findById("CL-002").orElse(null);
        if (client2 == null) {
            clientRepository.save(new Client("CL-002", "Beta Logistics Client", "Cebu", "09170000002", "client2@beta.com", ChargeModel.FLAT, true));
        } else if (!Boolean.TRUE.equals(client2.getActive())) {
            client2.setActive(true);
            clientRepository.save(client2);
        }

        if (!clientRepository.existsById("CL-SOA-001")) {
            clientRepository.save(new Client("CL-SOA-001", "SOA Test Client", "Baguio", "09170000099", "soa@test.com", ChargeModel.FLAT, true));
        }
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void partialDeductionCapsPaymentAndBothSummaryEndpoints() throws Exception {
        ShipmentRegistrationRequest request = new ShipmentRegistrationRequest();
        request.setClientId("CL-SOA-001");
        request.setRecipientAddress("Baguio City Center");
        request.setRecipientContact("09173334444");
        request.setQuantity(1);
        request.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        request.setExpectedRatePerKilo(new BigDecimal("100.00"));
        request.setExpectedVolumetricDivisor(5000);
        request.setParcels(List.of(new ParcelUnitRequest(1, new BigDecimal("5.00"),
                BigDecimal.TEN, BigDecimal.TEN, BigDecimal.TEN)));
        var result = mockMvc.perform(post("/api/v1/shipments").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(request))).andExpect(status().isCreated()).andReturn();
        String shipmentId = objectMapper.readTree(result.getResponse().getContentAsString()).get("shipmentId").asText();
        mockMvc.perform(post("/api/v1/soa/save").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(new SaveStatementRequest("CL-SOA-001", activeCycleDate(),
                        new BigDecimal("300.00"), "Approved adjustment", "Collector"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.amountDue").value(200.00));
        mockMvc.perform(get("/api/v1/payments/shipment/" + shipmentId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.collectibleBalance").value(200.00))
                .andExpect(jsonPath("$.balance").value(500.00))
                .andExpect(jsonPath("$.paymentStatus").value("Unpaid"));
        mockMvc.perform(get("/api/v1/shipments").param("search", shipmentId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].collectibleBalance").value(200.00));
        mockMvc.perform(post("/api/v1/payments").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(new PaymentRecordRequest(shipmentId,
                        new BigDecimal("500.00"), PaymentMethod.CASH, null, LocalDate.now(), null))))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/v1/payments/shipment/" + shipmentId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.payments").isEmpty()).andExpect(jsonPath("$.collectibleBalance").value(200.00));
        for (int paymentNumber = 0; paymentNumber < 2; paymentNumber++) {
            mockMvc.perform(post("/api/v1/payments").contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(new PaymentRecordRequest(shipmentId,
                            new BigDecimal("100.00"), PaymentMethod.CASH, null, LocalDate.now(), null))))
                    .andExpect(status().isCreated());
        }
        mockMvc.perform(get("/api/v1/payments/shipment/" + shipmentId)).andExpect(status().isOk())
                .andExpect(jsonPath("$.collectibleBalance").value(0.00))
                .andExpect(jsonPath("$.balance").value(300.00))
                .andExpect(jsonPath("$.paymentStatus").value("Partial"))
                .andExpect(jsonPath("$.financialStatus").value("Settled"))
                .andExpect(jsonPath("$.payments.length()").value(2));
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testWeeklyCollectionsAndActiveCyclesEndpoints() throws Exception {
        mockMvc.perform(get("/api/v1/collections/weekly"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.collectionDate").exists())
                .andExpect(jsonPath("$.totalDue").exists())
                .andExpect(jsonPath("$.items").isArray());

        mockMvc.perform(get("/api/v1/collections/cycles"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray())
                .andExpect(jsonPath("$[0]").exists());
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testStatementPreviewAndSaveLifecycle() throws Exception {
        // 1. Register a shipment for CL-001 to ensure unbilled items in current cycle
        ShipmentRegistrationRequest shipmentReq = new ShipmentRegistrationRequest();
        shipmentReq.setClientId("CL-001");
        shipmentReq.setRecipientName("SOA Test Consignee");
        shipmentReq.setRecipientContact("09178880001");
        shipmentReq.setRecipientAddress("Baguio City Center");
        shipmentReq.setRoute("Manila -> Baguio");
        shipmentReq.setDescription("Textile Goods");
        shipmentReq.setQuantity(1);
        shipmentReq.setChargeModel(ChargeModel.FLAT);
        shipmentReq.setShippingFee(new BigDecimal("1200.00"));
        shipmentReq.setOtherCharges(BigDecimal.ZERO);
        shipmentReq.setPaidAtRegistration(false);
        shipmentReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        shipmentReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        shipmentReq.setExpectedVolumetricDivisor(5000);
        shipmentReq.setParcels(List.of(
                new ParcelUnitRequest(1, new BigDecimal("12.0"), new BigDecimal("20"), new BigDecimal("20"), new BigDecimal("20"))
        ));

        mockMvc.perform(post("/api/v1/shipments")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(shipmentReq)))
                .andExpect(status().isCreated());

        // 2. Query Statement Preview for CL-001
        mockMvc.perform(get("/api/v1/soa/preview")
                        .param("clientId", "CL-001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.clientId").value("CL-001"))
                .andExpect(jsonPath("$.clientName").exists())
                .andExpect(jsonPath("$.items").isArray());

        // 3. Save Statement with itemized deduction and collector
        SaveStatementRequest saveReq = new SaveStatementRequest(
                "CL-001",
                activeCycleDate(),
                new BigDecimal("150.00"),
                "Refused damaged outer packaging",
                "Carlos Mendoza (Field Collector)"
        );

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(saveReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.clientId").value("CL-001"))
                .andExpect(jsonPath("$.deductionAmount").value(150.00))
                .andExpect(jsonPath("$.deductionNote").value("Refused damaged outer packaging"))
                .andExpect(jsonPath("$.collectedBy").value("Carlos Mendoza (Field Collector)"))
                .andExpect(jsonPath("$.isSaved").value(true));

        // 4. Verify preview subsequently reflects persisted deduction and updated balance
        mockMvc.perform(get("/api/v1/soa/preview")
                        .param("clientId", "CL-001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.clientId").value("CL-001"))
                .andExpect(jsonPath("$.deductionAmount").value(150.00))
                .andExpect(jsonPath("$.isSaved").value(true));
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testAuthorizedCollectorsEndpoint() throws Exception {
        mockMvc.perform(get("/api/v1/soa/collectors"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray());
        mockMvc.perform(get("/api/v1/soa/collectors")
                        .with(user("USR-FIELD").roles("COURIER_STAFF")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray());
        mockMvc.perform(get("/api/v1/soa/collectors")
                        .with(user("USR-HAULER").roles("DISPATCH_STAFF")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray());
        mockMvc.perform(get("/api/v1/soa/collectors")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF")))
                .andExpect(status().isForbidden());
    }

    @Test
    @WithMockUser(username = "USR-COURIER", roles = {"COURIER_STAFF"})
    void testFieldStaffForbiddenFromSoaManagement() throws Exception {
        SaveStatementRequest saveReq = new SaveStatementRequest(
                "CL-001",
                LocalDate.now(),
                BigDecimal.ZERO,
                null,
                "Unauthorized Collector"
        );

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(saveReq)))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/soa/preview")
                        .param("clientId", "CL-001"))
                .andExpect(status().isForbidden());
    }

    @Test
    @WithMockUser(username = "USR-RECEIVING", roles = {"RECEIVING_STAFF"})
    void testSaveStatementValidationConstraints() throws Exception {
        // 1. Negative deduction amount
        SaveStatementRequest negativeDeduction = new SaveStatementRequest(
                "CL-001",
                LocalDate.now(),
                new BigDecimal("-50.00"),
                "Invalid negative deduction",
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(negativeDeduction)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.deductionAmount").value("Deduction amount must be zero or positive"));

        // 2. Blank client ID
        SaveStatementRequest blankClientId = new SaveStatementRequest(
                "   ",
                LocalDate.now(),
                BigDecimal.ZERO,
                "Valid note",
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(blankClientId)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.clientId").value("Client ID is required"));

        // 3. Missing target date
        SaveStatementRequest missingTargetDate = new SaveStatementRequest(
                "CL-001",
                null,
                BigDecimal.ZERO,
                "Valid note",
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(missingTargetDate)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.targetDate").value("Target date is required"));

        // 4. Oversized deduction note (>255 characters)
        SaveStatementRequest oversizedNote = new SaveStatementRequest(
                "CL-001",
                LocalDate.now(),
                BigDecimal.ZERO,
                "X".repeat(256),
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(oversizedNote)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.deductionNote").value("Deduction note must not exceed 255 characters"));

        // 5. Oversized collectedBy (>150 characters)
        SaveStatementRequest oversizedCollector = new SaveStatementRequest(
                "CL-001",
                LocalDate.now(),
                BigDecimal.ZERO,
                "Valid note",
                "Y".repeat(151)
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(oversizedCollector)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.collectedBy").value("Collected by must not exceed 150 characters"));

        // 6. Fractional precision exceeding 2 decimal places
        SaveStatementRequest excessDecimals = new SaveStatementRequest(
                "CL-001",
                LocalDate.now(),
                new BigDecimal("100.555"),
                "Valid note",
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(excessDecimals)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Validation Failed"))
                .andExpect(jsonPath("$.fieldErrors.deductionAmount").value("Deduction amount must have at most 2 decimal places"));
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testSaveStatementDeductionExceedingRemainingBalanceRejected() throws Exception {
        // Register a shipment with 1200.00 total charges
        ShipmentRegistrationRequest shipmentReq = new ShipmentRegistrationRequest();
        shipmentReq.setClientId("CL-SOA-001");
        shipmentReq.setRecipientName("Consignee Limit Test");
        shipmentReq.setRecipientContact("09171112233");
        shipmentReq.setRecipientAddress("Baguio City Center");
        shipmentReq.setRoute("Manila -> Baguio");
        shipmentReq.setDescription("Textile Goods");
        shipmentReq.setQuantity(1);
        shipmentReq.setChargeModel(ChargeModel.FLAT);
        shipmentReq.setShippingFee(new BigDecimal("1200.00"));
        shipmentReq.setOtherCharges(BigDecimal.ZERO);
        shipmentReq.setPaidAtRegistration(false);
        shipmentReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        shipmentReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        shipmentReq.setExpectedVolumetricDivisor(5000);
        shipmentReq.setParcels(List.of(
                new ParcelUnitRequest(1, new BigDecimal("12.0"), new BigDecimal("10"), new BigDecimal("10"), new BigDecimal("10"))
        ));

        mockMvc.perform(post("/api/v1/shipments")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(shipmentReq)))
                .andExpect(status().isCreated());

        // Attempt to save deduction of 1500.00 (which exceeds 1200.00 remaining balance)
        SaveStatementRequest excessiveDeduction = new SaveStatementRequest(
                "CL-SOA-001",
                LocalDate.now(),
                new BigDecimal("1500.00"),
                "Excessive deduction attempt",
                "Carlos Mendoza"
        );

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(excessiveDeduction)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error").value("Bad Request"))
                .andExpect(jsonPath("$.message", containsString("cannot exceed remaining statement balance")));
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testZeroBalanceDeductionSettlesWithoutCreatingPaymentAndCanReopen() throws Exception {
        ShipmentRegistrationRequest shipmentReq = new ShipmentRegistrationRequest();
        shipmentReq.setClientId("CL-SOA-001");
        shipmentReq.setRecipientName("Settlement Test Consignee");
        shipmentReq.setRecipientContact("09173334444");
        shipmentReq.setRecipientAddress("Baguio City Center");
        shipmentReq.setRoute("Manila -> Baguio");
        shipmentReq.setDescription("Settlement Test");
        shipmentReq.setQuantity(1);
        shipmentReq.setChargeModel(ChargeModel.FLAT);
        shipmentReq.setShippingFee(new BigDecimal("500.00"));
        shipmentReq.setOtherCharges(BigDecimal.ZERO);
        shipmentReq.setPaidAtRegistration(false);
        shipmentReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        shipmentReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        shipmentReq.setExpectedVolumetricDivisor(5000);
        shipmentReq.setParcels(List.of(
                new ParcelUnitRequest(1, new BigDecimal("5.0"), new BigDecimal("10"), new BigDecimal("10"), new BigDecimal("10"))
        ));

        var registration = mockMvc.perform(post("/api/v1/shipments")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(shipmentReq)))
                .andExpect(status().isCreated())
                .andReturn();
        String shipmentId = objectMapper.readTree(registration.getResponse().getContentAsString())
                .get("shipmentId").asText();

        SaveStatementRequest settleRequest = new SaveStatementRequest(
                "CL-SOA-001",
                activeCycleDate(),
                new BigDecimal("500.00"),
                "Approved full statement adjustment",
                "Carlos Mendoza"
        );

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(settleRequest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.amountDue").value(0.00))
                .andExpect(jsonPath("$.status").value("SETTLED"));

        mockMvc.perform(get("/api/v1/shipments")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF"))
                        .param("search", shipmentId)
                        .param("paymentStatus", "Settled"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.content[0].shipmentId").value(shipmentId))
                .andExpect(jsonPath("$.content[0].payment").value("Unpaid"))
                .andExpect(jsonPath("$.content[0].financialStatus").value("Settled"))
                .andExpect(jsonPath("$.content[0].collectibleBalance").value(0.00));

        mockMvc.perform(get("/api/v1/payments/shipment/{shipmentId}", shipmentId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentStatus").value("Unpaid"))
                .andExpect(jsonPath("$.financialStatus").value("Settled"))
                .andExpect(jsonPath("$.collectibleBalance").value(0.00))
                .andExpect(jsonPath("$.statementAdjustment.amount").value(500.00))
                .andExpect(jsonPath("$.statementAdjustment.status").value("SETTLED"))
                .andExpect(jsonPath("$.payments").isEmpty());

        PaymentRecordRequest blockedPayment = new PaymentRecordRequest(
                shipmentId,
                new BigDecimal("100.00"),
                PaymentMethod.CASH,
                "CASH-BLOCKED-001",
                LocalDate.now(),
                "Must be rejected while SOA is settled"
        );
        mockMvc.perform(post("/api/v1/payments")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(blockedPayment)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.message", containsString("belongs to settled statement")));

        SaveStatementRequest reopenRequest = new SaveStatementRequest(
                "CL-SOA-001",
                activeCycleDate(),
                new BigDecimal("300.00"),
                "Reduced statement adjustment",
                "Carlos Mendoza"
        );
        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(reopenRequest)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.amountDue").value(200.00))
                .andExpect(jsonPath("$.status").value("FOR_COLLECTION"));

        PaymentRecordRequest reopenedPayment = new PaymentRecordRequest(
                shipmentId,
                new BigDecimal("200.00"),
                PaymentMethod.CASH,
                "CASH-REOPENED-001",
                LocalDate.now(),
                "Payment after adjustment was reduced"
        );
        mockMvc.perform(post("/api/v1/payments")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(reopenedPayment)))
                .andExpect(status().isCreated());
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testManualSoaBatchIsolationBetweenDistinctClients() throws Exception {
        LocalDate cycleDate = activeCycleDate();
        SaveStatementRequest saveReq1 = new SaveStatementRequest(
                "CL-001",
                cycleDate,
                BigDecimal.ZERO,
                null,
                "Carlos Mendoza"
        );
        SaveStatementRequest saveReq2 = new SaveStatementRequest(
                "CL-002",
                cycleDate,
                BigDecimal.ZERO,
                null,
                "Carlos Mendoza"
        );

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(saveReq1)))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(saveReq2)))
                .andExpect(status().isOk());

        List<SoaBatch> batches = soaBatchRepository.findAll();
        boolean hasClient1Batch = batches.stream().anyMatch(b -> b.getBatchId().contains("CL-001"));
        boolean hasClient2Batch = batches.stream().anyMatch(b -> b.getBatchId().contains("CL-002"));
        assertTrue(hasClient1Batch, "Expected distinct batch scoped to CL-001");
        assertTrue(hasClient2Batch, "Expected distinct batch scoped to CL-002");
    }

    @Test
    @WithMockUser(username = "USR-ADMIN", roles = {"ADMIN"})
    void testSavedSoaReflectsSubsequentPayments() throws Exception {
        // 1. Register a shipment with 1000.00 fee
        ShipmentRegistrationRequest shipmentReq = new ShipmentRegistrationRequest();
        shipmentReq.setClientId("CL-SOA-001");
        shipmentReq.setRecipientName("Payment Sync Consignee");
        shipmentReq.setRecipientContact("09172223333");
        shipmentReq.setRecipientAddress("Baguio City Center");
        shipmentReq.setRoute("Manila -> Baguio");
        shipmentReq.setDescription("Payment Sync Test");
        shipmentReq.setQuantity(1);
        shipmentReq.setChargeModel(ChargeModel.FLAT);
        shipmentReq.setShippingFee(new BigDecimal("1000.00"));
        shipmentReq.setOtherCharges(BigDecimal.ZERO);
        shipmentReq.setPaidAtRegistration(false);
        shipmentReq.setRegisteredVia(RegisteredVia.DESKTOP_OFFICE);
        shipmentReq.setExpectedRatePerKilo(new BigDecimal("100.00"));
        shipmentReq.setExpectedVolumetricDivisor(5000);
        shipmentReq.setParcels(List.of(
                new ParcelUnitRequest(1, new BigDecimal("10.0"), new BigDecimal("15"), new BigDecimal("15"), new BigDecimal("15"))
        ));

        var regRes = mockMvc.perform(post("/api/v1/shipments")
                        .with(user("USR-OFFICE").roles("RECEIVING_STAFF"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(shipmentReq)))
                .andExpect(status().isCreated())
                .andReturn();

        String shipmentId = objectMapper.readTree(regRes.getResponse().getContentAsString()).get("shipmentId").asText();

        // 2. Record initial payment of 300.00 prior to saving SOA
        PaymentRecordRequest initialPayment = new PaymentRecordRequest(
                shipmentId,
                new BigDecimal("300.00"),
                PaymentMethod.CASH,
                "CASH-INIT-001",
                LocalDate.now(),
                "Initial partial payment"
        );
        mockMvc.perform(post("/api/v1/payments")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(initialPayment)))
                .andExpect(status().isCreated());

        // 3. Save SOA for CL-SOA-001
        SaveStatementRequest saveReq = new SaveStatementRequest(
                "CL-SOA-001",
                activeCycleDate(),
                BigDecimal.ZERO,
                null,
                "Carlos Mendoza"
        );
        var saveRes = mockMvc.perform(post("/api/v1/soa/save")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(saveReq)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalCharges").value(1000.00))
                .andExpect(jsonPath("$.totalPaid").value(300.00))
                .andExpect(jsonPath("$.amountDue").value(700.00))
                .andExpect(jsonPath("$.isSaved").value(true))
                .andReturn();

        String statementId = objectMapper.readTree(saveRes.getResponse().getContentAsString()).get("soaNo").asText();

        // 4. Record subsequent payment of 200.00 after SOA is saved
        PaymentRecordRequest subsequentPayment = new PaymentRecordRequest(
                shipmentId,
                new BigDecimal("200.00"),
                PaymentMethod.GCASH,
                "GCASH-SUB-002",
                LocalDate.now(),
                "Subsequent payment after SOA finalized"
        );
        mockMvc.perform(post("/api/v1/payments")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(subsequentPayment)))
                .andExpect(status().isCreated());

        // 5. Verify statement preview dynamically reflects live payments (totalPaid = 500.00, amountDue = 500.00)
        mockMvc.perform(get("/api/v1/soa/preview")
                        .param("clientId", "CL-SOA-001"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.clientId").value("CL-SOA-001"))
                .andExpect(jsonPath("$.isSaved").value(true))
                .andExpect(jsonPath("$.totalCharges").value(1000.00))
                .andExpect(jsonPath("$.totalPaid").value(500.00))
                .andExpect(jsonPath("$.amountDue").value(500.00));

        // 6. Verify persisted SOA entity in database is synchronized
        Soa persistedSoa = soaRepository.findById(statementId).orElseThrow();
        assertEquals(0, new BigDecimal("500.00").compareTo(persistedSoa.getTotalPaid()));
        assertEquals(0, new BigDecimal("500.00").compareTo(persistedSoa.getOutstandingBalance()));

        // 7. Verify persisted WeeklyCollection entity in database is also synchronized
        com.tnl.logistics.model.WeeklyCollection persistedCollection = persistedSoa.getCollection();
        assertEquals(0, new BigDecimal("500.00").compareTo(persistedCollection.getTotalPaid()));
        assertEquals(0, new BigDecimal("500.00").compareTo(persistedCollection.getBalance()));
        assertEquals("FOR_COLLECTION", persistedCollection.getStatus());
    }
}
