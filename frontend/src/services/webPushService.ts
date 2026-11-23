import { supabase } from "../lib/supabase";

type PushSubscriptionJson = PushSubscriptionJSON & {
  keys?: { p256dh?: string; auth?: string };
};

export const CANONICAL_APP_ORIGIN = "https://alliancecolis.com";

const OFFICIAL_PUSH_HOSTS = new Set([
  "alliancecolis.com",
  "www.alliancecolis.com",
  "app.alliancecolis.com",
]);

export function isOfficialPushOrigin(): boolean {
  return typeof window !== "undefined"
    && window.location.protocol === "https:"
    && OFFICIAL_PUSH_HOSTS.has(window.location.hostname);
}

function decodeBase64Url(value: string): ArrayBuffer {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const normalized = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(normalized);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes.buffer;
}

export function isWebPushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

export async function enableWebPush(userId: string, targetSurface: "customer" | "professional"): Promise<void> {
  if (!isWebPushSupported()) throw new Error("Les notifications natives ne sont pas disponibles sur ce navigateur.");
  if (!isOfficialPushOrigin()) {
    throw new Error(`Ouvrez ${CANONICAL_APP_ORIGIN} pour réactiver les notifications sur le domaine officiel.`);
  }

  const publicKey = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY as string | undefined;
  if (!publicKey) throw new Error("La clé publique Web Push n'est pas configurée sur ce déploiement.");

  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("L'autorisation des notifications a été refusée sur ce téléphone.");

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeBase64Url(publicKey),
    });
  }

  const serialized = subscription.toJSON() as PushSubscriptionJson;
  const p256dh = serialized.keys?.p256dh;
  const auth = serialized.keys?.auth;
  if (!subscription.endpoint || !p256dh || !auth) throw new Error("L'abonnement Web Push est incomplet.");

  const expirationTime = (subscription as PushSubscription & { expirationTime?: number | null }).expirationTime;
  const { error } = await supabase.from("push_subscriptions").upsert({
    user_id: userId,
    target_surface: targetSurface,
    endpoint: subscription.endpoint,
    p256dh,
    auth,
    expiration_time: expirationTime ? new Date(expirationTime).toISOString() : null,
    user_agent: navigator.userAgent,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,endpoint" });

  if (error) throw new Error(error.message);
}
