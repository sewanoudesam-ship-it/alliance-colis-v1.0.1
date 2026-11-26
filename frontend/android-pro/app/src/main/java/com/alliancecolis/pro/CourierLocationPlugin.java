package com.alliancecolis.pro;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CourierLocation")
public final class CourierLocationPlugin extends Plugin {
    private static final String PREFS = "courier_location_private";

    @PluginMethod
    public void start(PluginCall call) {
        String supabaseUrl = call.getString("supabaseUrl");
        String anonKey = call.getString("anonKey");
        String accessToken = call.getString("accessToken");
        String refreshToken = call.getString("refreshToken");
        if (supabaseUrl == null || anonKey == null || accessToken == null || refreshToken == null || !isHttpsUrl(supabaseUrl)) {
            call.reject("La session ou la configuration Supabase du suivi GPS est invalide.");
            return;
        }
        if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            call.reject("Autorisez la localisation précise dans les paramètres Android pour partager votre position.");
            return;
        }
        Intent intent = new Intent(getContext(), LocationForegroundService.class);
        intent.setAction(LocationForegroundService.ACTION_START);
        intent.putExtra(LocationForegroundService.EXTRA_SUPABASE_URL, supabaseUrl);
        intent.putExtra(LocationForegroundService.EXTRA_ANON_KEY, anonKey);
        intent.putExtra(LocationForegroundService.EXTRA_ACCESS_TOKEN, accessToken);
        intent.putExtra(LocationForegroundService.EXTRA_REFRESH_TOKEN, refreshToken);
        intent.putExtra(LocationForegroundService.EXTRA_AVAILABLE, Boolean.TRUE.equals(call.getBoolean("isAvailable", false)));
        intent.putExtra(LocationForegroundService.EXTRA_DELIVERY_ID, call.getString("deliveryId"));
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getContext().startForegroundService(intent);
            else getContext().startService(intent);
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Android a refusé le démarrage du service GPS en arrière-plan. Ouvrez Partners et réessayez.", error);
        }
    }

    @PluginMethod
    public void update(PluginCall call) {
        Intent intent = new Intent(getContext(), LocationForegroundService.class);
        intent.setAction(LocationForegroundService.ACTION_UPDATE);
        Boolean available = call.getBoolean("isAvailable");
        if (available != null) intent.putExtra(LocationForegroundService.EXTRA_AVAILABLE, available);
        String deliveryId = call.getString("deliveryId");
        if (call.getData().has("deliveryId")) intent.putExtra(LocationForegroundService.EXTRA_DELIVERY_ID, deliveryId == null ? "" : deliveryId);
        String accessToken = call.getString("accessToken");
        String refreshToken = call.getString("refreshToken");
        if (accessToken != null) intent.putExtra(LocationForegroundService.EXTRA_ACCESS_TOKEN, accessToken);
        if (refreshToken != null) intent.putExtra(LocationForegroundService.EXTRA_REFRESH_TOKEN, refreshToken);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) getContext().startForegroundService(intent);
            else getContext().startService(intent);
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Impossible d’actualiser l’état du suivi GPS.", error);
        }
    }

    @PluginMethod
    public void getSessionTokens(PluginCall call) {
        JSObject result = new JSObject();
        result.put("accessToken", CourierTokenStore.get(getContext(), LocationForegroundService.EXTRA_ACCESS_TOKEN));
        result.put("refreshToken", CourierTokenStore.get(getContext(), LocationForegroundService.EXTRA_REFRESH_TOKEN));
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
            CourierTokenStore.clear(getContext());
            getContext().stopService(new Intent(getContext(), LocationForegroundService.class));
            call.resolve(new JSObject());
        } catch (Exception error) {
            call.reject("Impossible d’arrêter le service de localisation.", error);
        }
    }

    private boolean isHttpsUrl(String value) {
        try {
            Uri uri = Uri.parse(value);
            return "https".equalsIgnoreCase(uri.getScheme()) && uri.getHost() != null && uri.getUserInfo() == null;
        } catch (Exception ignored) { return false; }
    }
}
