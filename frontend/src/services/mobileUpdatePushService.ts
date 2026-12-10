import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "../lib/supabase";
import { openMobileUpdate } from "./mobileUpdateService";
import { navigateWithParams } from "../lib/navigation";
import { markNotificationRead } from "./notificationService";

type NativeAlertsPlugin = {
  consumeLaunchAction(): Promise<Record<string, string | undefined>>;
  startAlert(options: {
    alertKind: "courier_offer" | "shop_order";
    referenceType: string;
    referenceId: string;
    notificationId?: string;
    title: string;
    body: string;
    alertUntilMs: string;
  }): Promise<void>;
  stopAlert(options: { referenceType: string; referenceId: string }): Promise<void>;
};
const NativeAlerts = registerPlugin<NativeAlertsPlugin>("NativeAlerts");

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
  if (!data || data.appId !== APP_ID) return;
  if (data.type === "mobile_update" && typeof data.downloadUrl === "string") {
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
    return;
  }

  if (data.type !== "app_notification") return;
  const referenceType = typeof data.referenceType === "string" ? data.referenceType : "";
  const referenceId = typeof data.referenceId === "string" ? data.referenceId : "";
  const notificationType = typeof data.notificationType === "string" ? data.notificationType : "";
  const notificationId = typeof data.notificationId === "string" ? data.notificationId : "";
  if (notificationId) {
    const { data: authData } = await supabase.auth.getUser();
    if (authData.user?.id) {
      const surface: "professional" | "customer" = APP_ID === "com.alliancecolis.pro" ? "professional" : "customer";
      try { await markNotificationRead(notificationId, authData.user.id, surface); } catch { /* Navigation remains available when acknowledgement is offline. */ }
    }
  }
  if (APP_ID === "com.alliancecolis.pro") {
    if ((referenceType === "dispatch_offer" || referenceType === "delivery_transfer") && referenceId) {
      navigateWithParams({ workspace: "professional", section: "active", dispatch_offer_id: referenceType === "dispatch_offer" ? referenceId : undefined, delivery_transfer_id: referenceType === "delivery_transfer" ? referenceId : undefined, tab: undefined });
      return;
    }
    if (notificationType === "order" && referenceType === "order" && referenceId) {
      navigateWithParams({ workspace: "professional", section: "orders", order_id: referenceId, tab: undefined, dispatch_offer_id: undefined });
      return;
    }
    if (notificationType === "kyc" || referenceType === "kyc" || referenceType === "kyc_case") {
      const target = data.kycTarget === "seller" || data.kycTarget === "courier" ? data.kycTarget : undefined;
      navigateWithParams({ workspace: "professional", section: "kyc", kyc_target: target, tab: undefined });
      return;
    }
    const section = notificationType === "wallet" || referenceType === "scheduled_wallet_payout"
      ? "wallet"
        : referenceType === "delivery" || referenceType === "delivery_transfer" || notificationType === "delivery"
        ? "active"
        : referenceType === "order" || notificationType === "order"
          ? "orders"
          : undefined;
    navigateWithParams({ workspace: "professional", section });
    return;
  }

  const shouldOpenTracking = notificationType === "payment"
    || notificationType === "delivery"
    || referenceType === "order"
    || referenceType === "delivery"
    || referenceType === "delivery_request";
  if (shouldOpenTracking) {
    navigateWithParams({
      workspace: "customer",
      tab: "tracking",
      order_id: referenceType === "order" ? referenceId : undefined,
      section: undefined,
    });
  }
}

async function setupListeners(): Promise<void> {
  if (listenerSetup) return listenerSetup;
  listenerSetup = (async () => {
    const consumeNativeAction = async () => {
      try {
        const action = await NativeAlerts.consumeLaunchAction();
        if (action.type) await handleNotificationAction({ ...action, appId: APP_ID, notificationType: "order" });
      } catch { /* The native bridge may be unavailable during a web preview. */ }
    };
    listenerHandles.push(await PushNotifications.addListener("registration", ({ value }) => {
      if (tokenHandler && value) void tokenHandler(value);
    }));
    listenerHandles.push(await PushNotifications.addListener("registrationError", () => {
      // Keep the error private; the caller receives permission/RPC failures, never the FCM token.
    }));
    listenerHandles.push(await PushNotifications.addListener("pushNotificationReceived", (notification) => {
      if (notification.data?.type === "mobile_update") window.dispatchEvent(new Event(REFRESH_EVENT));
      if (notification.data?.type === "app_notification") {
        window.dispatchEvent(new Event(NATIVE_NOTIFICATION_REFRESH_EVENT));
        const data = notification.data as Record<string, unknown>;
        const referenceType = typeof data.referenceType === "string" ? data.referenceType : "";
        const referenceId = typeof data.referenceId === "string" ? data.referenceId : "";
        const explicitKind = data.alertKind === "courier_offer" || data.alertKind === "shop_order"
          ? data.alertKind
          : undefined;
        const alertKind = explicitKind ?? (APP_ID === "com.alliancecolis.pro" && (referenceType === "dispatch_offer" || referenceType === "delivery_transfer")
          ? "courier_offer"
          : APP_ID === "com.alliancecolis.pro" && notification.data?.notificationType === "order" && referenceType === "order"
            ? "shop_order"
            : undefined);
        if (data.appId === APP_ID && alertKind && referenceId) {
          void startNativeAlert({
            alertKind,
            referenceType,
            referenceId,
            notificationId: typeof data.notificationId === "string" ? data.notificationId : undefined,
            title: typeof data.title === "string" ? data.title : alertKind === "courier_offer" ? "Nouvelle mission" : "Nouvelle commande",
            body: typeof data.body === "string" ? data.body : "Une nouvelle alerte vous attend dans Alliance Colis.",
            alertUntilMs: typeof data.alertUntilMs === "string" && data.alertUntilMs
              ? data.alertUntilMs
              : String(Date.now() + 40000),
          }).catch(() => undefined);
        }
      }
    }));
    listenerHandles.push(await PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      void handleNotificationAction(notification.data as Record<string, unknown> | undefined);
    }));
    window.addEventListener("focus", () => { void consumeNativeAction(); });
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void consumeNativeAction(); });
    void consumeNativeAction();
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
    throw new Error("Votre session a changé. Reconnectez-vous avant d’activer les notifications.");
  }
  const { error } = await supabase.rpc("register_mobile_update_device", { p_fcm_token: token, p_app_id: APP_ID });
  if (error) throw new Error("Impossible d’enregistrer cet appareil. Réessayez plus tard.");
  const { error: capabilityError } = await supabase.rpc("register_mobile_native_alerts", {
    p_fcm_token: token,
    p_app_id: APP_ID,
    p_protocol_version: 2,
  });
  if (capabilityError) throw new Error("Impossible d’activer le format natif des alertes sur cet appareil.");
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
    throw new Error("Impossible d’actualiser les notifications natives.");
  }
}
export async function enableMobileUpdatePush(userId: string): Promise<void> {
  if (!isMobileUpdatePushAvailable()) throw new Error("Les notifications natives sont disponibles dans les applications Android.");
  if (!userId) throw new Error("Connectez-vous pour activer les notifications natives.");
  try {
    await setupListeners();
  } catch {
    throw new Error("Les notifications natives sont indisponibles pour le moment.");
  }
  let granted: boolean;
  try {
    let permission = await PushNotifications.checkPermissions();
    if (permission.receive !== "granted") permission = await PushNotifications.requestPermissions();
    granted = permission.receive === "granted";
  } catch {
    throw new Error("Impossible de vérifier l’autorisation de notification.");
  }
  if (!granted) throw new Error("Autorisez les notifications dans les réglages Android pour recevoir ces alertes.");
  await listenForToken(userId);
}
export async function disableMobileUpdatePush(userId: string): Promise<void> {
  if (!isMobileUpdatePushAvailable() || !userId) return;
  const { data: sessionData } = await supabase.auth.getSession();
  if (sessionData.session?.user.id !== userId) throw new Error("Votre session a changé. Reconnectez-vous pour désactiver les notifications.");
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

export async function stopNativeAlert(referenceType: string, referenceId: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || !referenceType || !referenceId) return;
  await NativeAlerts.stopAlert({ referenceType, referenceId });
}

export async function startNativeAlert(options: {
  alertKind: "courier_offer" | "shop_order";
  referenceType: string;
  referenceId: string;
  notificationId?: string;
  title: string;
  body: string;
  alertUntilMs: string;
}): Promise<void> {
  if (!Capacitor.isNativePlatform() || !options.referenceType || !options.referenceId) return;
  await NativeAlerts.startAlert(options);
}
