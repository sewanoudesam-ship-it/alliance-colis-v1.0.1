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

import java.util.Map;

/** Publie la même alerte native depuis FCM background et depuis le bridge foreground Capacitor. */
public final class NativeAlertNotifier {
    private static final String CHANNEL_COURIER = "alliance-courier-offers-v3";
    private static final String CHANNEL_SHOP = "alliance-shop-orders-v3";
    private static final String CHANNEL_GENERAL = "alliance-general-v3";
    private static final String TAG_PREFIX = "ac-alert:";
    private static final String EXTRA_STOP_TAG = "acStopTag";
    private static final String EXTRA_STOP_ID = "acStopId";
    private static final String PREFS = "native_alerts_v3";

    private NativeAlertNotifier() {}

    public static synchronized void show(Context context, Map<String, String> data) {
        String kind = data.get("alertKind");
        boolean courierOffer = "courier_offer".equals(kind);
        boolean shopOrder = "shop_order".equals(kind);
        boolean urgent = courierOffer || shopOrder;
        String referenceType = value(data.get("referenceType"), "notification");
        String referenceId = value(data.get("referenceId"), data.get("notificationId"));
        if (TextUtils.isEmpty(referenceId)) return;

        long now = System.currentTimeMillis();
        long until = parseLong(data.get("alertUntilMs"), now + 40000L);
        if (urgent && until <= now) return;
        long ttl = urgent ? Math.min(40000L, until - now) : 0L;
        String tag = urgent ? TAG_PREFIX + referenceType + ":" + referenceId
            : "ac-notification:" + data.get("notificationId");
        String seenKey = "seen:" + tag;
        long seenAt = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong(seenKey, 0L);
        if (seenAt > 0L && now - seenAt < (urgent ? 120000L : 86400000L)) return;

        ensureChannels(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;

        String channelId = courierOffer ? CHANNEL_COURIER : shopOrder ? CHANNEL_SHOP : CHANNEL_GENERAL;
        String title = value(data.get("title"), "Alliance Colis");
        String body = value(data.get("body"), "Vous avez une nouvelle notification.");
        Intent content = new Intent(context, MainActivity.class)
            .setFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("acAlertType", "app_notification")
            .putExtra("acAlertNotificationId", data.get("notificationId"))
            .putExtra("acAlertReferenceType", data.get("referenceType"))
            .putExtra("acAlertReferenceId", data.get("referenceId"));
        int notificationId = notificationId(tag);
        PendingIntent contentIntent = PendingIntent.getActivity(context, notificationId, content,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(context.getApplicationInfo().icon)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(contentIntent)
            .setAutoCancel(true)
            .setOnlyAlertOnce(false)
            .setPriority(urgent ? NotificationCompat.PRIORITY_HIGH : NotificationCompat.PRIORITY_DEFAULT);
        if (urgent) {
            Intent stop = new Intent(context, NativeAlertActionReceiver.class)
                .setAction(NativeAlertActionReceiver.ACTION_STOP)
                .putExtra(EXTRA_STOP_TAG, tag)
                .putExtra(EXTRA_STOP_ID, notificationId);
            PendingIntent stopIntent = PendingIntent.getBroadcast(context, notificationId + 1, stop,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            builder.addAction(0, "Couper", stopIntent).setTimeoutAfter(ttl);
        }
        Notification notification = builder.build();
        if (urgent) notification.flags |= Notification.FLAG_INSISTENT;
        NotificationManagerCompat.from(context).notify(tag, notificationId, notification);
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong(seenKey, now).apply();
    }

    public static void cancel(Context context, String referenceType, String referenceId, String explicitTag) {
        String tag = explicitTag;
        if (TextUtils.isEmpty(tag) && !TextUtils.isEmpty(referenceType) && !TextUtils.isEmpty(referenceId)) {
            tag = TAG_PREFIX + referenceType + ":" + referenceId;
        }
        if (!TextUtils.isEmpty(tag)) NotificationManagerCompat.from(context).cancel(tag, notificationId(tag));
    }

    private static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        Uri courierSound = Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.alliance_colis_coursier);
        Uri shopSound = Uri.parse("android.resource://" + context.getPackageName() + "/" + R.raw.alliance_colis_boutique);
        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build();
        if (manager.getNotificationChannel(CHANNEL_COURIER) == null) {
            NotificationChannel channel = new NotificationChannel(CHANNEL_COURIER, "Propositions de courses", NotificationManager.IMPORTANCE_HIGH);
            channel.setDescription("Nouvelles propositions de course; arrêt à la réponse, à l’échéance ou après 40 secondes.");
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

    private static int notificationId(String tag) { return tag.hashCode() & 0x7fffffff; }
    private static long parseLong(String value, long fallback) {
        try { return Long.parseLong(value); } catch (Exception ignored) { return fallback; }
    }
    private static String value(String value, String fallback) {
        return value == null || value.trim().isEmpty() ? fallback : value;
    }
}
