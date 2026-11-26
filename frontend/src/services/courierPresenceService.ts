import { supabase } from "../lib/supabase";
import { isNativeAndroid, restoreNativeCourierSession } from "./nativeCourierLocation";

type PresenceOptions = {
  isAvailable: boolean;
  getIsAvailable?: () => boolean;
  deliveryId?: string | null;
  getDeliveryId?: () => string | null;
  onPosition?: () => void;
  onConfirmedOnline?: () => void;
  onRejectedOnline?: (error: Error & { code?: string }) => void;
  onError?: (error: Error & { code?: string }) => void;
};

type GeoPosition = { coords: { latitude: number; longitude: number; accuracy: number } };
// Demande une mesure fraîche et haute précision. Le navigateur choisit encore
// sa source (GNSS, Wi-Fi ou réseau), mais aucune ancienne position ne doit être
// réutilisée pour déclarer le coursier disponible.
const GEO_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 };

function presenceError(message: string, code?: string) { const error = new Error(message) as Error & { code?: string }; error.code = code; return error; }

async function savePresence(position: GeoPosition, options: PresenceOptions): Promise<void> {
  const { error } = await supabase.rpc("courier_update_presence", {
    p_is_online: true,
    p_is_available: options.getIsAvailable?.() ?? options.isAvailable,
    p_latitude: position.coords.latitude,
    p_longitude: position.coords.longitude,
    p_accuracy_m: position.coords.accuracy,
    p_delivery_id: options.getDeliveryId?.() ?? options.deliveryId ?? null,
  });
  if (error) throw presenceError(error.message, "presence_rpc");
  options.onPosition?.();
  options.onConfirmedOnline?.();
}

export async function setCourierOffline(): Promise<void> {
  const { error } = await supabase.rpc("courier_update_presence", { p_is_online: false, p_is_available: false, p_latitude: null, p_longitude: null, p_accuracy_m: null, p_delivery_id: null });
  if (error) console.error("courier_update_presence offline:", error.message);
}

export async function syncCourierPresenceNow(isAvailable: boolean, deliveryId?: string | null): Promise<{ ok: boolean; error?: Error & { code?: string } }> {
  if (!navigator.geolocation) {
    return { ok: false, error: presenceError("La géolocalisation n'est pas disponible sur cet appareil.", "geolocation_unavailable") };
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        void savePresence(position, { isAvailable, deliveryId })
          .then(() => resolve({ ok: true }))
          .catch((error: Error & { code?: string }) => resolve({ ok: false, error }));
      },
      (error) => {
        const code = error.code === error.PERMISSION_DENIED ? "geolocation_permission" : error.code === error.POSITION_UNAVAILABLE ? "geolocation_unavailable" : "geolocation_timeout";
        resolve({ ok: false, error: presenceError(code === "geolocation_permission" ? "Autorisez la géolocalisation pour confirmer votre disponibilité." : "La position GPS est momentanément indisponible. Réessayez dans quelques secondes.", code) });
      },
      GEO_OPTIONS,
    );
  });
}

export type EffectiveCourierPresence = {
  is_online: boolean;
  is_available: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy_m: number | null;
  last_seen_at: string | null;
  is_stale: boolean;
};

export async function getEffectiveCourierPresence(): Promise<EffectiveCourierPresence | null> {
  const { data, error } = await supabase.rpc("courier_get_presence_state");
  if (error) {
    console.error("getEffectiveCourierPresence:", error.message);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  return (row ?? null) as EffectiveCourierPresence | null;
}

export function startCourierPresenceTracking(options: PresenceOptions) {
  let watchId: number | null = null;
  let heartbeatId: number | null = null;
  let stopped = false;
  let lastSentAt = 0;
  const onVisibility = () => {
    if (!stopped && document.visibilityState === "visible") {
      const restore = isNativeAndroid()
        ? restoreNativeCourierSession().catch((error: unknown) => { console.warn("Session GPS native non restaurée", error); })
        : Promise.resolve();
      void restore.finally(() => {
        if (!stopped) navigator.geolocation?.getCurrentPosition(handlePosition, handleGeolocationError, GEO_OPTIONS);
      });
    }
  };
  const reportError = (error: Error & { code?: string }) => { if (!stopped) options.onError?.(error); };
  const handlePosition = (position: GeolocationPosition) => {
    if (stopped) return;
    if (Date.now() - lastSentAt < 15_000) return;
    lastSentAt = Date.now();
    void savePresence(position, options).catch((error: Error & { code?: string }) => {
      // Une erreur réseau/RPC peut être transitoire. Ne pas transformer un
      // heartbeat manqué en ordre de déconnexion; les prochains GPS réessaient.
      reportError(error);
    });
  };
  const handleGeolocationError = (error: GeolocationPositionError) => {
    const code = error.code === error.PERMISSION_DENIED ? "geolocation_permission" : error.code === error.POSITION_UNAVAILABLE ? "geolocation_unavailable" : "geolocation_timeout";
    const message = error.code === error.PERMISSION_DENIED ? "L'autorisation de géolocalisation est nécessaire. Autorisez la position dans les paramètres du site/navigateur, puis réessayez." : error.code === error.POSITION_UNAVAILABLE ? "La position GPS est momentanément indisponible. Nouvelle tentative automatique; vous ne serez confirmé en ligne qu'après réception d'une position valide." : "La récupération de la position GPS a expiré. Nouvelle tentative automatique; vous ne serez confirmé en ligne qu'après réception d'une position valide.";
    const failure = presenceError(message, code);
    // Seul un refus de permission explicite est définitif. TIMEOUT et
    // POSITION_UNAVAILABLE sont fréquents au démarrage du GPS sur mobile.
    if (error.code === error.PERMISSION_DENIED) options.onRejectedOnline?.(failure);
    reportError(failure);
  };
  if (!navigator.geolocation) {
    const failure = presenceError("La géolocalisation n'est pas disponible sur cet appareil.", "geolocation_unavailable");
    options.onRejectedOnline?.(failure);
    reportError(failure);
  }
  else {
    navigator.geolocation.getCurrentPosition(handlePosition, handleGeolocationError, GEO_OPTIONS);
    watchId = navigator.geolocation.watchPosition(handlePosition, handleGeolocationError, GEO_OPTIONS);
    heartbeatId = window.setInterval(() => navigator.geolocation.getCurrentPosition(handlePosition, handleGeolocationError, GEO_OPTIONS), 30_000);
    document.addEventListener("visibilitychange", onVisibility);
  }
  return {
    stop({ markOffline = false }: { markOffline?: boolean } = {}) {
      if (stopped) return;
      stopped = true;
      document.removeEventListener("visibilitychange", onVisibility);
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (heartbeatId !== null) window.clearInterval(heartbeatId);
      if (markOffline) void setCourierOffline();
    },
  };
}
