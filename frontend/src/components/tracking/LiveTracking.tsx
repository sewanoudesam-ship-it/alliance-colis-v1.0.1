import { useEffect, useMemo, useState } from "react";
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from "react-leaflet";
import type { LatLngTuple } from "leaflet";
import type { Delivery } from "../../types";
import { supabase } from "../../lib/supabase";
import { calculateRemainingDeliveryRoute } from "../../services/deliveryService";
import "leaflet/dist/leaflet.css";

type Props = { delivery: Delivery };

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

function geometryToPositions(geometry: GeoJSON.Geometry | undefined): LatLngTuple[] {
  if (!geometry) return [];
  if (geometry.type === "LineString") {
    return geometry.coordinates
      .filter((coordinate) => Array.isArray(coordinate) && coordinate.length >= 2)
      .map(([longitude, latitude]) => [latitude, longitude] as LatLngTuple);
  }
  if (geometry.type === "MultiLineString") {
    return geometry.coordinates.flat()
      .filter((coordinate) => Array.isArray(coordinate) && coordinate.length >= 2)
      .map(([longitude, latitude]) => [latitude, longitude] as LatLngTuple);
  }
  return [];
}

function FitRoute({ positions }: { positions: LatLngTuple[] }) {
  const map = useMap();
  useEffect(() => {
    if (positions.length > 1) map.fitBounds(positions, { padding: [24, 24] });
  }, [map, positions]);
  return null;
}

function formatRemainingDistance(distanceMeters: number) {
  return distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(1)} km` : `${Math.round(distanceMeters)} m`;
}

function formatRemainingDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Affiche la position du coursier et la route restante calculée côté serveur par Mapbox. */
export default function LiveTracking({ delivery: initial }: Props) {
  const [delivery, setDelivery] = useState<Delivery>(initial);
  const [position, setPosition] = useState<CourierPosition | null>(null);
  const [route, setRoute] = useState<RouteState | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  useEffect(() => {
    let stopped = false;

    const loadPositionAndRoute = async () => {
      const { data, error } = await supabase.rpc("get_customer_delivery_courier_position", {
        p_delivery_id: initial.id,
      });
      if (stopped) return;
      if (error) {
        console.error("get_customer_delivery_courier_position:", error.message);
        return;
      }
      const next = Array.isArray(data) ? data[0] : data;
      const nextPosition = next?.latitude != null && next?.longitude != null ? next as CourierPosition : null;
      setPosition(nextPosition);
      if (!nextPosition || delivery.status === "delivered") return;

      setRouteLoading(true);
      const result = await calculateRemainingDeliveryRoute(initial.id);
      if (stopped) return;
      setRouteLoading(false);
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
    };

    void loadPositionAndRoute();
    const interval = window.setInterval(() => void loadPositionAndRoute(), 15_000);
    const channel = supabase.channel(`delivery-${initial.id}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "deliveries", filter: `id=eq.${initial.id}` }, (payload) => setDelivery((prev) => ({ ...prev, ...(payload.new as Delivery) })));
    if (initial.courier_id) {
      channel.on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "courier_presence", filter: `courier_id=eq.${initial.courier_id}` },
        (payload) => {
          const next = payload.new as Partial<CourierPosition>;
          if (typeof next.latitude === "number" && typeof next.longitude === "number") {
            setPosition({ courier_id: initial.courier_id!, latitude: next.latitude!, longitude: next.longitude!, accuracy_m: next.accuracy_m ?? null, last_seen_at: next.last_seen_at ?? null });
          }
        },
      );
    }
    channel.subscribe();

    return () => {
      stopped = true;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [initial.id, initial.courier_id, delivery.status]);

  const mapPosition: LatLngTuple | null = position ? [position.latitude, position.longitude] : null;
  const routePositions = useMemo(() => geometryToPositions(route?.geometry), [route?.geometry]);

  if (!position || !mapPosition) {
    return (
      <div className="ac-card ac-card--pad ac-text-center">
        <div style={{ fontSize: 28, marginBottom: 6 }}>📡</div>
        <p className="ac-text-sm">
          {delivery.status === "delivered" ? "Livraison terminée." : "En attente de la position du coursier…"}
        </p>
      </div>
    );
  }

  return (
    <div>
      {(route || routeLoading || routeError) && (
        <div className="ac-card ac-card--pad ac-mb-8" role="status">
          {route && <p className="ac-text-sm">Distance restante : <strong>{formatRemainingDistance(route.distanceMeters)}</strong> · Durée estimée : <strong>{formatRemainingDuration(route.durationSeconds)}</strong></p>}
          {routeLoading && !route && <p className="ac-text-sm">Calcul de l’itinéraire restant…</p>}
          {routeError && <p className="ac-text-sm">{routeError}</p>}
          {route?.calculatedAt && <p className="ac-help-text">Dernier calcul : {new Date(route.calculatedAt).toLocaleTimeString()}</p>}
        </div>
      )}
      <div className="ac-card" style={{ overflow: "hidden", height: 320 }}>
        <MapContainer center={mapPosition} zoom={14} style={{ height: "100%", width: "100%" }} scrollWheelZoom={false}>
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />
          <Marker position={mapPosition}>
            <Popup>Votre coursier est ici</Popup>
          </Marker>
          {routePositions.length > 1 && <><Polyline positions={routePositions} pathOptions={{ color: "#1f6feb", weight: 5 }} /><FitRoute positions={routePositions} /></>}
        </MapContainer>
      </div>
    </div>
  );
}
