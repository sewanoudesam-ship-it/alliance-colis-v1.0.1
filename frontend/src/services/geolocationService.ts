export type BrowserLocationFix = {
  latitude: number;
  longitude: number;
  accuracyM: number;
  timestamp: number;
};

export type GeolocationFailureCode =
  | "unsupported"
  | "permission_denied"
  | "position_unavailable"
  | "timeout"
  | "accuracy_insufficient";

export class GeolocationAcquisitionError extends Error {
  constructor(
    public readonly code: GeolocationFailureCode,
    public readonly bestFix: BrowserLocationFix | null = null,
  ) {
    super(code);
    this.name = "GeolocationAcquisitionError";
  }
}

export const GPS_TARGET_ACCURACY_M = 50;
export const GPS_MAX_AUTO_ACCURACY_M = 150;
const GPS_ACQUISITION_TIMEOUT_MS = 20_000;
const GPS_STABLE_FIX_DELAY_MS = 2_500;

type GetPrecisePositionOptions = {
  onBestFix?: (fix: BrowserLocationFix) => void;
};

/**
 * Observe Android/browser GPS updates, keep the most accurate valid fix, and
 * stop only once it is good enough or has remained stable long enough.
 */
export function getPreciseCurrentPosition(
  options: GetPrecisePositionOptions = {},
): Promise<BrowserLocationFix> {
  const geolocation = typeof navigator === "undefined" ? undefined : navigator.geolocation;
  if (!geolocation) {
    return Promise.reject(new GeolocationAcquisitionError("unsupported"));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let bestFix: BrowserLocationFix | null = null;
    let watchId: number | null = null;
    let timeoutId: number | null = null;
    let stableFixId: number | null = null;

    const cleanup = () => {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (stableFixId !== null) window.clearTimeout(stableFixId);
      if (watchId !== null) geolocation.clearWatch(watchId);
    };

    const finishWithFix = (fix: BrowserLocationFix) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(fix);
    };

    const finishWithError = (code: GeolocationFailureCode) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new GeolocationAcquisitionError(code, bestFix));
    };

    const finishFromBestFix = (fallbackCode: GeolocationFailureCode) => {
      if (bestFix && bestFix.accuracyM <= GPS_MAX_AUTO_ACCURACY_M) {
        finishWithFix(bestFix);
      } else if (bestFix) {
        finishWithError("accuracy_insufficient");
      } else {
        finishWithError(fallbackCode);
      }
    };

    timeoutId = window.setTimeout(
      () => finishFromBestFix("timeout"),
      GPS_ACQUISITION_TIMEOUT_MS,
    );

    try {
      watchId = geolocation.watchPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          if (
            !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
            !Number.isFinite(accuracy) || accuracy <= 0 ||
            (latitude === 0 && longitude === 0)
          ) {
            return;
          }

          if (bestFix && (
            accuracy > bestFix.accuracyM ||
            (accuracy === bestFix.accuracyM && position.timestamp <= bestFix.timestamp)
          )) return;

          bestFix = {
            latitude,
            longitude,
            accuracyM: accuracy,
            timestamp: position.timestamp,
          };
          options.onBestFix?.(bestFix);

          if (accuracy <= GPS_TARGET_ACCURACY_M) {
            finishWithFix(bestFix);
            return;
          }

          if (accuracy <= GPS_MAX_AUTO_ACCURACY_M) {
            if (stableFixId !== null) window.clearTimeout(stableFixId);
            const stableFix = bestFix;
            stableFixId = window.setTimeout(
              () => finishWithFix(stableFix),
              GPS_STABLE_FIX_DELAY_MS,
            );
          }
        },
        (error) => {
          if (error.code === error.PERMISSION_DENIED) {
            finishFromBestFix("permission_denied");
          } else if (error.code === error.POSITION_UNAVAILABLE) {
            finishFromBestFix("position_unavailable");
          } else {
            finishFromBestFix("timeout");
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: GPS_ACQUISITION_TIMEOUT_MS,
        },
      );
    } catch {
      finishWithError("position_unavailable");
    }
  });
}

export function geolocationAcquisitionMessage(error: unknown): string {
  if (!(error instanceof GeolocationAcquisitionError)) {
    return "La position GPS n’a pas pu être obtenue. Vérifiez la localisation de votre téléphone puis réessayez.";
  }

  if (error.code === "accuracy_insufficient") {
    const accuracy = error.bestFix ? Math.ceil(error.bestFix.accuracyM) : null;
    const measured = accuracy === null ? "" : ` (précision estimée ±${accuracy} m)`;
    return `La position reste trop imprécise${measured}. Autorisez la « position précise » pour Alliance Colis dans Android/Chrome, activez la localisation du téléphone et réessayez quelques secondes à ciel ouvert. Le meilleur point détecté reste affiché; vous pouvez le corriger sur la carte si nécessaire.`;
  }

  if (error.code === "permission_denied") {
    return "La localisation est refusée. Autorisez la position précise pour Alliance Colis dans les réglages Android/Chrome, puis réessayez.";
  }

  if (error.code === "unsupported") {
    return "La géolocalisation n’est pas disponible sur cet appareil. Recherchez votre adresse ou choisissez le point sur la carte.";
  }

  if (error.code === "position_unavailable") {
    return "Le téléphone ne fournit pas de position GPS actuellement. Activez la localisation et réessayez dans un endroit dégagé.";
  }

  return "Le GPS n’a pas répondu à temps. Activez la localisation du téléphone, vérifiez l’autorisation de position précise dans Android/Chrome, puis réessayez.";
}
