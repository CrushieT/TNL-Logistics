package com.tnl.logistics.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * Summary DTO for shipments data table and paginated search.
 */
public class ShipmentSummaryResponse {
    private long lostCount;
    private long deliveredCount;
    public long getLostCount() { return lostCount; }
    public void setLostCount(long count) { lostCount = count; }
    public long getDeliveredCount() { return deliveredCount; }
    public void setDeliveredCount(long count) { deliveredCount = count; }

    private String shipmentId;
    private String clientId;
    private String clientName;
    private String recipientName;
    private String recipientContact;
    private Integer quantity;
    private String status;
    private String statusRollup;
    private String payment;
    private BigDecimal totalAmount;
    private BigDecimal amountPaid;
    private BigDecimal balance;
    private String financialStatus;
    private BigDecimal collectibleBalance;
    private String statementId;
    private String route;
    private String description;
    private LocalDateTime dateRegistered;
    private String dateLabel;
    private String vehicleId;
    private String vehiclePlate;
    private int currentVehicleCount;
    private String currentVehicleId;
    private String currentVehiclePlate;
    private String displayVehicleId;
    private String displayVehiclePlate;
    private int displayVehicleCount;

    public String getDisplayVehicleId() { return displayVehicleId; }
    public void setDisplayVehicleId(String displayVehicleId) { this.displayVehicleId = displayVehicleId; }
    public String getDisplayVehiclePlate() { return displayVehiclePlate; }
    public void setDisplayVehiclePlate(String displayVehiclePlate) { this.displayVehiclePlate = displayVehiclePlate; }
    public int getDisplayVehicleCount() { return displayVehicleCount; }
    public void setDisplayVehicleCount(int displayVehicleCount) { this.displayVehicleCount = displayVehicleCount; }

    public int getCurrentVehicleCount() { return currentVehicleCount; }
    public void setCurrentVehicleCount(int currentVehicleCount) { this.currentVehicleCount = currentVehicleCount; }
    public String getCurrentVehicleId() { return currentVehicleId; }
    public void setCurrentVehicleId(String currentVehicleId) { this.currentVehicleId = currentVehicleId; }
    public String getCurrentVehiclePlate() { return currentVehiclePlate; }
    public void setCurrentVehiclePlate(String currentVehiclePlate) { this.currentVehiclePlate = currentVehiclePlate; }
    private String registeredVia;
    private Boolean allLabelsPrinted;

    public ShipmentSummaryResponse() {}

    public ShipmentSummaryResponse(String shipmentId, String clientId, String clientName, String recipientName,
                                   String recipientContact, Integer quantity, String status, String statusRollup,
                                   String payment, BigDecimal totalAmount, BigDecimal amountPaid, BigDecimal balance,
                                   String route, LocalDateTime dateRegistered, String dateLabel) {
        this(shipmentId, clientId, clientName, recipientName, recipientContact, quantity, status, statusRollup,
             payment, totalAmount, amountPaid, balance, route, dateRegistered, dateLabel, null, null, null, null);
    }

    public ShipmentSummaryResponse(String shipmentId, String clientId, String clientName, String recipientName,
                                   String recipientContact, Integer quantity, String status, String statusRollup,
                                   String payment, BigDecimal totalAmount, BigDecimal amountPaid, BigDecimal balance,
                                   String route, LocalDateTime dateRegistered, String dateLabel,
                                   String vehicleId, String vehiclePlate) {
        this(shipmentId, clientId, clientName, recipientName, recipientContact, quantity, status, statusRollup,
             payment, totalAmount, amountPaid, balance, route, dateRegistered, dateLabel, vehicleId, vehiclePlate, null, null);
    }

    public ShipmentSummaryResponse(String shipmentId, String clientId, String clientName, String recipientName,
                                   String recipientContact, Integer quantity, String status, String statusRollup,
                                   String payment, BigDecimal totalAmount, BigDecimal amountPaid, BigDecimal balance,
                                   String route, LocalDateTime dateRegistered, String dateLabel,
                                   String vehicleId, String vehiclePlate, String registeredVia, Boolean allLabelsPrinted) {
        this.shipmentId = shipmentId;
        this.clientId = clientId;
        this.clientName = clientName;
        this.recipientName = recipientName;
        this.recipientContact = recipientContact;
        this.quantity = quantity;
        this.status = status;
        this.statusRollup = statusRollup;
        this.payment = payment;
        this.totalAmount = totalAmount;
        this.amountPaid = amountPaid;
        this.balance = balance;
        this.route = route;
        this.dateRegistered = dateRegistered;
        this.dateLabel = dateLabel;
        this.vehicleId = vehicleId;
        this.vehiclePlate = vehiclePlate;
        this.registeredVia = registeredVia;
        this.allLabelsPrinted = allLabelsPrinted;
    }

    public String getShipmentId() { return shipmentId; }
    public void setShipmentId(String shipmentId) { this.shipmentId = shipmentId; }

    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }

    public String getClientName() { return clientName; }
    public void setClientName(String clientName) { this.clientName = clientName; }

    public String getRecipientName() { return recipientName; }
    public void setRecipientName(String recipientName) { this.recipientName = recipientName; }

    public String getRecipientContact() { return recipientContact; }
    public void setRecipientContact(String recipientContact) { this.recipientContact = recipientContact; }

    public Integer getQuantity() { return quantity; }
    public void setQuantity(Integer quantity) { this.quantity = quantity; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getStatusRollup() { return statusRollup; }
    public void setStatusRollup(String statusRollup) { this.statusRollup = statusRollup; }

    public String getPayment() { return payment; }
    public void setPayment(String payment) { this.payment = payment; }

    public BigDecimal getTotalAmount() { return totalAmount; }
    public void setTotalAmount(BigDecimal totalAmount) { this.totalAmount = totalAmount; }

    public BigDecimal getAmountPaid() { return amountPaid; }
    public void setAmountPaid(BigDecimal amountPaid) { this.amountPaid = amountPaid; }

    public BigDecimal getBalance() { return balance; }
    public void setBalance(BigDecimal balance) { this.balance = balance; }

    public String getFinancialStatus() { return financialStatus; }
    public void setFinancialStatus(String financialStatus) { this.financialStatus = financialStatus; }

    public BigDecimal getCollectibleBalance() { return collectibleBalance; }
    public void setCollectibleBalance(BigDecimal collectibleBalance) { this.collectibleBalance = collectibleBalance; }

    public String getStatementId() { return statementId; }
    public void setStatementId(String statementId) { this.statementId = statementId; }

    public String getRoute() { return route; }
    public void setRoute(String route) { this.route = route; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public LocalDateTime getDateRegistered() { return dateRegistered; }
    public void setDateRegistered(LocalDateTime dateRegistered) { this.dateRegistered = dateRegistered; }

    public String getDateLabel() { return dateLabel; }
    public void setDateLabel(String dateLabel) { this.dateLabel = dateLabel; }

    public String getVehicleId() { return vehicleId; }
    public void setVehicleId(String vehicleId) { this.vehicleId = vehicleId; }

    public String getVehiclePlate() { return vehiclePlate; }
    public void setVehiclePlate(String vehiclePlate) { this.vehiclePlate = vehiclePlate; }

    public String getRegisteredVia() { return registeredVia; }
    public void setRegisteredVia(String registeredVia) { this.registeredVia = registeredVia; }

    public Boolean getAllLabelsPrinted() { return allLabelsPrinted; }
    public void setAllLabelsPrinted(Boolean allLabelsPrinted) { this.allLabelsPrinted = allLabelsPrinted; }
}
