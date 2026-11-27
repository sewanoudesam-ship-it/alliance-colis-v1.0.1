import { App } from "@capacitor/app";
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

const UPDATE_MANIFEST_URL = "https://alliancecolis.com/mobile/latest.json";

export type MobileChannel = {
  id: string;
  name: string;
  versionName: string;
  versionCode: number;
  channel: string;
  mandatory: boolean;
  downloadUrl: string;
  sha256: string;
  releaseNotes?: string;
};

type NativeUpdaterPlugin = {
  downloadAndInstall(options: { url: string; fileName: string; sha256: string }): Promise<void>;
  addListener(
    eventName: "downloadProgress",
    listenerFunc: (event: { downloadedBytes: number; totalBytes: number; progress: number; stalled?: boolean }) => void,
  ): Promise<PluginListenerHandle>;
};

const NativeUpdater = registerPlugin<NativeUpdaterPlugin>("NativeUpdater");

type MobileUpdateManifest = {
  schemaVersion: number;
  generatedAt: string;
  minimumSupportedVersion: {
    client: string;
    professional: string;
  };
  client: MobileChannel;
  professional: MobileChannel;
};

export type MobileUpdateAvailable = {
  currentVersionName: string;
  currentVersionCode: number;
  channel: MobileChannel;
};

function isValidChannel(value: unknown, expectedId: string): value is MobileChannel {
  if (!value || typeof value !== "object") return false;
  const channel = value as Partial<MobileChannel>;
  return channel.id === expectedId
    && typeof channel.versionName === "string"
    && typeof channel.versionCode === "number"
    && Number.isInteger(channel.versionCode)
    && channel.versionCode >= 1
    && typeof channel.downloadUrl === "string"
    && channel.downloadUrl.startsWith("https://")
    && typeof channel.sha256 === "string";
}

function getExpectedChannelId(appId: string): "client" | "professional" | null {
  if (appId === "com.alliancecolis.client") return "client";
  if (appId === "com.alliancecolis.pro") return "professional";
  return null;
}

async function fetchLatestManifest(): Promise<MobileUpdateManifest> {
  const response = await fetch(`${UPDATE_MANIFEST_URL}?ts=${Date.now()}`, { cache: "no-store" });
  if (!response.ok) throw new Error(`latest.json HTTP ${response.status}`);
  const manifest = await response.json() as Partial<MobileUpdateManifest>;
  if (manifest.schemaVersion !== 1 || !manifest.client || !manifest.professional) {
    throw new Error("latest.json est invalide");
  }
  if (!isValidChannel(manifest.client, "com.alliancecolis.client") || !isValidChannel(manifest.professional, "com.alliancecolis.pro")) {
    throw new Error("latest.json ne correspond pas aux packages Alliance Colis");
  }
  return manifest as MobileUpdateManifest;
}

export async function checkForMobileUpdate(): Promise<MobileUpdateAvailable | null> {
  if (!Capacitor.isNativePlatform()) return null;

  const appInfo = await App.getInfo();
  const channelId = getExpectedChannelId(appInfo.id);
  if (!channelId) return null;

  const manifest = await fetchLatestManifest();
  const channel = manifest[channelId];
  const currentVersionCode = Number.parseInt(appInfo.build, 10);
  if (!Number.isFinite(currentVersionCode) || channel.versionCode <= currentVersionCode) return null;

  return {
    currentVersionName: appInfo.version,
    currentVersionCode,
    channel,
  };
}

export async function openMobileUpdate(
  channel: MobileChannel,
  onProgress?: (progress: number, details: { downloadedBytes: number; totalBytes: number; stalled: boolean }) => void,
): Promise<void> {
  const expectedFile = channel.id === "com.alliancecolis.client" ? "Alliance-Colis-release.apk" : channel.id === "com.alliancecolis.pro" ? "Alliance-Colis-Partners-release.apk" : null;
  let url: URL;
  try { url = new URL(channel.downloadUrl); } catch { throw new Error("URL de mise à jour invalide."); }
  const cloudflareDownload = expectedFile !== null
    && url.origin === "https://alliance-colis-mobile-downloads.pages.dev"
    && url.pathname === `/${expectedFile}`;
  if (!expectedFile || url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash || !cloudflareDownload) {
    throw new Error("URL de mise à jour non autorisée.");
  }
  if (!Capacitor.isNativePlatform()) {
    throw new Error("Les mises à jour sont disponibles dans l’application Android.");
  }
  let progressListener: PluginListenerHandle | null = null;
  try {
    if (onProgress) {
      progressListener = await NativeUpdater.addListener("downloadProgress", ({ progress, downloadedBytes, totalBytes, stalled }) => {
        if (Number.isFinite(progress)) {
          onProgress(Math.max(0, Math.min(1, progress)), {
            downloadedBytes: Math.max(0, downloadedBytes || 0),
            totalBytes: Math.max(0, totalBytes || 0),
            stalled: stalled === true,
          });
        }
      });
    }
    await NativeUpdater.downloadAndInstall({
      url: url.toString(),
      fileName: expectedFile,
      sha256: channel.sha256,
    });
  } finally {
    await progressListener?.remove();
  }
}
