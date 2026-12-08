package com.tnl.logistics.repository;

import com.tnl.logistics.model.PrintAuditJob;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface PrintAuditJobRepository extends JpaRepository<PrintAuditJob, String> {
    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM PrintAuditJob j WHERE j.shipment.shipmentId = :shipmentId")
    void deleteByShipment_ShipmentId(@Param("shipmentId") String shipmentId);
}
