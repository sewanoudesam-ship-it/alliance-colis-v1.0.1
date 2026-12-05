package com.alliancecolis.client;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.text.TextUtils;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

public class AllianceAlertMessagingService extends MessagingService {
    private static final String APP_ID = "com.alliancecolis.client";
    private static final String CHANNEL_COURIER = "alliance-courier-offers-v2";
    private static final String CHANNEL_SHOP = "alliance-shop-orders-v2";
    private static final String CHANNEL_GENERAL = "alliance-general-v2";
    private static final String TAG_PREFIX = "ac-alert:";
    private static final String EXTRA_STOP_TAG = "acStopTag";
    private static final String EXTRA_STOP_ID = "acStopId";

    @Override
    public void onMessageReceived(RemoteMessage remoteMessage) {
        super.onMessageReceived(remoteMessage);
        Map<String, String> data = remoteMessage.getData();
        if (!APP_ID.equals(data.get("appId"))) return;
        String type = data.get("type");
        if ("alert_stop".equals(type)) {
            cancelAlert(data);
            return;
        }
        if (!"app_notification".equals(type)) return;
        showNotification(data);
    }

    private void cancelAlert(Map<String, String> data) {
        String tag = data.get("alertTag");
        if (TextUtils.isEmpty(tag)) {
            String refType = data.get("referenceType");
            String refId = data.get("referenceId");
            if (!TextUtils.isEmpty(refType) && !TextUtils.isEmpty(refId)) tag = TAG_PREFIX + refType + ":" + refId;
        }
        if (TextUtils.isEmpty(tag)) return;
        int id = Math.abs(tag.hashCode());
        NotificationManagerCompat.from(this).cancel(tag, id);
    }

    private void showNotification(Map<String, String> data) {
        String kind = data.get("alertKind");
        boolean courierOffer = "courier_offer".equals(kind);
        boolean shopOrder = "shop_order".equals(kind);
        boolean urgent = courierOffer || shopOrder;
        String referenceType = emptyToDefault(data.get("referenceType"), "notification");
        String referenceId = emptyToDefault(data.get("referenceId"), data.get("notificationId"));
        String tag = urgent ? TAG_PREFIX + referenceType + ":" + referenceId : "ac-notification:" + data.get("notificationId");
        if (TextUtils.isEmpty(referenceId)) return;

        long now = System.currentTimeMillis();
        long until = parseLong(data.get("alertUntilMs"), now + 40000L);
        if (urgent && until <= now) return;
        long ttl = urgent ? Math.min(40000L, until - now) : 0L;
        String seenKey = "seen:" + tag;
        long seenAt = getSharedPreferences("native_alerts_v2", MODE_PRIVATE).getLong(seenKey, 0L);
        if (seenAt > 0L && now - seenAt < (urgent ? 120000L : 86400000L)) return;

        String channelId = courierOffer ? CHANNEL_COURIER : shopOrder ? CHANNEL_SHOP : CHANNEL_GENERAL;
        ensureChannels();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;

        String title = emptyToDefault(data.get("title"), "Alliance Colis");
        String body = emptyToDefault(data.get("body"), "Vous avez une nouvelle notification.");
        Intent content = new Intent(this, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("acAlertType", "app_notification")
            .putExtra("acAlertNotificationId", data.get("notificationId"))
            .putExtra("acAlertReferenceType", data.get("referenceType"))
            .putExtra("acAlertReferenceId", data.get("referenceId"));
        PendingIntent contentIntent = PendingIntent.getActivity(this, notificationId(tag), content,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, channelId)
            .setSmallIcon(getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setPriority(urgent ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT);
        if (urgent) {
            Intent stop = new Intent(this, NativeAlertActionReceiver.class)
                .setAction(NativeAlertActionReceiver.ACTION_STOP)
                .putExtra(EXTRA_STOP_TAG, tag)
                .putExtra(EXTRA_STOP_ID, notificationId(tag));
            PendingIntent stopIntent = PendingIntent.getBroadcast(this, notificationId(tag) + 1, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(0, "Couper", stopIntent).setTimeoutAfter(ttl);
        }
        Notification notification = builder.build();
        if (urgent) notification.flags |= Notification.FLAG_INSISTENT;
        NotificationManagerCompat.from(this).notify(tag, notificationId(tag), notification);
        getSharedPreferences("native_alerts_v2", MODE_PRIVATE).edit().putLong(seenKey, now).apply();
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        Uri courierSound = Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.alliance_colis_coursier);
        Uri shopSound = Uri.parse("android.resource://" + getPackageName() + "/" + R.raw.alliance_colis_boutique);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        if (manager.getNotificationChannel(CHANNEL_COURIER) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_COURIER, "Propositions de courses", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Nouvelles propositions de course, arrêt automatique à l’échéance ou après 40 secondes.");
            channel.setSound(courierSound, attrs);
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[]{0, 700, 300, 700});
            manager.createNotificationChannel(channel);
        }
        if (manager.getNotificationChannel(CHANNEL_SHOP) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_SHOP, "Nouvelles commandes boutique", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Nouvelle commande contenant des articles de votre boutique uniquement.");
            channel.setSound(shopSound, attrs);
            channel.enableVibration(true);
            channel.setVibrationPattern(new long[]{0, 500, 250, 500});
            manager.createNotificationChannel(channel);
        }
        if (manager.getNotificationChannel(CHANNEL_GENERAL) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_GENERAL, "Notifications ordinaires", NotificationManager.IMPORTANCE_DEFAULT);
            channel.setDescription("Notifications Alliance Colis non urgentes.");
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
        }
    }

    private static int notificationId(String tag) { return Math.abs(tag.hashCode()); }
    private static long parseLong(String value, long fallback) {
        try { return Long.parseLong(value); } catch (Exception ignored) { return fallback; }
    }
    private static String emptyToDefault(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }
}
