package com.alliancecolis.pro;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;
import com.google.android.gms.common.api.ResolvableApiException;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final int REQUEST_PARTNERS_PERMISSIONS = 9201;
    private static final int REQUEST_BACKGROUND_LOCATION = 9202;
    private static final int REQUEST_LOCATION_SETTINGS = 9203;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeUpdatePlugin.class);
        registerPlugin(CourierLocationPlugin.class);
        super.onCreate(savedInstanceState);
        requestPartnersForegroundPermissions();
    }

    private void requestPartnersForegroundPermissions() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        java.util.ArrayList<String> permissions = new java.util.ArrayList<>();
        // Une permission COARSE seule ne suffit pas pour le suivi professionnel.
        // Android doit pouvoir afficher le choix « localisation précise » comme
        // dans le parcours système Google/Android attendu par Partners.
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.ACCESS_FINE_LOCATION);
            permissions.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.CAMERA);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            permissions.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (!permissions.isEmpty()) {
            ActivityCompat.requestPermissions(this, permissions.toArray(new String[0]), REQUEST_PARTNERS_PERMISSIONS);
        } else {
            requestBackgroundLocationIfSupported();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQUEST_PARTNERS_PERMISSIONS) {
            requestBackgroundLocationIfSupported();
        } else if (requestCode == REQUEST_BACKGROUND_LOCATION) {
            requestPreciseLocationSettings();
        }
    }

    private void requestPreciseLocationSettings() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;

        LocationRequest request = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 10000L)
            .setMinUpdateIntervalMillis(5000L)
            .build();
        LocationSettingsRequest settings = new LocationSettingsRequest.Builder()
            .addLocationRequest(request)
            .setAlwaysShow(true)
            .build();
        LocationServices.getSettingsClient(this).checkLocationSettings(settings)
            .addOnFailureListener(error -> {
                if (error instanceof ResolvableApiException) {
                    try {
                        ((ResolvableApiException) error).startResolutionForResult(this, REQUEST_LOCATION_SETTINGS);
                    } catch (Exception ignored) {
                        // L’utilisateur peut ouvrir les réglages depuis le message Partners.
                    }
                }
            });
    }
}
    private void requestBackgroundLocationIfSupported() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED
            && ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.ACCESS_BACKGROUND_LOCATION}, REQUEST_BACKGROUND_LOCATION);
            return;
        }
        requestPreciseLocationSettings();
    }
}
