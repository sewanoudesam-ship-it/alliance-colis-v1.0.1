import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { Delivery } from "../../types";
import { calculateRemainingDeliveryRoute, getCourierDelivery, getCourierLivePosition } from "../../services/deliveryService";
import { supabase } from "../../lib/supabase";

const MapboxRouteMap = lazy(() => import("../shared/MapboxRouteMap"));

type Props = { delivery: Delivery };
type Destination = {
  latitude: number;
  longitude: number;
  kind?: "pickup" | "delivery";
  address?: string | null;
};
type Instruction = { instruction: string; distanceMeters: number | null };

function distance(value: number) {
  return value >= 1000 ? `${(value / 1000).toFixed(1)} km` : `${Math.round(value)} m`;
}

function duration(value: number) {
  const minutes = Math.max(1, Math.round(value / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function routeErrorMessage(code: string) {
  if (code === "unauthorized") return "Votre session de coursier n’a pas été reconnue. Reconnectez-vous puis rouvrez la mission.";
  if (code === "authentication_service_unavailable") return "Le service de session est temporairement indisponible. Réessayez dans quelques instants.";
  if (code === "mapbox_auth_error") return "Le fournisseur de cartographie refuse son accès serveur. L’équipe technique doit vérifier le jeton Mapbox.";
  if (code === "routing_not_configured") return "Le calcul de route interne est indisponible. La navigation GPS externe reste accessible.";
  if (code === "courier_position_stale") return "Votre position GPS est trop ancienne. Activez la localisation précise et gardez cette page ouverte.";
  if (code === "courier_position_invalid" || code === "courier_position_accuracy_invalid") return "Position GPS imprécise ou indisponible. Autorisez la localisation précise du téléphone.";
  if (code === "pickup_coordinates_invalid") return "Le point de collecte exact n’est pas défini. Contactez le support avant de poursuivre.";
  if (code === "destination_coordinates_invalid") return "La destination enregistrée ne contient pas de coordonnées GPS valides. Contactez le support.";
  if (code === "route_not_found" || code === "routing_provider_unreachable" || code === "route_request_failed") return "Le tracé interne est indisponible pour le moment. Vous pouvez lancer la navigation GPS externe.";
  if (code === "delivery_not_accessible" || code === "delivery_not_in_progress") return "Cette mission n’est plus active sur votre compte. Actualisez la liste des missions.";
  return "L’itinéraire n’a pas pu être actualisé. Votre mission reste active; réessayez ou utilisez Google Maps.";
}

function googleNavigationUrl(destination: Destination | null, address: string) {
  const target = destination ? `${destination.latitude},${destination.longitude}` : address;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}&travelmode=driving&dir_action=navigate`;
}

function instructionStorageKey(deliveryId: string) {
  return `alliance-courier-live-instruction:${deliveryId}`;
}

function readStoredInstruction(deliveryId: string): Instruction | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = window.localStorage.getItem(instructionStorageKey(deliveryId));
    if (!saved) return null;
    const value = JSON.parse(saved) as { instruction?: unknown; distanceMeters?: unknown };
    if (typeof value.instruction !== "string" || !value.instruction.trim()) return null;
    return {
      instruction: value.instruction.trim(),
      distanceMeters: typeof value.distanceMeters === "number" && Number.isFinite(value.distanceMeters)
        ? value.distanceMeters
        : null,
    };
  } catch {
    return null;
  }
}

function normalizeInstruction(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("fr-FR");
}

export default function CourierLiveRoute({ delivery: initial }: Props) {
  const [delivery, setDelivery] = useState(initial);
  const [courierPosition, setCourierPosition] = useState<{ latitude: number; longitude: number; accuracy_m: number | null; last_seen_at: string } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [destination, setDestination] = useState<Destination | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [currentInstruction, setCurrentInstruction] = useState<Instruction | null>(() => readStoredInstruction(initial.id));
  const currentInstructionRef = useRef(currentInstruction);
  const [realtimeConnected, setRealtimeConnected] = useState(false);
  const [fullscreen, setFullscreen] = useState(true);
  const [clock, setClock] = useState(() => Date.now());
  const updateCurrentInstruction = useCallback((incoming: Instruction[]) => {
    const next = incoming.find((item) => {
      const text = item.instruction.trim();
      return text.length > 0 && !/^rejoignez (?:la destination du client|le point de collecte)\.?$/i.test(text);
    });
    if (!next) return;

    const current = currentInstructionRef.current;
    if (current && normalizeInstruction(current.instruction) === normalizeInstruction(next.instruction)) return;

    const accepted = { instruction: next.instruction.trim(), distanceMeters: next.distanceMeters };
    currentInstructionRef.current = accepted;
    setCurrentInstruction(accepted);
    try {
      window.localStorage.setItem(instructionStorageKey(initial.id), JSON.stringify(accepted));
    } catch {
      // Keep the active-screen behavior even when browser storage is unavailable.
    }
  }, [initial.id]);
  const positionAgeMs = courierPosition ? clock - Date.parse(courierPosition.last_seen_at) : Number.POSITIVE_INFINITY;
  const positionFresh = Boolean(courierPosition && positionAgeMs <= 120_000 && positionAgeMs >= -5_000);
  const targetKind = destination?.kind ?? (delivery.status === "accepted" ? "pickup" : "delivery");
  const targetPhrase = targetKind === "pickup" ? "le point de collecte" : "la destination du client";
  const targetAddress = destination?.address || (targetKind === "pickup" ? delivery.pickup_address : delivery.delivery_address);
  const navigationUrl = googleNavigationUrl(destination, targetAddress);
  const destinationPosition = destination
    ? { latitude: destination.latitude, longitude: destination.longitude }
    : null;

  useEffect(() => {
    const clockTimer = window.setInterval(() => setClock(Date.now()), 5_000);
    return () => window.clearInterval(clockTimer);
  }, []);

  useEffect(() => {
    let stopped = false;
    let inFlight = false;

    async function refresh() {
      if (stopped || inFlight) return;
      inFlight = true;
      try {
        const fresh = await getCourierDelivery(initial.id);
        if (stopped || !fresh) return;
        setDelivery(fresh);
        if (fresh.courier_id) {
          const position = await getCourierLivePosition(fresh.courier_id);
          if (!stopped) setCourierPosition(position ? { ...position } : null);
        }
        if (!["accepted", "picked_up", "in_progress"].includes(fresh.status)) return;

        setRouteLoading(true);
        const result = await calculateRemainingDeliveryRoute(fresh.id);
        if (stopped) return;
        if (result.destination) setDestination(result.destination);
        if (result.accuracyMeters != null) setAccuracyMeters(result.accuracyMeters);
        if (!result.success) {
          setRouteError(routeErrorMessage(result.error ?? "route_request_failed"));
          return;
        }

        setRouteError(null);
        updateCurrentInstruction(result.instructions ?? []);
        if (result.geometry && result.distanceMeters != null && result.durationSeconds != null) {
          setDelivery((current) => ({
            ...current,
            remaining_route_distance_m: result.distanceMeters,
            remaining_route_duration_seconds: result.durationSeconds,
            remaining_route_geometry: result.geometry,
            remaining_route_calculated_at: result.calculatedAt ?? new Date().toISOString(),
            remaining_route_status: "calculated",
          }));
        }
      } catch {
        if (!stopped) {
          setRouteError(routeErrorMessage("route_request_failed"));
        }
      } finally {
        if (!stopped) {
          setRouteLoading(false);
          inFlight = false;
        }
      }
    }

    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    const channel = supabase.channel(`courier-delivery-${initial.id}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "deliveries",
        filter: `id=eq.${initial.id}`,
      }, (payload) => {
        const next = payload.new as Partial<Delivery>;
        const nextStatus = next.status;
        const nextTarget = nextStatus === "accepted" ? "pickup"
          : nextStatus === "picked_up" || nextStatus === "in_progress" ? "delivery"
          : null;
        setDelivery((current) => {
          const currentTarget = current.status === "accepted" ? "pickup"
            : current.status === "picked_up" || current.status === "in_progress" ? "delivery"
            : null;
          const targetChanged = nextTarget !== null && currentTarget !== nextTarget;
          return {
            ...current,
            ...next,
            ...(targetChanged ? {
              remaining_route_distance_m: null,
              remaining_route_duration_seconds: null,
              remaining_route_geometry: null,
              remaining_route_calculated_at: null,
              remaining_route_status: "not_calculated" as const,
            } : {}),
          };
        });
        if (nextTarget) {
          setDestination((current) => current?.kind === nextTarget ? current : null);
          setRouteError(null);
          void refresh();
        }
      });
    if (initial.courier_id) {
      channel.on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "courier_presence",
        filter: `courier_id=eq.${initial.courier_id}`,
      }, (payload) => {
        const next = payload.new as { courier_id?: string; is_online?: boolean; latitude?: number | null; longitude?: number | null; accuracy_m?: number | null; last_seen_at?: string | null };
        if (next.courier_id !== initial.courier_id || next.is_online !== true || typeof next.latitude !== "number" || typeof next.longitude !== "number" || !next.last_seen_at) {
          setCourierPosition(null);
          return;
        }
        setCourierPosition({ latitude: next.latitude, longitude: next.longitude, accuracy_m: next.accuracy_m ?? null, last_seen_at: next.last_seen_at });
      });
    }
    channel.subscribe((status) => {
      if (!stopped) setRealtimeConnected(status === "SUBSCRIBED");
    });

    return () => {
      stopped = true;
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [initial.id, initial.courier_id, updateCurrentInstruction]);

  const positionAgeSeconds = courierPosition ? Math.max(0, Math.floor(positionAgeMs / 1000)) : null;

  return <div className={`ac-courier-route${fullscreen ? " ac-courier-route--fullscreen" : ""}`}>
    {!fullscreen && <div className="ac-card ac-card--pad ac-mb-8" role="status" aria-live="polite">
      <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
        <div>
          <strong>Navigation live vers {targetPhrase}</strong>
          <p className="ac-text-sm ac-mt-8">À rejoindre : {targetAddress}</p>
        </div>
        <div className="ac-flex ac-gap-8" style={{ flexWrap: "wrap" }}>
          <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setFullscreen(true)}>
            Afficher en plein écran
          </button>
          <a className="ac-btn ac-btn--primary ac-btn--sm" href={navigationUrl} target="_blank" rel="noopener noreferrer">
            Ouvrir Google Maps ↗
          </a>
        </div>
      </div>
      {positionFresh && delivery.remaining_route_distance_m != null && <p className="ac-text-sm ac-mt-8">
        Distance restante : <strong>{distance(delivery.remaining_route_distance_m)}</strong>
        {delivery.remaining_route_duration_seconds != null && <> · ETA estimée : <strong>{duration(delivery.remaining_route_duration_seconds)}</strong></>}
      </p>}
      {!positionFresh && courierPosition && <p className="ac-alert ac-alert--info ac-mt-8">Distance restante et ETA masquées tant qu’une position GPS récente n’est pas confirmée.</p>}
      <p className="ac-text-sm ac-mt-8" role="status" aria-live="polite">
        {!courierPosition ? "Position GPS indisponible." : positionFresh ? `Position GPS synchronisée il y a ${positionAgeSeconds} s.` : `Position GPS ancienne — dernière synchronisation il y a ${positionAgeSeconds} s; elle n’est pas considérée comme actuelle.`}
        {realtimeConnected ? " Flux temps réel connecté." : " Reconnexion temps réel en cours; contrôle de secours actif."}
      </p>
      {(courierPosition?.accuracy_m ?? accuracyMeters) != null && <p className="ac-text-sm ac-mt-8">Précision GPS rapportée : environ {Math.round(courierPosition?.accuracy_m ?? accuracyMeters!)} m.</p>}
      {!destination && <p className="ac-text-sm ac-mt-8">Le point GPS exact n’est pas encore disponible; le lien de secours ci-dessus utilisera l’adresse enregistrée.</p>}
      <section className="ac-courier-route__instruction ac-courier-route__instruction--inline" aria-label="Instruction réelle de conduite" aria-live="polite">
        {currentInstruction && <>
          <strong className="ac-courier-route__direction">{currentInstruction.instruction}</strong>
          {currentInstruction.distanceMeters != null && <span className="ac-courier-route__distance">Dans {distance(currentInstruction.distanceMeters)}</span>}
        </>}
      </section>
      {routeLoading && <p className="ac-text-sm ac-mt-8">Actualisation de la position, du tracé et de l’ETA…</p>}
      {delivery.remaining_route_calculated_at && <p className="ac-text-sm ac-mt-8">Calcul actualisé à {new Date(delivery.remaining_route_calculated_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}.</p>}
      {routeError && <p className="ac-alert ac-alert--info ac-mt-8" role="alert">{routeError}</p>}
      <p className="ac-text-sm ac-mt-8">L’ETA est une estimation routière. Gardez le GPS activé et cette page au premier plan pour des mises à jour régulières.</p>
    </div>}
    {courierPosition && <Suspense fallback={<div className="ac-card ac-card--pad ac-text-center" role="status" style={{ height: fullscreen ? "100%" : 340 }}>Chargement de la carte…</div>}>
      <MapboxRouteMap
        className={fullscreen ? "ac-courier-route__map" : undefined}
        courier={{ latitude: courierPosition.latitude, longitude: courierPosition.longitude, label: positionFresh ? "Position GPS actualisée depuis Supabase" : "Dernière position connue — ancienne", color: positionFresh ? "#1f6feb" : "#d97706" }}
        destination={destinationPosition ? { ...destinationPosition, label: targetKind === "pickup" ? "Point de collecte enregistré" : "Destination enregistrée", color: "#dc2626" } : null}
        geometry={positionFresh ? delivery.remaining_route_geometry : null}
        height={fullscreen ? "100%" : 340}
      />
    </Suspense>}
    {fullscreen && <div className="ac-courier-route__overlay">
      <section className="ac-courier-route__instruction" aria-label="Instruction réelle de conduite" aria-live="polite">
        <div className="ac-courier-route__topline">
          <button type="button" className="ac-courier-route__exit" onClick={() => setFullscreen(false)} aria-label="Quitter le plein écran">×</button>
        </div>
        {currentInstruction && <>
          <strong className="ac-courier-route__direction">{currentInstruction.instruction}</strong>
          {currentInstruction.distanceMeters != null && <span className="ac-courier-route__distance">Dans {distance(currentInstruction.distanceMeters)}</span>}
        </>}
      </section>
    </div>}
  </div>;
}
