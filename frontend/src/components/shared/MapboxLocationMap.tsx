import { useEffect, useRef } from "react";
import type mapboxgl from "mapbox-gl";
import { loadMapboxGL } from "../../lib/mapboxGLLoader";

const VISUAL_RADIUS_KM = 3;
const EARTH_RADIUS_KM = 6371;

type Props = {
  latitude: number;
  longitude: number;
  referenceLatitude?: number;
  referenceLongitude?: number;
  gpsAccuracyM?: number | null;
  disabled?: boolean;
  purpose?: "customer_delivery" | "pickup" | "dropoff";
  label?: string;
  onChange: (latitude: number, longitude: number, metadata?: { resolutionId: string | null; address?: string; source: "manual_confirmation" }) => void;
};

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

const GPS_ACCURACY_SOURCE_ID = "alliance-gps-accuracy";
const MAX_VISUAL_GPS_ACCURACY_M = 5_000;

function syncGpsAccuracyLayer(map: mapboxgl.Map, latitude: number, longitude: number, accuracyM: number | null) {
  const fillLayerId = `${GPS_ACCURACY_SOURCE_ID}-fill`;
  const lineLayerId = `${GPS_ACCURACY_SOURCE_ID}-line`;
  if (
    accuracyM === null || !Number.isFinite(accuracyM) || accuracyM <= 0 ||
    accuracyM > MAX_VISUAL_GPS_ACCURACY_M
  ) {
    if (map.getLayer(fillLayerId)) map.removeLayer(fillLayerId);
    if (map.getLayer(lineLayerId)) map.removeLayer(lineLayerId);
    if (map.getSource(GPS_ACCURACY_SOURCE_ID)) map.removeSource(GPS_ACCURACY_SOURCE_ID);
    return;
  }

  const data = {
    type: "Feature" as const,
    geometry: { type: "Polygon" as const, coordinates: [circleCoordinates(latitude, longitude, accuracyM / 1000)] },
    properties: {},
  };
  const source = map.getSource(GPS_ACCURACY_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }

  map.addSource(GPS_ACCURACY_SOURCE_ID, { type: "geojson", data });
  map.addLayer({ id: fillLayerId, type: "fill", source: GPS_ACCURACY_SOURCE_ID, paint: { "fill-color": "#2563eb", "fill-opacity": 0.14 } });
  map.addLayer({ id: lineLayerId, type: "line", source: GPS_ACCURACY_SOURCE_ID, paint: { "line-color": "#1d4ed8", "line-width": 2 } });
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
  gpsAccuracyM = null,
  disabled = false,
  label = "",
  onChange,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markerRef = useRef<mapboxgl.Marker | null>(null);
  const popupRef = useRef<mapboxgl.Popup | null>(null);
  const referenceRef = useRef({
    latitude: referenceLatitude ?? latitude,
    longitude: referenceLongitude ?? longitude,
  });
  const gpsAccuracyRef = useRef(gpsAccuracyM);
  const onChangeRef = useRef(onChange);
  const disabledRef = useRef(disabled);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);
  useEffect(() => { disabledRef.current = disabled; }, [disabled]);
  useEffect(() => { gpsAccuracyRef.current = gpsAccuracyM; }, [gpsAccuracyM]);

  useEffect(() => {
    if (referenceLatitude !== undefined && referenceLongitude !== undefined) {
      referenceRef.current = { latitude: referenceLatitude, longitude: referenceLongitude };
    }
  }, [referenceLatitude, referenceLongitude]);

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim();
    if (!containerRef.current || !token) return undefined;
    let disposed = false;
    let map: mapboxgl.Map | null = null;
    let marker: mapboxgl.Marker | null = null;
    let popup: mapboxgl.Popup | null = null;
    void loadMapboxGL().then((mapboxgl) => {
      if (disposed || !containerRef.current) return;
      mapboxgl.accessToken = token;
      const mapInstance = new mapboxgl.Map({
        container: containerRef.current,
        style: "mapbox://styles/mapbox/streets-v12",
        center: [longitude, latitude],
        zoom: 15,
        attributionControl: true,
      });
      map = mapInstance;
      mapRef.current = mapInstance;
      const markerInstance = new mapboxgl.Marker({ element: createMarkerElement(), draggable: !disabled })
        .setLngLat([longitude, latitude])
        .addTo(mapInstance);
      marker = markerInstance;
      markerRef.current = markerInstance;
      const popupInstance = new mapboxgl.Popup({ closeButton: false, closeOnClick: false, offset: 22 })
        .setLngLat([longitude, latitude])
        .setText(label.trim() || "Point GPS sélectionné")
        .addTo(mapInstance);
      popup = popupInstance;
      popupRef.current = popupInstance;
      const circleId = "alliance-delivery-radius";
      const sourceData = {
        type: "Feature" as const,
        geometry: { type: "Polygon" as const, coordinates: [circleCoordinates(referenceRef.current.latitude, referenceRef.current.longitude, VISUAL_RADIUS_KM)] },
        properties: {},
      };
      mapInstance.on("load", () => {
        if (disposed) return;
        if (!mapInstance.getSource(circleId)) {
          mapInstance.addSource(circleId, { type: "geojson", data: sourceData });
          mapInstance.addLayer({ id: `${circleId}-fill`, type: "fill", source: circleId, paint: { "fill-color": "#f97316", "fill-opacity": 0.08 } });
          mapInstance.addLayer({ id: `${circleId}-line`, type: "line", source: circleId, paint: { "line-color": "#f97316", "line-width": 2, "line-dasharray": [2, 2] } });
        }
        syncGpsAccuracyLayer(mapInstance, latitude, longitude, gpsAccuracyRef.current);
      });
      const selectPoint = (next: mapboxgl.LngLat) => {
        if (!disabledRef.current) onChangeRef.current(next.lat, next.lng, { resolutionId: null, source: "manual_confirmation" });
      };
      markerInstance.on("dragend", () => selectPoint(markerInstance.getLngLat()));
      mapInstance.on("click", (event) => selectPoint(event.lngLat));
    }).catch((error: unknown) => {
      if (!disposed) console.error("MapboxLocationMap.load:", error);
    });
    return () => {
      disposed = true;
      marker?.remove();
      markerRef.current = null;
      popup?.remove();
      popupRef.current = null;
      map?.remove();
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
    const popup = popupRef.current;
    if (popup) {
      popup.setLngLat([longitude, latitude]).setText(label.trim() || "Point GPS sélectionné");
    }
    map.easeTo({ center: [longitude, latitude], duration: 180 });
    if (map.isStyleLoaded()) syncGpsAccuracyLayer(map, latitude, longitude, gpsAccuracyM);
    const source = map.getSource("alliance-delivery-radius") as mapboxgl.GeoJSONSource | undefined;
    if (source) {
      source.setData({
        type: "Feature",
        geometry: { type: "Polygon", coordinates: [circleCoordinates(referenceLatitude ?? latitude, referenceLongitude ?? longitude, VISUAL_RADIUS_KM)] },
        properties: {},
      });
    }
  }, [latitude, longitude, referenceLatitude, referenceLongitude, gpsAccuracyM, disabled, label]);

  const hasToken = Boolean(import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim());
  return (
    <section className="ac-mt-8" aria-label="Carte Mapbox de confirmation du point GPS">
      <p className="ac-help-text">Carte Mapbox · marqueur rouge · cercle orange de repérage de 3 km. {gpsAccuracyM !== null && gpsAccuracyM !== undefined ? gpsAccuracyM <= MAX_VISUAL_GPS_ACCURACY_M ? `Le halo bleu représente la précision GPS estimée (±${Math.ceil(gpsAccuracyM)} m).` : `Précision GPS estimée : ±${Math.ceil(gpsAccuracyM)} m; trop large pour afficher le halo.` : "Le repère rouge se recale automatiquement lorsque votre position GPS est détectée."} La distance finale est calculée séparément par le routage.</p>
      {!hasToken && <div className="ac-alert ac-alert--danger" role="alert">La carte Mapbox n’est pas configurée pour cet environnement. Le point GPS reste soumis à la validation serveur.</div>}
      <div ref={containerRef} className="ac-card" style={{ overflow: "hidden", height: 280 }} />
    </section>
  );
}
