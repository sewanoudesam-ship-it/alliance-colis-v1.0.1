package com.alliancecolis.client;

import android.content.Intent;

import androidx.core.app.NotificationManagerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativeAlerts")
public class NativeAlertsPlugin extends Plugin {
    private static final String EXTRA_TYPE = "acAlertType";
    private static final String EXTRA_NOTIFICATION_ID = "acAlertNotificationId";
    private static final String EXTRA_REFERENCE_TYPE = "acAlertReferenceType";
    private static final String EXTRA_REFERENCE_ID = "acAlertReferenceId";

    @PluginMethod
    public void consumeLaunchAction(PluginCall call) {
        Intent intent = getActivity().getIntent();
        JSObject result = new JSObject();
        String type = intent.getStringExtra(EXTRA_TYPE);
        if (type != null) {
            result.put("type", type);
            result.put("notificationId", intent.getStringExtra(EXTRA_NOTIFICATION_ID));
            result.put("referenceType", intent.getStringExtra(EXTRA_REFERENCE_TYPE));
            result.put("referenceId", intent.getStringExtra(EXTRA_REFERENCE_ID));
            intent.removeExtra(EXTRA_TYPE);
            intent.removeExtra(EXTRA_NOTIFICATION_ID);
            intent.removeExtra(EXTRA_REFERENCE_TYPE);
            intent.removeExtra(EXTRA_REFERENCE_ID);
            getActivity().setIntent(intent);
        }
        call.resolve(result);
    }

    @PluginMethod
    public void stopAlert(PluginCall call) {
        String referenceType = call.getString("referenceType", "");
        String referenceId = call.getString("referenceId", "");
        if (!referenceType.isEmpty() && !referenceId.isEmpty()) {
            String tag = "ac-alert:" + referenceType + ":" + referenceId;
            NotificationManagerCompat.from(getContext()).cancel(tag, Math.abs(tag.hashCode()));
        }
        call.resolve();
    }
}
