import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

const MAX_RADIUS_KM = 3;
const EARTH_RADIUS_KM = 6371;

type Props = {
  latitude: number;
  longitude: number;
  referenceLatitude?: number;
  referenceLongitude?: number;
  disabled?: boolean;
  onChange: (latitude: number, longitude: number) => void;
  onOutOfRange?: () => void;
};

function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number) {
  const radians = (value: number) => (value * Math.PI) / 180;
  const dLat = radians(bLat - aLat);
  const dLng = radians(bLng - aLng);
  const a = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

function circleCoordinates(latitude: number, longitude: number, radiusKm: number) {
  const coordinates: number[][] = [];
  const angularDistance = radiusKm / EARTH_RADIUS_KM;
  const lat = (latitude * Math.PI) / 180;
  const lng = (longitude * Math.PI) / 180;
  for (let index = 0; index <= 64; index += 1) {
    const bearing = (index / 64) * 2 * Math.PI;
    const pointLat = Math.asin(
      Math.sin(lat) * Math.cos(angularDistance)
        + Math.cos(lat) * Math.sin(angularDistance) * Math.cos(bearing),
    );
    const pointLng = lng + Math.atan2(
      Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat),
      Math.cos(angularDistance) - Math.sin(lat) * Math.sin(pointLat),
    );
    coordinates.push([(pointLng * 180) / Math.PI, (pointLat * 180) / Math.PI]);
  }
  return coordinates;
}

function createMarkerElement() {
  const marker = document.createElement("div");
  marker.setAttribute("aria-label", "Position de livraison");
  marker.style.width = "24px";
  marker.style.height = "24px";
  marker.style.borderRadius = "50% 50% 50% 0";
  marker.style.background = "#dc2626";
  marker.style.border = "3px solid #fff";
  marker.style.boxShadow = "0 2px 8px rgba(0,0,0,.35)";
  marker.style.transform = "rotate(-45deg)";
  return marker;
}

export default function MapboxLocationMap({
  latitude,
  longitude,
  referenceLatitude,
  referenceLongitude,
  disabled = false,
  onChange,
  onOutOfRange,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const referenceRef = useRef({
    latitude: referenceLatitude ?? latitude,
    longitude: referenceLongitude ?? longitude,
  });
  const acceptedPointRef = useRef({ latitude, longitude });
  const onChangeRef = useRef(onChange);
  const onOutOfRangeRef = useRef(onOutOfRange);
  const disabledRef = useRef(disabled);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { onOutOfRangeRef.current = onOutOfRange; }, [onOutOfRange]);
  useEffect(() => { disabledRef.current = disabled; }, [disabled]);

  useEffect(() => {
    if (referenceLatitude !== undefined && referenceLongitude !== undefined) {
      referenceRef.current = { latitude: referenceLatitude, longitude: referenceLongitude };
    }
    acceptedPointRef.current = { latitude, longitude };
  }, [latitude, longitude, referenceLatitude, referenceLongitude]);

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim();
    if (!containerRef.current || !token) return undefined;
    mapboxgl.accessToken = token;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center: [longitude, latitude],
      zoom: 15,
      attributionControl: true,
    });
    mapRef.current = map;
    const marker = new mapboxgl.Marker({ element: createMarkerElement(), draggable: !disabled })
      .setLngLat([longitude, latitude])
      .addTo(map);
    markerRef.current = marker;
    const circleId = "alliance-delivery-radius";
    const sourceData = {
      type: "Feature" as const,
      geometry: { type: "Polygon" as const, coordinates: [circleCoordinates(referenceRef.current.latitude, referenceRef.current.longitude, MAX_RADIUS_KM)] },
      properties: {},
    };
    map.on("load", () => {
      if (map.getSource(circleId)) return;
      map.addSource(circleId, { type: "geojson", data: sourceData });
      map.addLayer({ id: `${circleId}-fill`, type: "fill", source: circleId, paint: { "fill-color": "#f97316", "fill-opacity": 0.08 } });
      map.addLayer({ id: `${circleId}-line`, type: "line", source: circleId, paint: { "line-color": "#f97316", "line-width": 2, "line-dasharray": [2, 2] } });
    });
    const acceptPoint = (next: mapboxgl.LngLat) => {
      if (disabledRef.current) return;
      const reference = referenceRef.current;
      if (distanceKm(reference.latitude, reference.longitude, next.lat, next.lng) > MAX_RADIUS_KM) {
        marker.setLngLat([acceptedPointRef.current.longitude, acceptedPointRef.current.latitude]);
        onOutOfRangeRef.current?.();
        return;
      }
      acceptedPointRef.current = { latitude: next.lat, longitude: next.lng };
      onChangeRef.current(next.lat, next.lng);
    };
    marker.on("dragend", () => acceptPoint(marker.getLngLat()));
    map.on("click", (event) => acceptPoint(event.lngLat));
    return () => {
      marker.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // The map is intentionally created once per screen; position updates use the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const marker = markerRef.current;
    const map = mapRef.current;
    if (!marker || !map) return;
    marker.setLngLat([longitude, latitude]);
    marker.setDraggable(!disabled);
    map.easeTo({ center: [longitude, latitude], duration: 180 });
    const source = map.getSource("alliance-delivery-radius") as mapboxgl.GeoJSONSource | undefined;
    if (source) {
      source.setData({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [circleCoordinates(referenceLatitude ?? latitude, referenceLongitude ?? longitude, MAX_RADIUS_KM)] },
        properties: {},
      });
    }
  }, [latitude, longitude, referenceLatitude, referenceLongitude, disabled]);

  const hasToken = Boolean(import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim());
  return (
    <section className="ac-mt-8" aria-label="Carte Mapbox de confirmation du point GPS">
      <p className="ac-help-text">Carte Mapbox · marqueur rouge · zone de précision maximale : 3 km.</p>
      {!hasToken && <div className="ac-alert ac-alert--danger" role="alert">La carte Mapbox n’est pas configurée pour cet environnement. Le point GPS reste soumis à la validation serveur.</div>}
      <div ref={containerRef} className="ac-card" style={{ overflow: "hidden", height: 280 }} />
    </section>
  );
}
