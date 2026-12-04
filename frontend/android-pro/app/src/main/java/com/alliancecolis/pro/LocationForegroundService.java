package com.alliancecolis.pro;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class LocationForegroundService extends Service implements LocationListener {
    public static final String ACTION_START = "com.alliancecolis.pro.action.START_LOCATION";
    public static final String ACTION_UPDATE = "com.alliancecolis.pro.action.UPDATE_LOCATION";
    public static final String ACTION_STOP = "com.alliancecolis.pro.action.STOP_LOCATION";
    public static final String EXTRA_SUPABASE_URL = "supabase_url";
    public static final String EXTRA_ANON_KEY = "anon_key";
    public static final String EXTRA_ACCESS_TOKEN = "access_token";
    public static final String EXTRA_REFRESH_TOKEN = "refresh_token";
    public static final String EXTRA_AVAILABLE = "is_available";
    public static final String EXTRA_DELIVERY_ID = "delivery_id";

    private static final String CHANNEL_ID = "courier_location";
    private static final String PREFS = "courier_location_private";
    private static final int NOTIFICATION_ID = 4201;
    private static final String TAG = "CourierLocation";
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private LocationManager locationManager;
    private volatile boolean isAvailable;
    private volatile String deliveryId;
    private volatile long lastHeartbeatAt;
    private volatile boolean locationUpdatesStarted;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            removeLocationUpdates();
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply();
            CourierTokenStore.clear(this);
            stopForeground(STOP_FOREGROUND_REMOVE);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (intent != null) saveIntent(intent);
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        isAvailable = prefs.getBoolean(EXTRA_AVAILABLE, false);
        deliveryId = prefs.getString(EXTRA_DELIVERY_ID, null);
        createChannel();
        startForeground(NOTIFICATION_ID, buildNotification());
        // UPDATE peut démarrer un service qui avait été arrêté par Android.
        // Il doit donc aussi enregistrer les écouteurs GPS.
        beginLocationUpdates();
        return START_STICKY;
    }

    private void saveIntent(Intent intent) {
        SharedPreferences.Editor editor = getSharedPreferences(PREFS, MODE_PRIVATE).edit();
        for (String key : new String[]{EXTRA_SUPABASE_URL, EXTRA_ANON_KEY}) {
            String value = intent.getStringExtra(key);
            if (value != null && !value.isEmpty()) editor.putString(key, value);
        }
        for (String key : new String[]{EXTRA_ACCESS_TOKEN, EXTRA_REFRESH_TOKEN}) {
            String value = intent.getStringExtra(key);
            if (value != null && !value.isEmpty()) CourierTokenStore.put(this, key, value);
        }
        if (intent.hasExtra(EXTRA_AVAILABLE)) editor.putBoolean(EXTRA_AVAILABLE, intent.getBooleanExtra(EXTRA_AVAILABLE, false));
        if (intent.hasExtra(EXTRA_DELIVERY_ID)) editor.putString(EXTRA_DELIVERY_ID, intent.getStringExtra(EXTRA_DELIVERY_ID));
        editor.apply();
    }

    private void beginLocationUpdates() {
        if (locationUpdatesStarted) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "Location permission is not granted; foreground tracking cannot start.");
            stopSelf();
            return;
        }
        locationManager = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (locationManager == null) return;
        boolean requested = false;
        try {
            for (String provider : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
                if (locationManager.isProviderEnabled(provider)) {
                    locationManager.requestLocationUpdates(provider, 30000L, 0f, this);
                    Location last = locationManager.getLastKnownLocation(provider);
                    if (last != null && Math.abs(System.currentTimeMillis() - last.getTime()) <= 120000L) onLocationChanged(last);
                    requested = true;
                }
            }
        } catch (SecurityException | IllegalArgumentException error) {
            Log.w(TAG, "Could not register location provider", error);
        }
        locationUpdatesStarted = requested;
        if (!requested) Log.w(TAG, "No enabled location provider; waiting for GPS/network to become available.");
    }

    @Override
    public void onLocationChanged(Location location) {
        if (location == null || !Double.isFinite(location.getLatitude()) || !Double.isFinite(location.getLongitude())) return;
        long now = System.currentTimeMillis();
        if (now - lastHeartbeatAt < 15000L) return;
        lastHeartbeatAt = now;
        final double latitude = location.getLatitude();
        final double longitude = location.getLongitude();
        final float accuracy = location.hasAccuracy() ? location.getAccuracy() : -1f;
        final boolean available = isAvailable;
        final String activeDelivery = deliveryId;
        network.execute(() -> sendPresence(latitude, longitude, accuracy, available, activeDelivery, true));
    }

    private void sendPresence(double latitude, double longitude, float accuracy, boolean available, String activeDelivery, boolean mayRefresh) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String baseUrl = prefs.getString(EXTRA_SUPABASE_URL, null);
        String anonKey = prefs.getString(EXTRA_ANON_KEY, null);
        String accessToken = CourierTokenStore.get(this, EXTRA_ACCESS_TOKEN);
        if (baseUrl == null || anonKey == null || accessToken == null) {
            Log.w(TAG, "Supabase session configuration is unavailable; skipping GPS heartbeat.");
            return;
        }
        HttpURLConnection connection = null;
        try {
            URL url = new URL(baseUrl + "/rest/v1/rpc/courier_update_presence");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(12000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("apikey", anonKey);
            connection.setRequestProperty("Authorization", "Bearer " + accessToken);
            JSONObject body = new JSONObject();
            body.put("p_is_online", true);
            body.put("p_is_available", available);
            body.put("p_latitude", latitude);
            body.put("p_longitude", longitude);
            body.put("p_accuracy_m", accuracy >= 0 ? accuracy : JSONObject.NULL);
            body.put("p_delivery_id", activeDelivery == null || activeDelivery.isEmpty() ? JSONObject.NULL : activeDelivery);
            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(bytes.length);
            try (OutputStream out = connection.getOutputStream()) { out.write(bytes); }
            int status = connection.getResponseCode();
            if ((status == HttpURLConnection.HTTP_UNAUTHORIZED || status == HttpURLConnection.HTTP_FORBIDDEN) && mayRefresh) {
                connection.disconnect();
                refreshAccessTokenAndRetry(latitude, longitude, accuracy, available, activeDelivery);
                return;
            }
            if (status < 200 || status >= 300) {
                String detail = readResponse(connection.getErrorStream());
                Log.w(TAG, "Presence RPC failed (" + status + "): " + detail);
            }
        } catch (Exception error) {
            Log.w(TAG, "GPS heartbeat failed; a later location update will retry.", error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private void refreshAccessTokenAndRetry(double latitude, double longitude, float accuracy, boolean available, String activeDelivery) {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String baseUrl = prefs.getString(EXTRA_SUPABASE_URL, null);
        String anonKey = prefs.getString(EXTRA_ANON_KEY, null);
        String refreshToken = CourierTokenStore.get(this, EXTRA_REFRESH_TOKEN);
        if (baseUrl == null || anonKey == null || refreshToken == null) return;
        HttpURLConnection connection = null;
        try {
            URL url = new URL(baseUrl + "/auth/v1/token?grant_type=refresh_token");
            connection = (HttpURLConnection) url.openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(12000);
            connection.setReadTimeout(12000);
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("apikey", anonKey);
            byte[] body = new JSONObject().put("refresh_token", refreshToken).toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = connection.getOutputStream()) { out.write(body); }
            int status = connection.getResponseCode();
            if (status < 200 || status >= 300) {
                Log.w(TAG, "Supabase session refresh failed (" + status + "). The courier may need to sign in again.");
                return;
            }
            JSONObject response = new JSONObject(readResponse(connection.getInputStream()));
            String access = response.optString("access_token", "");
            String refresh = response.optString("refresh_token", "");
            if (access.isEmpty() || refresh.isEmpty()) return;
            CourierTokenStore.put(this, EXTRA_ACCESS_TOKEN, access);
            CourierTokenStore.put(this, EXTRA_REFRESH_TOKEN, refresh);
            sendPresence(latitude, longitude, accuracy, available, activeDelivery, false);
        } catch (Exception error) {
            Log.w(TAG, "Supabase token refresh failed.", error);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private String readResponse(InputStream input) {
        if (input == null) return "";
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(input, StandardCharsets.UTF_8))) {
            StringBuilder result = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) result.append(line);
            return result.toString();
        } catch (Exception ignored) { return ""; }
    }

    private void removeLocationUpdates() {
        locationUpdatesStarted = false;
        if (locationManager == null) return;
        try { locationManager.removeUpdates(this); } catch (SecurityException ignored) { }
    }

    private Notification buildNotification() {
        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Alliance Colis Partners")
            .setContentText("Partage de la position GPS en cours")
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL_ID, "Localisation du coursier", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Affiche lorsque la position GPS du coursier est partagée avec Alliance Colis.");
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager != null) manager.createNotificationChannel(channel);
    }

    @Override public void onProviderEnabled(String provider) { beginLocationUpdates(); }
    @Override public void onProviderDisabled(String provider) { }
    @Override public void onStatusChanged(String provider, int status, Bundle extras) { }

    @Override
    public void onDestroy() {
        removeLocationUpdates();
        network.shutdown();
        stopForeground(STOP_FOREGROUND_REMOVE);
        super.onDestroy();
    }

    @Nullable @Override public IBinder onBind(Intent intent) { return null; }
}
