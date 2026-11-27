package com.alliancecolis.pro;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.InputStream;
import java.net.URL;
import java.security.MessageDigest;

@CapacitorPlugin(name = "NativeUpdater")
public class NativeUpdatePlugin extends Plugin {
    private static final String DOWNLOAD_HOST = "alliance-colis-mobile-downloads.pages.dev";
    private static final String PREFS_NAME = "alliance_colis_mobile_update";
    private static final String KEY_DOWNLOAD_ID = "download_id";
    private static final String KEY_URL = "url";
    private static final String KEY_FILE_NAME = "file_name";
    private static final String KEY_SHA256 = "sha256";
    private static final String APK_MIME_TYPE = "application/vnd.android.package-archive";

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PluginCall pendingCall;
    private long activeDownloadId = -1;
    private long verifiedDownloadId = -1;
    private String activeSha256;
    private String activeFileName;
    private boolean checksumInProgress;
    private long lastProgressBytes;
    private long lastProgressAt;
    private boolean staleRetryUsed;

    private final Runnable pollDownload = new Runnable() {
        @Override
        public void run() {
            if (pendingCall == null || activeDownloadId < 0) return;

            DownloadManager manager = getDownloadManager();
            DownloadSnapshot snapshot = manager == null ? null : getSnapshot(manager, activeDownloadId);
            if (snapshot == null) {
                failDownload("Le téléchargement de la mise à jour a échoué. Réessayez.", true);
                return;
            }

            reportProgress(snapshot);
            if (snapshot.downloadedBytes > lastProgressBytes) {
                lastProgressBytes = snapshot.downloadedBytes;
                lastProgressAt = android.os.SystemClock.elapsedRealtime();
            } else if ((snapshot.status == DownloadManager.STATUS_PENDING || snapshot.status == DownloadManager.STATUS_RUNNING)
                && android.os.SystemClock.elapsedRealtime() - lastProgressAt >= 120_000) {
                if (!staleRetryUsed) {
                    retryStalledDownload(manager);
                    return;
                }
                failDownload("Aucune donnée reçue après deux tentatives. Vérifiez votre connexion Internet, puis réessayez.", true);
                return;
            }
            if (snapshot.status == DownloadManager.STATUS_SUCCESSFUL) {
                if (verifiedDownloadId == activeDownloadId) {
                    installWhenForeground(manager);
                } else if (!checksumInProgress) {
                    verifyCompletedDownload(manager, activeDownloadId, activeFileName, activeSha256);
                }
                return;
            }
            if (snapshot.status == DownloadManager.STATUS_FAILED) {
                failDownload("Le téléchargement de la mise à jour a échoué. Réessayez.", true);
                return;
            }
            handler.postDelayed(this, 1000);
        }
    };

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url");
        String fileName = call.getString("fileName");
        String expectedSha256 = call.getString("sha256");
        if (!isAllowed(rawUrl, fileName)
            || expectedSha256 == null
            || !expectedSha256.matches("[A-Fa-f0-9]{64}")) {
            call.reject("Téléchargement de mise à jour non autorisé.");
            return;
        }

        handler.post(() -> beginOrResumeDownload(call, rawUrl, fileName, expectedSha256.toLowerCase()));
    }

    private void beginOrResumeDownload(PluginCall call, String rawUrl, String fileName, String expectedSha256) {
        if (pendingCall != null) {
            call.reject("Un téléchargement de mise à jour est déjà en cours.");
            return;
        }

        DownloadManager manager = getDownloadManager();
        if (manager == null) {
            call.reject("Le service de téléchargement Android est indisponible.");
            return;
        }

        SharedPreferences preferences = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        long savedId = preferences.getLong(KEY_DOWNLOAD_ID, -1);
        boolean sameDownload = savedId > 0
            && rawUrl.equals(preferences.getString(KEY_URL, null))
            && fileName.equals(preferences.getString(KEY_FILE_NAME, null))
            && expectedSha256.equals(preferences.getString(KEY_SHA256, null));
        DownloadSnapshot savedSnapshot = sameDownload ? getSnapshot(manager, savedId) : null;

        if (savedSnapshot != null && savedSnapshot.status != DownloadManager.STATUS_FAILED) {
            attachToDownload(call, savedId, fileName, expectedSha256);
            return;
        }

        if (savedId > 0) manager.remove(savedId);
        preferences.edit().clear().apply();

        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(rawUrl));
            request.setTitle("Mise à jour Alliance Colis Partners");
            request.setDescription("Téléchargement de " + fileName);
            request.setMimeType(APK_MIME_TYPE);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, fileName);

            long downloadId = manager.enqueue(request);
            if (downloadId <= 0) throw new IllegalStateException("invalid_download_id");

            preferences.edit()
                .putLong(KEY_DOWNLOAD_ID, downloadId)
                .putString(KEY_URL, rawUrl)
                .putString(KEY_FILE_NAME, fileName)
                .putString(KEY_SHA256, expectedSha256)
                .apply();
            attachToDownload(call, downloadId, fileName, expectedSha256);
        } catch (Exception error) {
            call.reject("Impossible de démarrer le téléchargement Android.");
        }
    }

    private void retryStalledDownload(DownloadManager manager) {
        staleRetryUsed = true;
        long oldId = activeDownloadId;
        String fileName = activeFileName;
        String expectedSha256 = activeSha256;
        String rawUrl = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_URL, null);
        manager.remove(oldId);
        clearSavedDownload(oldId);
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(rawUrl));
            request.setTitle("Mise à jour Alliance Colis");
            request.setDescription("Reprise du téléchargement de " + fileName);
            request.setMimeType(APK_MIME_TYPE);
            request.setAllowedOverMetered(true);
            request.setAllowedOverRoaming(false);
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, fileName);
            long newId = manager.enqueue(request);
            if (newId <= 0) throw new IllegalStateException("invalid_download_id");
            getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
                .putLong(KEY_DOWNLOAD_ID, newId)
                .putString(KEY_URL, rawUrl)
                .putString(KEY_FILE_NAME, fileName)
                .putString(KEY_SHA256, expectedSha256)
                .apply();
            activeDownloadId = newId;
            verifiedDownloadId = -1;
            lastProgressBytes = 0;
            lastProgressAt = android.os.SystemClock.elapsedRealtime();
            checksumInProgress = false;
            handler.postDelayed(pollDownload, 1000);
        } catch (Exception error) {
            failDownload("Android n’a pas pu relancer le téléchargement. Vérifiez votre connexion et réessayez.", true);
        }
    }
    private void attachToDownload(PluginCall call, long downloadId, String fileName, String expectedSha256) {
        pendingCall = call;
        activeDownloadId = downloadId;
        activeFileName = fileName;
        activeSha256 = expectedSha256;
        verifiedDownloadId = -1;
        checksumInProgress = false;
        lastProgressBytes = 0;
        lastProgressAt = android.os.SystemClock.elapsedRealtime();
        staleRetryUsed = false;
        handler.removeCallbacks(pollDownload);
        pollDownload.run();
    }

    private boolean isAllowed(String rawUrl, String fileName) {
        if (rawUrl == null || fileName == null) return false;
        String packageName = getContext().getPackageName();
        String expectedFileName = "com.alliancecolis.pro".equals(packageName)
            ? "Alliance-Colis-Partners-release.apk"
            : "com.alliancecolis.client".equals(packageName) ? "Alliance-Colis-release.apk" : null;
        if (!fileName.equals(expectedFileName)) return false;

        try {
            URL url = new URL(rawUrl);
            return "https".equals(url.getProtocol())
                && DOWNLOAD_HOST.equals(url.getHost())
                && ("/" + fileName).equals(url.getPath())
                && url.getPort() == -1
                && url.getUserInfo() == null
                && url.getQuery() == null
                && url.getRef() == null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private DownloadManager getDownloadManager() {
        Object service = getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        return service instanceof DownloadManager ? (DownloadManager) service : null;
    }

    private DownloadSnapshot getSnapshot(DownloadManager manager, long downloadId) {
        try (Cursor cursor = manager.query(new DownloadManager.Query().setFilterById(downloadId))) {
            if (cursor == null || !cursor.moveToFirst()) return null;
            int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
            long downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
            long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
            return new DownloadSnapshot(status, reason, downloaded, total);
        } catch (Exception ignored) {
            return null;
        }
    }

    private void reportProgress(DownloadSnapshot snapshot) {
        double progress = snapshot.totalBytes > 0
            ? Math.max(0, Math.min(1, (double) snapshot.downloadedBytes / snapshot.totalBytes))
            : 0;
        if (snapshot.status == DownloadManager.STATUS_SUCCESSFUL) progress = 1;
        JSObject event = new JSObject();
        event.put("downloadedBytes", snapshot.downloadedBytes);
        event.put("totalBytes", snapshot.totalBytes);
        event.put("progress", progress);
        notifyListeners("downloadProgress", event);
    }

    private void verifyCompletedDownload(DownloadManager manager, long downloadId, String fileName, String expectedSha256) {
        Uri uri = manager.getUriForDownloadedFile(downloadId);
        if (uri == null) {
            failDownload("Le fichier téléchargé est introuvable.", true);
            return;
        }
        checksumInProgress = true;
        new Thread(() -> {
            boolean valid = false;
            try (InputStream input = getContext().getContentResolver().openInputStream(uri)) {
                if (input == null) throw new IllegalStateException("download_stream_unavailable");
                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                byte[] buffer = new byte[16 * 1024];
                int count;
                while ((count = input.read(buffer)) != -1) digest.update(buffer, 0, count);
                valid = toHex(digest.digest()).equals(expectedSha256);
            } catch (Exception ignored) {
                valid = false;
            }

            boolean checksumValid = valid;
            handler.post(() -> {
                checksumInProgress = false;
                if (pendingCall == null || activeDownloadId != downloadId) return;
                if (!checksumValid) {
                    failDownload("La vérification de sécurité du fichier APK a échoué.", true);
                    return;
                }
                verifiedDownloadId = downloadId;
                activeFileName = fileName;
                installWhenForeground(manager);
            });
        }, "alliance-update-checksum").start();
    }

    private void installWhenForeground(DownloadManager manager) {
        if (pendingCall == null) return;
        Activity activity = getActivity();
        if (activity == null || !activity.hasWindowFocus()) {
            handler.removeCallbacks(pollDownload);
            handler.postDelayed(pollDownload, 1000);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settingsIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                settingsIntent.setData(Uri.parse("package:" + getContext().getPackageName()));
                startActivityForResult(pendingCall, settingsIntent, "onInstallPermissionResult");
            } catch (Exception error) {
                PluginCall call = pendingCall;
                pendingCall = null;
                call.reject("Téléchargement terminé. Autorisez Alliance Colis Partners à installer des applications dans les réglages Android, puis relancez la mise à jour.");
            }
            return;
        }

        Uri apkUri = manager.getUriForDownloadedFile(activeDownloadId);
        if (apkUri == null) {
            failDownload("Le fichier téléchargé est introuvable.", false);
            return;
        }

        try {
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(apkUri, APK_MIME_TYPE);
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(intent);
            PluginCall call = pendingCall;
            pendingCall = null;
            handler.removeCallbacks(pollDownload);
            call.resolve(new JSObject());
        } catch (Exception error) {
            PluginCall call = pendingCall;
            pendingCall = null;
            call.reject("Impossible de lancer l’installation de la mise à jour.");
        }
    }

    @ActivityCallback
    private void onInstallPermissionResult(PluginCall call, ActivityResult result) {
        if (pendingCall == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !getContext().getPackageManager().canRequestPackageInstalls()) {
            PluginCall activeCall = pendingCall;
            pendingCall = null;
            activeCall.reject("Téléchargement terminé. Autorisez Alliance Colis Partners à installer des applications dans les réglages Android, puis relancez la mise à jour.");
            return;
        }
        DownloadManager manager = getDownloadManager();
        if (manager == null) {
            failDownload("Le service de téléchargement Android est indisponible.", false);
            return;
        }
        installWhenForeground(manager);
    }

    private void failDownload(String message, boolean removeDownload) {
        handler.removeCallbacks(pollDownload);
        DownloadManager manager = getDownloadManager();
        if (removeDownload && manager != null && activeDownloadId > 0) manager.remove(activeDownloadId);
        clearSavedDownload(activeDownloadId);
        PluginCall call = pendingCall;
        pendingCall = null;
        activeDownloadId = -1;
        verifiedDownloadId = -1;
        checksumInProgress = false;
        if (call != null) call.reject(message);
    }

    private void clearSavedDownload(long downloadId) {
        SharedPreferences preferences = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        if (preferences.getLong(KEY_DOWNLOAD_ID, -1) == downloadId) preferences.edit().clear().apply();
    }

    private String toHex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format("%02x", value));
        return result.toString();
    }

    private static final class DownloadSnapshot {
        private final int status;
        @SuppressWarnings("unused")
        private final int reason;
        private final long downloadedBytes;
        private final long totalBytes;

        private DownloadSnapshot(int status, int reason, long downloadedBytes, long totalBytes) {
            this.status = status;
            this.reason = reason;
            this.downloadedBytes = downloadedBytes;
            this.totalBytes = totalBytes;
        }
    }
}
