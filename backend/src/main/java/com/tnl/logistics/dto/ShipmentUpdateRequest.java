package com.tnl.logistics.dto;

import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

/**
 * Request payload for Admin shipment editing.
 * Recipient details remain unchanged unless clientId changes, in which case they sync from the selected client.
 */
public class ShipmentUpdateRequest {

    @NotBlank(message = "Client ID is required")
    private String clientId;

    @Size(max = 150, message = "Route cannot exceed 150 characters")
    private String route;

    @Size(max = 120, message = "Description cannot exceed 120 characters")
    private String description;

    @NotNull(message = "Shipping fee is required")
    @PositiveOrZero(message = "Shipping fee must be zero or positive")
    @Digits(integer = 10, fraction = 2, message = "Shipping fee must have up to 10 integer digits and 2 decimal places")
    private BigDecimal shippingFee;

    @NotNull(message = "Other charges are required")
    @PositiveOrZero(message = "Charges must be zero or positive")
    @Digits(integer = 10, fraction = 2, message = "Charges must have up to 10 integer digits and 2 decimal places")
    private BigDecimal otherCharges;

    public ShipmentUpdateRequest() {}

    public String getClientId() { return clientId; }
    public void setClientId(String clientId) { this.clientId = clientId; }

    public String getRoute() { return route; }
    public void setRoute(String route) { this.route = route; }

    public String getDescription() { return description; }
    public void setDescription(String description) { this.description = description; }

    public BigDecimal getShippingFee() { return shippingFee; }
    public void setShippingFee(BigDecimal shippingFee) { this.shippingFee = shippingFee; }

    public BigDecimal getOtherCharges() { return otherCharges; }
    public void setOtherCharges(BigDecimal otherCharges) { this.otherCharges = otherCharges; }
}
