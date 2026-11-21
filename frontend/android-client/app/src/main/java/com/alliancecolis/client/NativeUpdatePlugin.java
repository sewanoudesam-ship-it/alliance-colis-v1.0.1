package com.alliancecolis.client;

import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

@CapacitorPlugin(name = "NativeUpdater")
public class NativeUpdatePlugin extends Plugin {
    private static final String DOWNLOAD_HOST = "alliance-colis-mobile-downloads.pages.dev";

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String rawUrl = call.getString("url");
        String fileName = call.getString("fileName");
        String expectedSha256 = call.getString("sha256");
        if (!isAllowed(rawUrl, fileName) || expectedSha256 == null || !expectedSha256.matches("[A-Fa-f0-9]{64}")) {
            call.reject("Téléchargement de mise à jour non autorisé.");
            return;
        }
        new Thread(() -> download(call, rawUrl, fileName, expectedSha256.toLowerCase())).start();
    }

    private boolean isAllowed(String rawUrl, String fileName) {
        if (rawUrl == null || fileName == null) return false;
        if (!(fileName.equals("Alliance-Colis-release.apk") || fileName.equals("Alliance-Colis-Partners-release.apk"))) return false;
        try {
            URL url = new URL(rawUrl);
            return "https".equals(url.getProtocol()) && DOWNLOAD_HOST.equals(url.getHost())
                && ("/" + fileName).equals(url.getPath()) && url.getQuery() == null && url.getRef() == null;
        } catch (Exception ignored) {
            return false;
        }
    }

    private void download(PluginCall call, String rawUrl, String fileName, String expectedSha256) {
        File apk = null;
        HttpURLConnection connection = null;
        try {
            File directory = new File(getContext().getCacheDir(), "apks");
            if (!directory.exists() && !directory.mkdirs()) throw new Exception("cache_unavailable");
            apk = new File(directory, fileName);
            connection = (HttpURLConnection) new URL(rawUrl).openConnection();
            connection.setConnectTimeout(20000);
            connection.setReadTimeout(60000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("GET");
            if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) throw new Exception("download_failed");

            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long totalBytes = connection.getContentLengthLong();
            long downloadedBytes = 0;
            int lastReportedPercent = -1;
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(apk)) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = input.read(buffer)) != -1) {
                    digest.update(buffer, 0, count);
                    output.write(buffer, 0, count);
                    downloadedBytes += count;
                    if (totalBytes > 0) {
                        int percent = (int) Math.min(100, (downloadedBytes * 100) / totalBytes);
                        if (percent != lastReportedPercent) {
                            lastReportedPercent = percent;
                            JSObject progress = new JSObject();
                            progress.put("downloadedBytes", downloadedBytes);
                            progress.put("totalBytes", totalBytes);
                            progress.put("progress", percent / 100.0);
                            notifyListeners("downloadProgress", progress);
                        }
                    }
                }
            }
            if (!toHex(digest.digest()).equals(expectedSha256)) throw new Exception("checksum_mismatch");

            File finalApk = apk;
            getActivity().runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getContext().getPackageManager().canRequestPackageInstalls()) {
                        call.reject("Autorisez l’installation des mises à jour pour continuer.");
                        return;
                    }
                    Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", finalApk);
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, "application/vnd.android.package-archive");
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    getActivity().startActivity(intent);
                    call.resolve(new JSObject());
                } catch (Exception error) {
                    call.reject("Impossible de lancer l’installation de la mise à jour.");
                }
            });
        } catch (Exception error) {
            if (apk != null) apk.delete();
            getActivity().runOnUiThread(() -> call.reject("Le téléchargement de la mise à jour a échoué. Réessayez."));
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private String toHex(byte[] bytes) {
        StringBuilder result = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) result.append(String.format("%02x", value));
        return result.toString();
    }
}
