import { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from "react-leaflet";
import type { LatLngTuple } from "leaflet";
import type { Delivery } from "../../types";
import { calculateRemainingDeliveryRoute, getCourierDelivery, getCourierLivePosition } from "../../services/deliveryService";
import "leaflet/dist/leaflet.css";

type Props = { delivery: Delivery };
function positions(geometry: GeoJSON.Geometry | null | undefined): LatLngTuple[] {
  if (!geometry) return [];
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.type === "MultiLineString" ? geometry.coordinates : [];
  return lines.flat().filter((point) => point.length >= 2).map(([lng, lat]) => [lat, lng] as LatLngTuple);
}
function FitRoute({ route }: { route: LatLngTuple[] }) {
  const map = useMap();
  useEffect(() => { if (route.length > 1) map.fitBounds(route, { padding: [24, 24] }); }, [map, route]);
  return null;
}
function distance(value: number) { return value >= 1000 ? `${(value / 1000).toFixed(1)} km` : `${Math.round(value)} m`; }
function duration(value: number) { const minutes = Math.max(1, Math.round(value / 60)); return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`; }

export default function CourierLiveRoute({ delivery: initial }: Props) {
  const [delivery, setDelivery] = useState(initial);
  const [courierPosition, setCourierPosition] = useState<LatLngTuple | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const route = positions(delivery.remaining_route_geometry);

  useEffect(() => {
    let stopped = false;
    async function refresh() {
      const fresh = await getCourierDelivery(initial.id);
      if (stopped || !fresh) return;
      setDelivery(fresh);
      if (fresh.courier_id) {
        const position = await getCourierLivePosition(fresh.courier_id);
        if (!stopped && position) setCourierPosition([position.latitude, position.longitude]);
      }
      if (!["accepted", "picked_up", "in_progress"].includes(fresh.status)) return;
      setRouteLoading(true);
      const result = await calculateRemainingDeliveryRoute(fresh.id);
      if (stopped) return;
      setRouteLoading(false);
      if (!result.success) {
        setRouteError(result.error === "courier_position_stale" ? "Votre position GPS est trop ancienne." : `Itinéraire Mapbox indisponible : ${result.error ?? "erreur inconnue"}.`);
        return;
      }
      setRouteError(null);
      if (!stopped && result.geometry && result.distanceMeters != null && result.durationSeconds != null) {
        setDelivery((current) => ({
          ...current,
          remaining_route_distance_m: result.distanceMeters,
          remaining_route_duration_seconds: result.durationSeconds,
          remaining_route_geometry: result.geometry,
          remaining_route_calculated_at: result.calculatedAt ?? new Date().toISOString(),
          remaining_route_status: "calculated",
        }));
      }
    }
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15_000);
    const channel = supabaseChannel(initial.id, (next) => setDelivery((current) => ({ ...current, ...next })));
    return () => { stopped = true; window.clearInterval(timer); void channel.cleanup(); };
  }, [initial.id]);

  const liveRoute = useMemo(() => route, [route]);
  if (!courierPosition) return <div className="ac-card ac-card--pad ac-courier-route"><p className="ac-text-sm">Position GPS en attente. Activez le suivi pour afficher votre itinéraire live.</p></div>;
  return <div className="ac-courier-route">
    <div className="ac-card ac-card--pad ac-mb-8" role="status">
      <strong>Itinéraire live vers la destination</strong>
      {delivery.remaining_route_distance_m != null && <p className="ac-text-sm ac-mt-8">Distance restante : <strong>{distance(delivery.remaining_route_distance_m)}</strong> · durée estimée : <strong>{duration(delivery.remaining_route_duration_seconds ?? 0)}</strong></p>}
      {routeLoading && <p className="ac-text-sm ac-mt-8">Actualisation Mapbox…</p>}
      {routeError && <p className="ac-text-sm ac-mt-8">{routeError}</p>}
    </div>
    <div className="ac-card" style={{ overflow: "hidden", height: 300 }}>
      <MapContainer center={courierPosition} zoom={14} style={{ height: "100%", width: "100%" }} scrollWheelZoom={false}>
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <Marker position={courierPosition}><Popup>Votre position GPS</Popup></Marker>
        {liveRoute.length > 1 && <><Polyline positions={liveRoute} pathOptions={{ color: "#E4590F", weight: 5 }} /><FitRoute route={liveRoute} /></>}
      </MapContainer>
    </div>
  </div>;
}

import { supabase } from "../../lib/supabase";
function supabaseChannel(deliveryId: string, onUpdate: (next: Partial<Delivery>) => void) {
  const channel = supabase.channel(`courier-delivery-${deliveryId}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "deliveries", filter: `id=eq.${deliveryId}` }, (payload) => onUpdate(payload.new as Partial<Delivery>))
    .subscribe();
  return { cleanup: () => supabase.removeChannel(channel) };
}
