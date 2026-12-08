package com.tnl.logistics.repository;

import com.tnl.logistics.model.PrintEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

@Repository
public interface PrintEventRepository extends JpaRepository<PrintEvent, Long> {

    Optional<PrintEvent> findTopByParcelUnit_TrackingIdOrderByPrintTimestampDescPrintIdDesc(String trackingId);

    List<PrintEvent> findByParcelUnit_TrackingIdOrderByPrintTimestampDescPrintIdDesc(String trackingId);

    @Modifying(flushAutomatically = true)
    @Query("DELETE FROM PrintEvent e WHERE e.parcelUnit.trackingId IN :trackingIds")
    void deleteByParcelUnit_TrackingIdIn(@Param("trackingIds") Collection<String> trackingIds);
}
