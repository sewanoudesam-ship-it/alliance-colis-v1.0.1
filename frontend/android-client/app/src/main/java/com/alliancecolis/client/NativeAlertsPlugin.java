package com.alliancecolis.client;

import android.content.Intent;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashMap;
import java.util.Map;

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
            NativeAlertNotifier.cancel(getContext(), referenceType, referenceId, null);
        }
        call.resolve();
    }

    @PluginMethod
    public void startAlert(PluginCall call) {
        String alertKind = call.getString("alertKind", "");
        String referenceType = call.getString("referenceType", "");
        String referenceId = call.getString("referenceId", "");
        if (!("courier_offer".equals(alertKind) || "shop_order".equals(alertKind))
            || referenceType.isEmpty() || referenceId.isEmpty()) {
            call.reject("invalid_native_alert");
            return;
        }
        Map<String, String> data = new HashMap<>();
        data.put("type", "app_notification");
        data.put("appId", getContext().getPackageName());
        data.put("alertKind", alertKind);
        data.put("referenceType", referenceType);
        data.put("referenceId", referenceId);
        data.put("notificationId", call.getString("notificationId", ""));
        data.put("title", call.getString("title", "Alliance Colis"));
        data.put("body", call.getString("body", "Nouvelle alerte Alliance Colis."));
        data.put("alertUntilMs", call.getString("alertUntilMs", String.valueOf(System.currentTimeMillis() + 40000L)));
        NativeAlertNotifier.show(getContext(), data);
        call.resolve();
    }
}
