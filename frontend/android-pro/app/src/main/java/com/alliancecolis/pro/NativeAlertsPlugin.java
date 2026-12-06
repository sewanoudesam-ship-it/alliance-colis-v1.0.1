package com.alliancecolis.pro;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.os.Handler;
import android.os.Looper;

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
    private static MediaPlayer foregroundPlayer;
    private static AudioManager audioManager;
    private static AudioFocusRequest audioFocusRequest;
    private static final Handler ALERT_HANDLER = new Handler(Looper.getMainLooper());
    private static final Runnable STOP_FOREGROUND_ALERT = NativeAlertsPlugin::stopForegroundAlert;

    @PluginMethod
    public void startAlert(PluginCall call) {
        if (call.getString("alertKind", null) != null) {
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
            return;
        }

        stopForegroundAlert();
        try {
            Context context = getContext();
            audioManager = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (audioManager != null) {
                if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build())
                        .build();
                    audioManager.requestAudioFocus(audioFocusRequest);
                } else {
                    audioManager.requestAudioFocus(null, AudioManager.STREAM_NOTIFICATION, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
                }
            }
            foregroundPlayer = MediaPlayer.create(context, R.raw.alliance_colis_coursier);
            if (foregroundPlayer == null) throw new IllegalStateException("alert_audio_unavailable");
            foregroundPlayer.setLooping(true);
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.LOLLIPOP) {
                foregroundPlayer.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build());
            }
            foregroundPlayer.start();
            ALERT_HANDLER.postDelayed(STOP_FOREGROUND_ALERT, 40000L);
            call.resolve();
        } catch (Exception error) {
            stopForegroundAlert();
            call.reject("alert_audio_unavailable");
        }
    }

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
        stopForegroundAlert();
        String referenceType = call.getString("referenceType", "");
        String referenceId = call.getString("referenceId", "");
        if (!referenceType.isEmpty() && !referenceId.isEmpty()) {
            NativeAlertNotifier.cancel(getContext(), referenceType, referenceId, null);
        }
        call.resolve();
    }

    private static void stopForegroundAlert() {
        ALERT_HANDLER.removeCallbacks(STOP_FOREGROUND_ALERT);
        if (foregroundPlayer != null) {
            try { if (foregroundPlayer.isPlaying()) foregroundPlayer.stop(); } catch (IllegalStateException ignored) { }
            foregroundPlayer.release();
            foregroundPlayer = null;
        }
        if (audioManager != null) {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O && audioFocusRequest != null) {
                audioManager.abandonAudioFocusRequest(audioFocusRequest);
            } else {
                audioManager.abandonAudioFocus(null);
            }
        }
        audioFocusRequest = null;
        audioManager = null;
    }
}
