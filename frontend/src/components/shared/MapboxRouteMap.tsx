import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";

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
  const hasToken = Boolean(import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim());

  useEffect(() => {
    const token = import.meta.env.VITE_MAPBOX_PUBLIC_TOKEN?.trim();
    if (!containerRef.current || !token) return undefined;
    mapboxgl.accessToken = token;
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: "mapbox://styles/mapbox/streets-v12",
      center: [courier.longitude, courier.latitude],
      zoom: 14,
    });
    mapRef.current = map;
    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);
    const routeId = "alliance-live-route";
    const traveledRouteId = "alliance-traveled-route";
    map.on("load", () => {
      const line = coordinatesFromGeometry(geometry);
      const traveledLine = coordinatesFromGeometry(traveledGeometry);
      map.addSource(routeId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.length >= 2 ? line : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } } });
      map.addLayer({ id: routeId, type: "line", source: routeId, paint: { "line-color": "#1f9d55", "line-width": 5, "line-opacity": 0.92 } });
      map.addSource(traveledRouteId, { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: traveledLine.length >= 2 ? traveledLine : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } } });
      map.addLayer({ id: traveledRouteId, type: "line", source: traveledRouteId, paint: { "line-color": "#d92d20", "line-width": 5, "line-opacity": 0.92 } });
    });
    return () => {
      resizeObserver.disconnect();
      markersRef.current.forEach((marker) => marker.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
    };
    // The map is initialized once; the update effect synchronizes its data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((marker) => marker.remove());
    const points = [courier, ...(destination ? [destination] : [])];
    markersRef.current = points.map((point) => new mapboxgl.Marker({ element: markerElement(point.color) })
      .setLngLat([point.longitude, point.latitude])
      .setPopup(new mapboxgl.Popup({ offset: 12 }).setText(point.label))
      .addTo(map));
    const line = coordinatesFromGeometry(geometry);
    const source = map.getSource("alliance-live-route") as mapboxgl.GeoJSONSource | undefined;
    source?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: line.length >= 2 ? line : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } });
    const traveledSource = map.getSource("alliance-traveled-route") as mapboxgl.GeoJSONSource | undefined;
    const traveledLine = coordinatesFromGeometry(traveledGeometry);
    traveledSource?.setData({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: traveledLine.length >= 2 ? traveledLine : [[courier.longitude, courier.latitude], [courier.longitude, courier.latitude]] } });
    const allCoordinates = [...line, ...traveledLine, ...points.map((point) => [point.longitude, point.latitude] as [number, number])];
    if (allCoordinates.length > 1) {
      const bounds = allCoordinates.reduce((current, point) => current.extend(point as [number, number]), new mapboxgl.LngLatBounds(allCoordinates[0], allCoordinates[0]));
      map.fitBounds(bounds, { padding: 36, maxZoom: 16, duration: 240 });
    } else {
      map.easeTo({ center: [courier.longitude, courier.latitude], duration: 180 });
    }
  }, [courier, destination, geometry, traveledGeometry]);

  return (
    <div className={className}>
      {!hasToken && <div className="ac-alert ac-alert--danger" role="alert">La carte Mapbox n’est pas configurée pour cet environnement.</div>}
      <div ref={containerRef} className="ac-card ac-mapbox-route__canvas" style={{ overflow: "hidden", height }} aria-label="Carte Mapbox de suivi en direct" />
    </div>
  );
}
