package com.tnl.logistics.dto;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;

import java.math.BigDecimal;

/**
 * Request payload for Admin per-unit parcel dimension and weight editing.
 */
public class ParcelUnitDimensionUpdateRequest {

    @NotNull(message = "Weight is required")
    @DecimalMin(value = "0.01", message = "Weight must be positive")
    @DecimalMax(value = "50000.00", message = "Weight per unit cannot exceed 50000 kg")
    @Digits(integer = 6, fraction = 2, message = "Weight must have up to 6 integer digits and 2 decimal places")
    private BigDecimal weightKg;

    @NotNull(message = "Length is required")
    @DecimalMin(value = "0.1", message = "Length must be positive")
    @DecimalMax(value = "3000.00", message = "Length per unit cannot exceed 3000 cm")
    @Digits(integer = 6, fraction = 2, message = "Length must have up to 6 integer digits and 2 decimal places")
    private BigDecimal lengthCm;

    @NotNull(message = "Width is required")
    @DecimalMin(value = "0.1", message = "Width must be positive")
    @DecimalMax(value = "1000.00", message = "Width per unit cannot exceed 1000 cm")
    @Digits(integer = 6, fraction = 2, message = "Width must have up to 6 integer digits and 2 decimal places")
    private BigDecimal widthCm;

    @NotNull(message = "Height is required")
    @DecimalMin(value = "0.1", message = "Height must be positive")
    @DecimalMax(value = "1000.00", message = "Height per unit cannot exceed 1000 cm")
    @Digits(integer = 6, fraction = 2, message = "Height must have up to 6 integer digits and 2 decimal places")
    private BigDecimal heightCm;

    private boolean recalculateShippingFee = false;

    private Long expectedRevision;

    public ParcelUnitDimensionUpdateRequest() {}

    public BigDecimal getWeightKg() { return weightKg; }
    public void setWeightKg(BigDecimal weightKg) { this.weightKg = weightKg; }

    public BigDecimal getLengthCm() { return lengthCm; }
    public void setLengthCm(BigDecimal lengthCm) { this.lengthCm = lengthCm; }

    public BigDecimal getWidthCm() { return widthCm; }
    public void setWidthCm(BigDecimal widthCm) { this.widthCm = widthCm; }

    public BigDecimal getHeightCm() { return heightCm; }
    public void setHeightCm(BigDecimal heightCm) { this.heightCm = heightCm; }

    public boolean isRecalculateShippingFee() { return recalculateShippingFee; }
    public void setRecalculateShippingFee(boolean recalculateShippingFee) { this.recalculateShippingFee = recalculateShippingFee; }

    public Long getExpectedRevision() { return expectedRevision; }
    public void setExpectedRevision(Long expectedRevision) { this.expectedRevision = expectedRevision; }
}
