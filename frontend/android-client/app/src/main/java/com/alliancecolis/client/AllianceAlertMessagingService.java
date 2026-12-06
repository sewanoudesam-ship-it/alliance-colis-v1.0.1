package com.alliancecolis.client;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/** Garde le relais JS Capacitor et publie aussi la notification système en arrière-plan. */
public class AllianceAlertMessagingService extends MessagingService {
    private static final String APP_ID = "com.alliancecolis.client";

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();
        if (!APP_ID.equals(data.get("appId"))) return;
        if ("alert_stop".equals(data.get("type"))) {
            NativeAlertNotifier.cancel(this, data.get("referenceType"), data.get("referenceId"), data.get("alertTag"));
            return;
        }
        if ("app_notification".equals(data.get("type"))) NativeAlertNotifier.show(this, data);
    }
}
