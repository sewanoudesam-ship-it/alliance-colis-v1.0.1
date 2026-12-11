import { useEffect, useRef, useState } from "react";
import type { Delivery } from "../../types";
import { supabase } from "../../lib/supabase";
import { calculateDeliveryRoute, calculateRemainingDeliveryRoute } from "../../services/deliveryService";
import MapboxRouteMap from "../shared/MapboxRouteMap";
import DeliveryProgressTimeline from "./DeliveryProgressTimeline";

type Props = { delivery: Delivery; orderStatus?: string | null };

type CourierPosition = {
  courier_id: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  last_seen_at: string | null;
};

type RouteState = {
  distanceMeters: number;
  durationSeconds: number;
  geometry: GeoJSON.Geometry;
  calculatedAt: string | undefined;
};

type RealtimeState = "connecting" | "connected" | "fallback";
const POSITION_STALE_AFTER_MS = 120_000;

function validPosition(value: Partial<CourierPosition> | null | undefined): value is CourierPosition {
  return Boolean(
    value &&
    typeof value.courier_id === "string" &&
    typeof value.latitude === "number" && Number.isFinite(value.latitude) && value.latitude >= -90 && value.latitude <= 90 &&
    typeof value.longitude === "number" && Number.isFinite(value.longitude) && value.longitude >= -180 && value.longitude <= 180 &&
    typeof value.last_seen_at === "string" && Number.isFinite(Date.parse(value.last_seen_at)),
  );
}

function isFresh(position: CourierPosition | null, now: number) {
  if (!position?.last_seen_at) return false;
  const age = now - Date.parse(position.last_seen_at);
  return age >= -5_000 && age <= POSITION_STALE_AFTER_MS;
}

function formatRemainingDistance(distanceMeters: number) {
  return distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(1)} km` : `${Math.round(distanceMeters)} m`;
}

function formatRemainingDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function traveledGeometry(fullGeometry: GeoJSON.Geometry | null, position: CourierPosition | null): GeoJSON.Geometry | null {
  if (!fullGeometry || !position) return null;
  const coordinates = fullGeometry.type === "LineString"
    ? fullGeometry.coordinates
    : fullGeometry.type === "MultiLineString" ? fullGeometry.coordinates.flat() : [];
  if (coordinates.length < 2) return null;
  let nearest = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  coordinates.forEach(([longitude, latitude], index) => {
    const distance = (longitude - position.longitude) ** 2 + (latitude - position.latitude) ** 2;
    if (distance < nearestDistance) { nearest = index; nearestDistance = distance; }
  });
  const traveled = [...coordinates.slice(0, nearest + 1), [position.longitude, position.latitude] as [number, number]];
  return traveled.length >= 2 ? { type: "LineString", coordinates: traveled } : null;
}

/** Affiche la position du coursier affecté, avec Realtime protégé par RLS et polling de secours. */
export default function LiveTracking({ delivery: initial, orderStatus }: Props) {
  const [delivery, setDelivery] = useState<Delivery>(initial);
  const [position, setPosition] = useState<CourierPosition | null>(null);
  const [route, setRoute] = useState<RouteState | null>(null);
  const fullRouteRef = useRef<GeoJSON.Geometry | null>(initial.route_geometry ?? null);
  const [fullRoute, setFullRoute] = useState<GeoJSON.Geometry | null>(initial.route_geometry ?? null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [realtimeState, setRealtimeState] = useState<RealtimeState>("connecting");
  const [clock, setClock] = useState(() => Date.now());
  const positionFresh = isFresh(position, clock);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let stopped = false;
    let inFlight = false;

    const loadPositionAndRoute = async () => {
      if (stopped || inFlight) return;
      inFlight = true;
      try {
        const { data, error } = await supabase.rpc("get_customer_delivery_courier_position", {
          p_delivery_id: initial.id,
        });
        if (stopped) return;
        if (error) {
          console.error("get_customer_delivery_courier_position:", error.message);
          return;
        }
        const row = Array.isArray(data) ? data[0] : data;
        const nextPosition = validPosition(row as Partial<CourierPosition> | null) ? row as CourierPosition : null;
        setPosition(nextPosition);
        if (!nextPosition || !isFresh(nextPosition, Date.now()) || delivery.status === "delivered") {
          setRoute(null);
          setRouteError(nextPosition ? "La dernière position du coursier est ancienne; distance et durée ne sont pas actualisées." : null);
          return;
        }

        if (!fullRouteRef.current) {
          const full = await calculateDeliveryRoute(initial.id);
          if (full.success && full.geometry) {
            fullRouteRef.current = full.geometry;
            setFullRoute(full.geometry);
          }
        }
        setRouteLoading(true);
        const result = await calculateRemainingDeliveryRoute(initial.id);
        if (stopped) return;
        if (!result.success || !result.geometry || !Number.isFinite(result.distanceMeters) || !Number.isFinite(result.durationSeconds)) {
          setRoute(null);
          setRouteError(result.error === "courier_position_stale"
            ? "La dernière position du coursier est trop ancienne."
            : "L’itinéraire restant est momentanément indisponible.");
          return;
        }
        setRouteError(null);
        setRoute({
          distanceMeters: result.distanceMeters!,
          durationSeconds: result.durationSeconds!,
          geometry: result.geometry,
          calculatedAt: result.calculatedAt,
        });
      } catch {
        if (!stopped) setRouteError("Le suivi est momentanément indisponible; nouvelle tentative automatique en cours.");
      } finally {
        if (!stopped) {
          setRouteLoading(false);
          inFlight = false;
        }
      }
    };

    void loadPositionAndRoute();
    const interval = window.setInterval(() => void loadPositionAndRoute(), 15_000);
    const channel = supabase.channel(`delivery-${initial.id}`)
      .on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "deliveries",
        filter: `id=eq.${initial.id}`,
      }, (payload) => setDelivery((prev) => ({ ...prev, ...(payload.new as Delivery) })));

    if (initial.courier_id) {
      channel.on("postgres_changes", {
        event: "UPDATE",
        schema: "public",
        table: "courier_presence",
        filter: `courier_id=eq.${initial.courier_id}`,
      }, (payload) => {
        const next = payload.new as Partial<CourierPosition>;
        if (next.courier_id !== initial.courier_id || !validPosition(next)) return;
        setPosition(next);
      });
    }

    channel.subscribe((status) => {
      if (stopped) return;
      setRealtimeState(status === "SUBSCRIBED" ? "connected" : "fallback");
    });

    return () => {
      stopped = true;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [initial.id, initial.courier_id, delivery.status]);

  if (!position) {
    return (
      <div className="ac-card ac-card--pad ac-text-center" role="status" aria-live="polite">
        <p className="ac-text-sm">
          {delivery.status === "delivered" ? "Livraison terminée." : "En attente d’une position GPS valide du coursier affecté…"}
        </p>
        <p className="ac-help-text">Le suivi réessaie automatiquement. Aucune position ancienne n’est présentée comme actuelle.</p>
      </div>
    );
  }

  const ageSeconds = Math.max(0, Math.floor((clock - Date.parse(position.last_seen_at!)) / 1000));
  const markerLabel = positionFresh ? "Position actualisée du coursier" : "Dernière position connue — ancienne";

  return (
    <div>
      <div className="ac-card ac-card--pad ac-mb-8" role="status" aria-live="polite">
        <p className="ac-text-sm">
          {positionFresh
            ? `Position du coursier actualisée il y a ${ageSeconds} s.`
            : `Position GPS ancienne — dernière actualisation il y a ${ageSeconds} s. Elle n’est pas considérée comme en direct.`}
        </p>
        <p className="ac-help-text">
          {realtimeState === "connected" ? "Flux temps réel connecté." : "Flux temps réel en reconnexion; le contrôle de secours réessaie automatiquement."}
        </p>
        {position.accuracy_m != null && <p className="ac-help-text">Précision GPS rapportée : environ {Math.round(position.accuracy_m)} m.</p>}
        {route && positionFresh && <p className="ac-text-sm">Distance restante : <strong>{formatRemainingDistance(route.distanceMeters)}</strong> · Durée estimée : <strong>{formatRemainingDuration(route.durationSeconds)}</strong></p>}
        {routeLoading && !route && positionFresh && <p className="ac-text-sm">Calcul de l’itinéraire restant…</p>}
        {routeError && <p className="ac-alert ac-alert--info" role="alert">{routeError}</p>}
        {route?.calculatedAt && positionFresh && <p className="ac-help-text">Dernier calcul : {new Date(route.calculatedAt).toLocaleTimeString("fr-FR")}</p>}
      </div>
      <MapboxRouteMap
        courier={{ latitude: position.latitude, longitude: position.longitude, label: markerLabel, color: positionFresh ? "#1f6feb" : "#d97706" }}
        geometry={positionFresh ? route?.geometry : null}
        traveledGeometry={positionFresh ? traveledGeometry(fullRoute, position) : null}
        height={320}
      />
      <DeliveryProgressTimeline deliveryMode={delivery.delivery_mode} deliveryStatus={delivery.status} orderStatus={orderStatus} remainingDistance={route ? formatRemainingDistance(route.distanceMeters) : null} remainingDuration={route ? formatRemainingDuration(route.durationSeconds) : null} />
    </div>
  );
}
