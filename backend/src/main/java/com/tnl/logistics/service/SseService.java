package com.tnl.logistics.service;

import com.tnl.logistics.dto.ShipmentSummaryResponse;
import com.tnl.logistics.dto.TrackingScanResponse;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;

public interface SseService {

    SseEmitter registerClient(String userId, Integer tokenVersion, Long authDeadlineMillis);

    void closeStreamsForUser(String userId);

    void broadcastEvent(String eventName, Object data);

    void broadcastTrackingScan(TrackingScanResponse response);

    void broadcastShipmentCreated(ShipmentSummaryResponse shipment);

    void broadcastShipmentUpdated(ShipmentSummaryResponse shipment);

    void broadcastShipmentDeleted(String shipmentId);

    void broadcastLabelPrint(String shipmentId, List<String> trackingIds);

    void broadcastPaymentRecorded(Object payment);

    void broadcastSoaUpdated(String soaNo, String clientId, List<String> shipmentIds);

    void sendHeartbeat();
}
