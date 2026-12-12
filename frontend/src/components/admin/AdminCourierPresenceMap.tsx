import { useEffect, useMemo, useRef } from "react";
import type mapboxgl from "mapbox-gl";
import { loadMapboxGL } from "../../lib/mapboxGLLoader";
import type { CourierGpsLocation, CourierPresenceOverview } from "../../services/adminControlService";

type Props = {
  couriers: CourierPresenceOverview[];
  locations: CourierGpsLocation[];
};
type MapPoint = CourierGpsLocation & Pick<CourierPresenceOverview, "full_name" | "presence_state" | "is_online">;

function markerElement(fresh: boolean, online: boolean) {
  const element = document.createElement("div");
  element.style.width = "20px";
  element.style.height = "20px";
  element.style.borderRadius = "50%";
  element.style.background = !online ? "#7b8492" : fresh ? "#15966b" : "#d58b12";
  element.style.border = "3px solid white";
  element.style.boxShadow = "0 2px 8px rgba(22, 30, 44, .35)";
  element.setAttribute("aria-label", fresh ? "Position GPS récente" : "Dernière position GPS connue, périmée");
  return element;
}

function popupElement(point: MapPoint) {
  const container = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = point.full_name;
  const state = document.createElement("div");
  state.textContent = `${point.presence_state} · ${point.gps_fresh ? "GPS récent" : "GPS périmé"}`;
  const time = document.createElement("div");
  time.textContent = point.last_seen_at
    ? `Dernier signal : ${new Date(point.last_seen_at).toLocaleString()}`
    : "Aucun signal GPS reçu";
  container.append(name, state, time);
  return container;
}

export default function AdminCourierPresenceMap({ couriers, locations }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const points = useMemo(() => {
    const courierById = new Map(couriers.map((courier) => [courier.courier_id, courier]));
    return locations.flatMap((location) => {
      const courier = courierById.get(location.courier_id);
      if (!courier || typeof location.latitude !== "number" || typeof location.longitude !== "number") return [];
      if (!Number.isFinite(location.latitude) || !Number.isFinite(location.longitude)
        || location.latitude < -90 || location.latitude > 90
        || location.longitude < -180 || location.longitude > 180
        || (location.latitude === 0 && location.longitude === 0)) return [];
      return [{ ...location, full_name: courier.full_name, presence_state: courier.presence_state, is_online: courier.is_online }];
    });
  }, [couriers, locations]);
  const hasToken = Boolean(import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim());

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim();
    if (!containerRef.current || !token) return undefined;
    let disposed = false;
    let map: mapboxgl.Map | null = null;
    void loadMapboxGL().then((mapboxgl) => {
      if (disposed || !containerRef.current) return;
      mapboxgl.accessToken = token;
      const mapInstance = new mapboxgl.Map({
        container: containerRef.current,
        style: "mapbox://styles/mapbox/streets-v12",
        center: points.length > 0 ? [points[0].longitude!, points[0].latitude!] : [0, 0],
        zoom: points.length > 0 ? 12 : 2,
      });
      map = mapInstance;
      mapRef.current = mapInstance;
    }).catch((error: unknown) => {
      if (!disposed) console.error("AdminCourierPresenceMap.load:", error);
    });
    return () => {
      disposed = true;
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map?.remove();
      mapRef.current = null;
    };
    // Initialize the map once; subsequent effects only synchronize its markers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasToken]);

  useEffect(() => {
    const map = mapRef.current;
    const mapboxgl = window.mapboxgl;
    if (!map || !mapboxgl) return undefined;
    const syncMarkers = () => {
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = points.map((point) => new mapboxgl.Marker({ element: markerElement(point.gps_fresh, point.is_online) })
        .setLngLat([point.longitude!, point.latitude!])
        .setPopup(new mapboxgl.Popup({ offset: 14 }).setDOMContent(popupElement(point)))
        .addTo(map));
      if (points.length === 1) {
        map.easeTo({ center: [points[0].longitude!, points[0].latitude!], zoom: Math.max(map.getZoom(), 12), duration: 180 });
      } else if (points.length > 1) {
        const first = [points[0].longitude!, points[0].latitude!] as [number, number];
        const bounds = points.slice(1).reduce((current, point) => current.extend([point.longitude!, point.latitude!]), new mapboxgl.LngLatBounds(first, first));
        map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 240 });
      }
    };
    if (map.isStyleLoaded()) syncMarkers();
    else map.once("load", syncMarkers);
    return () => { map.off("load", syncMarkers); };
  }, [points]);

  const freshCount = points.filter((point) => point.gps_fresh).length;
  return (
    <section className="ac-card ac-card--pad ac-mb-16" aria-label="Positions GPS des coursiers">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><h3 className="ac-section-title">Positions des coursiers</h3><p className="ac-text-sm">{freshCount} position(s) récente(s) sur {points.length} position(s) connue(s) · actualisation automatique.</p></div>
        <div className="ac-flex ac-gap-8 ac-items-center"><span className="ac-badge ac-badge--success">GPS récent</span><span className="ac-badge ac-badge--warning">Dernière position connue</span></div>
      </div>
      {!hasToken && <div className="ac-alert ac-alert--danger" role="alert">La carte Mapbox n’est pas configurée pour cet environnement.</div>}
      {hasToken && points.length === 0 && <div className="ac-alert ac-alert--warning">Aucune coordonnée GPS exploitable n’est enregistrée. La carte affichera les coursiers dès réception d’un nouveau signal.</div>}
      <div ref={containerRef} className="ac-card" style={{ overflow: "hidden", height: 360 }} aria-label="Carte en direct des positions GPS des coursiers" />
    </section>
  );
}
