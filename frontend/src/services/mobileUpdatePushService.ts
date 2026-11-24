import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "../lib/supabase";
import { openMobileUpdate } from "./mobileUpdateService";

const APP_ID = import.meta.env.VITE_MOBILE_APP_ID;
const STORAGE_PREFIX = "alliance-colis.mobile-update-push";
const REFRESH_EVENT = "alliance-colis:mobile-update-push-refresh";
export const NATIVE_NOTIFICATION_REFRESH_EVENT = "alliance-colis:native-notification-refresh";
const ACTION_EVENT = "alliance-colis:mobile-update-push-action";
let listenerSetup: Promise<void> | null = null;
let tokenHandler: ((token: string) => Promise<void>) | null = null;
let tokenRegistration: Promise<void> | null = null;
const listenerHandles: PluginListenerHandle[] = [];

function isSupportedAppId(appId: string | undefined): appId is "com.alliancecolis.client" | "com.alliancecolis.pro" {
  return appId === "com.alliancecolis.client" || appId === "com.alliancecolis.pro";
}
function storageKey(userId: string) {
  return `${STORAGE_PREFIX}:${APP_ID}:${userId}`;
}
export function isMobileUpdatePushAvailable(): boolean {
  return Capacitor.isNativePlatform() && isSupportedAppId(APP_ID);
}
export function isMobileUpdatePushEnabled(userId: string): boolean {
  if (!isMobileUpdatePushAvailable() || !userId) return false;
  try { return Boolean(localStorage.getItem(storageKey(userId))); } catch { return false; }
}
function appIdForUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "alliance-colis-mobile-downloads.pages.dev" || parsed.port || parsed.username || parsed.password) return null;
    const expected = APP_ID === "com.alliancecolis.client" ? "Alliance-Colis-release.apk" : APP_ID === "com.alliancecolis.pro" ? "Alliance-Colis-Partners-release.apk" : null;
    if (!expected || parsed.pathname !== `/${expected}` || parsed.search || parsed.hash) return null;
    return APP_ID;
  } catch { return null; }
}
async function handleNotificationAction(data: Record<string, unknown> | undefined): Promise<void> {
  if (data?.type !== "mobile_update" || data.appId !== APP_ID || typeof data.downloadUrl !== "string") return;
  if (!appIdForUrl(data.downloadUrl)) return;
  const versionName = typeof data.versionName === "string" ? data.versionName : "1.0.0";
  const versionCode = Number(data.versionCode);
  const sha256 = typeof data.sha256 === "string" ? data.sha256 : "";
  if (!Number.isSafeInteger(versionCode) || !/^[a-fA-F0-9]{64}$/.test(sha256)) return;
  window.dispatchEvent(new Event(ACTION_EVENT));
  await openMobileUpdate({
    id: APP_ID,
    name: "Alliance Colis",
    versionName,
    versionCode,
    channel: "production-release",
    mandatory: false,
    downloadUrl: data.downloadUrl,
    sha256,
  });
}
async function setupListeners(): Promise<void> {
  if (listenerSetup) return listenerSetup;
  listenerSetup = (async () => {
    listenerHandles.push(await PushNotifications.addListener("registration", ({ value }) => {
      if (tokenHandler && value) void tokenHandler(value);
    }));
    listenerHandles.push(await PushNotifications.addListener("registrationError", () => {
      // Keep the error private; the caller receives permission/RPC failures, never the FCM token.
    }));
    listenerHandles.push(await PushNotifications.addListener("pushNotificationReceived", (notification) => {
      if (notification.data?.type === "mobile_update") window.dispatchEvent(new Event(REFRESH_EVENT));
      if (notification.data?.type === "app_notification") window.dispatchEvent(new Event(NATIVE_NOTIFICATION_REFRESH_EVENT));
    }));
    listenerHandles.push(await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      void handleNotificationAction(notification.data as Record<string, unknown> | undefined);
    }));
  })().catch((error) => {
    listenerSetup = null;
    throw error;
  });
  return listenerSetup;
}
export async function initializeMobileUpdatePushListeners(): Promise<void> {
  if (!isMobileUpdatePushAvailable()) return;
  await setupListeners();
}
async function registerToken(userId: string, token: string): Promise<void> {
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || userData.user?.id !== userId) {
    throw new Error("Votre session a changé. Reconnectez-vous avant d’activer les alertes.");
  }
  const { error } = await supabase.rpc("register_mobile_update_device", { p_fcm_token: token, p_app_id: APP_ID });
  if (error) throw new Error("Impossible d’enregistrer cet appareil. Réessayez plus tard.");
  // The token stays private in local storage solely to restore registration and support opt-out.
  try { localStorage.setItem(storageKey(userId), token); } catch { /* local state can be unavailable in private contexts */ }
}
async function listenForToken(userId: string): Promise<void> {
  if (tokenRegistration) return tokenRegistration;
  tokenRegistration = new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = window.setTimeout(() => {
      if (!settled) { settled = true; tokenHandler = null; reject(new Error("Aucun jeton de notification reçu. Réessayez.")); }
    }, 20000);
    tokenHandler = async (token) => {
      if (settled) return;
      try {
        await registerToken(userId, token);
        settled = true;
        window.clearTimeout(timeout);
        tokenHandler = null;
        resolve();
      } catch (error) {
        settled = true;
        window.clearTimeout(timeout);
        tokenHandler = null;
        reject(error);
      }
    };
    void PushNotifications.register().catch(() => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      tokenHandler = null;
      reject(new Error("Impossible d’activer les alertes sur cet appareil."));
    });
  }).finally(() => { tokenRegistration = null; });
  return tokenRegistration;
}
export async function refreshMobileUpdatePushSubscription(userId: string): Promise<void> {
  if (!isMobileUpdatePushEnabled(userId)) return;
  try {
    await setupListeners();
    const permission = await PushNotifications.checkPermissions();
    if (permission.receive !== "granted") return;
    await listenForToken(userId);
  } catch {
    throw new Error("Impossible d’actualiser les alertes de mise à jour.");
  }
}
export async function enableMobileUpdatePush(userId: string): Promise<void> {
  if (!isMobileUpdatePushAvailable()) throw new Error("Les alertes de mise à jour ne sont disponibles que dans l’application Android.");
  if (!userId) throw new Error("Connectez-vous pour activer les alertes de mise à jour.");
  try {
    await setupListeners();
  } catch {
    throw new Error("Les alertes de mise à jour sont indisponibles pour le moment.");
  }
  let granted: boolean;
  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive !== "granted") permission = await PushNotifications.requestPermissions();
    granted = permission.receive === "granted";
  } catch {
    throw new Error("Impossible de vérifier l’autorisation de notification.");
  }
  if (!granted) throw new Error("Autorisez les notifications dans les réglages Android pour recevoir les alertes.");
  await listenForToken(userId);
}
export async function disableMobileUpdatePush(userId: string): Promise<void> {
  if (!isMobileUpdatePushAvailable() || !userId) return;
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user.id !== userId) throw new Error("Votre session a changé. Reconnectez-vous pour désactiver les alertes.");
  let token: string | null = null;
  try { token = localStorage.getItem(storageKey(userId)); } catch { /* no local token */ }
  if (token) {
    const { error } = await supabase.rpc("unregister_mobile_update_device", { p_fcm_token: token });
    if (error) throw new Error("Impossible de désactiver les alertes. Réessayez plus tard.");
  }
  try { localStorage.removeItem(storageKey(userId)); } catch { /* best effort */ }
}
export function onMobileUpdatePushRefresh(callback: () => void): () => void {
  window.addEventListener(REFRESH_EVENT, callback);
  return () => window.removeEventListener(REFRESH_EVENT, callback);
}

export function onMobileUpdatePushAction(callback: () => void): () => void {
  window.addEventListener(ACTION_EVENT, callback);
  return () => window.removeEventListener(ACTION_EVENT, callback);
}
