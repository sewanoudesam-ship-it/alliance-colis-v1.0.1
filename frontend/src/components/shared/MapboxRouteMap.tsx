import { useEffect, useRef, useState } from "react";
import type mapboxgl from "mapbox-gl";
import { loadMapboxGL } from "../../lib/mapboxGLLoader";

type Point = { latitude: number; longitude: number; label: string; color: string };
type Props = { courier: Point; destination?: Point | null; geometry?: GeoJSON.Geometry | null; traveledGeometry?: GeoJSON.Geometry | null; height?: number | string; className?: string };

function coordinatesFromGeometry(geometry: GeoJSON.Geometry | null | undefined): [number, number][] {
  if (!geometry) return [];
  if (geometry.type === "LineString") return geometry.coordinates.filter((point) => point.length >= 2).map(([lng, lat]) => [lng, lat]);
  if (geometry.type === "MultiLineString") return geometry.coordinates.flat().filter((point) => point.length >= 2).map(([lng, lat]) => [lng, lat]);
  return [];
}

function markerElement(color: string) {
  const element = document.createElement("div");
  element.style.width = "18px";
  element.style.height = "18px";
  element.style.borderRadius = "50%";
  element.style.background = color;
  element.style.border = "3px solid white";
  element.style.boxShadow = "0 2px 7px rgba(0,0,0,.4)";
  return element;
}

export default function MapboxRouteMap({ courier, destination, geometry, traveledGeometry, height = 340, className }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const loadedRef = useRef(false);
  const userInteractedRef = useRef(false);
  const fittedRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const hasToken = Boolean(import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim());

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim();
    if (!containerRef.current || !token) return undefined;
    let disposed = false;
    let map: mapboxgl.Map | null = null;
    let resizeObserver: ResizeObserver | null = null;
    void loadMapboxGL().then((mapboxgl) => {
      if (disposed || !containerRef.current) return;
      mapboxgl.accessToken = token;
      map = new mapboxgl.Map({
        container: containerRef.current,
        style: "mapbox://styles/mapbox/streets-v12",
        center: [courier.longitude, courier.latitude],
        zoom: 14,
        attributionControl: true,
      });
      mapRef.current = map;
      map.addControl(new mapboxgl.NavigationControl({ showCompass: true, visualizePitch: true }), "top-right");
      const markAsInteracted = () => { userInteractedRef.current = true; };
      map.on("dragstart", markAsInteracted);
      map.on("zoomstart", markAsInteracted);
      map.on("rotatestart", markAsInteracted);
      resizeObserver = new ResizeObserver(() => map?.resize());
      resizeObserver.observe(containerRef.current);
      const routeId = "alliance-live-route";
      const traveledRouteId = "alliance-traveled-route";
      map.on("load", () => {
        if (disposed || !map) return;
        const line = coordinatesFromGeometry(geometry);
        const traveledLine = coordinatesFromGeometry(traveledGeometry);
        map.addSource(routeId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.length >= 2 ? line : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } } });
        map.addLayer({ id: routeId, type: "line", source: routeId, paint: { "line-color": "#1f9d55", "line-width": 5, "line-opacity": 0.92 } });
        map.addSource(traveledRouteId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: traveledLine.length >= 2 ? traveledLine : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } } });
        map.addLayer({ id: traveledRouteId, type: "line", source: traveledRouteId, paint: { "line-color": "#d92d20", "line-width": 5, "line-opacity": 0.92 } });
        loadedRef.current = true;
        setMapReady(true);
      });
    }).catch((error: unknown) => {
      if (!disposed) console.error("MapboxRouteMap.load:", error);
    });
    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      loadedRef.current = false;
      setMapReady(false);
      map?.remove();
      mapRef.current = null;
    };
    // The map is initialized once; the update effect synchronizes its data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const mapboxgl = window.mapboxgl;
    if (!mapboxgl) return;
    markersRef.current.forEach((marker) => marker.remove());
    if (!loadedRef.current) return;
    const line = coordinatesFromGeometry(geometry);
    const routeDestination = destination ?? (line.length >= 2 ? { latitude: line[line.length - 1][1], longitude: line[line.length - 1][0], label: "Destination de la livraison", color: "#12b76a" } : null);
    const points = [courier, ...(routeDestination ? [routeDestination] : [])];
    markersRef.current = points.map((point) => new mapboxgl.Marker({ element: markerElement(point.color) })
      .setLngLat([point.longitude, point.latitude])
      .setPopup(new mapboxgl.Popup({ offset: 12 }).setText(point.label))
      .addTo(map));
    const source = map.getSource("alliance-live-route") as mapboxgl.GeoJSONSource | undefined;
    source?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.length >= 2 ? line : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } });
    const traveledSource = map.getSource("alliance-traveled-route") as mapboxgl.GeoJSONSource | undefined;
    const traveledLine = coordinatesFromGeometry(traveledGeometry);
    traveledSource?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: traveledLine.length >= 2 ? traveledLine : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } });
    const allCoordinates = [...line, ...traveledLine, ...points.map((point) => [point.longitude, point.latitude] as [number, number])];
    if (allCoordinates.length > 1 && !userInteractedRef.current && !fittedRef.current) {
      const bounds = allCoordinates.reduce((current, point) => current.extend(point as [number, number]), new mapboxgl.LngLatBounds(allCoordinates[0], allCoordinates[0]));
      map.fitBounds(bounds, { padding: 36, maxZoom: 16, duration: 240 });
      fittedRef.current = true;
    }
  }, [courier, destination, geometry, traveledGeometry, mapReady]);

  function recenterMap() {
    const map = mapRef.current;
    const mapboxgl = window.mapboxgl;
    if (!map || !mapboxgl) return;
    userInteractedRef.current = false;
    fittedRef.current = false;
    const line = coordinatesFromGeometry(geometry);
    const destinationPoint = destination
      ? [destination.longitude, destination.latitude] as [number, number]
      : (line.length >= 2 ? [line[line.length - 1][0], line[line.length - 1][1]] as [number, number] : null);
    const points = [[courier.longitude, courier.latitude] as [number, number], ...(destinationPoint ? [destinationPoint] : [])];
    if (points.length > 1) {
      const bounds = points.reduce((current, point) => current.extend(point), new mapboxgl.LngLatBounds(points[0], points[0]));
      map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 420 });
    } else map.easeTo({ center: [courier.longitude, courier.latitude], zoom: 15, duration: 420 });
    fittedRef.current = true;
  }

  return (
    <div className={className}>
      {!hasToken && <div className="ac-alert ac-alert--danger" role="alert">La carte Mapbox n’est pas configurée pour cet environnement.</div>}
      <div className="ac-mapbox-route__shell">
        <div ref={containerRef} className="ac-card ac-mapbox-route__canvas" style={{ overflow: "hidden", height }} aria-label="Carte interactive Mapbox de suivi en direct" />
        {mapReady && <>
          <div className="ac-mapbox-route__status" role="status"><span className="ac-mapbox-route__live-dot" />Suivi en direct · carte interactive</div>
          <button type="button" className="ac-mapbox-route__recenter" onClick={recenterMap} aria-label="Recentrer la carte sur la livraison">Recentrer</button>
        </>}
      </div>
    </div>
  );
}
