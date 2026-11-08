import { useEffect, useMemo, useState } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import L, { type LatLngExpression } from "leaflet";
import "leaflet/dist/leaflet.css";
import { reverseGeocodeDeliveryLocation } from "../../services/orderService";

type Props = {
  latitude: number;
  longitude: number;
  disabled?: boolean;
  purpose?: "customer_delivery" | "pickup" | "dropoff";
  onChange: (latitude: number, longitude: number, metadata?: { resolutionId: string; address?: string; source: "manual_confirmation" }) => void;
};
const MAP_HEIGHT = 280;
const INITIAL_ZOOM = 16;
function validCoordinates(latitude: number, longitude: number): boolean {
  return Number.isFinite(latitude) && Number.isFinite(longitude) && latitude >= -85.0511 && latitude <= 85.0511
    && longitude >= -180 && longitude <= 180 && !(latitude === 0 && longitude === 0);
}
function MapViewport({ latitude, longitude }: { latitude: number; longitude: number }) {
  const map = useMap();
  useEffect(() => { map.setView([latitude, longitude], map.getZoom() || INITIAL_ZOOM, { animate: false }); }, [latitude, longitude, map]);
  return null;
}
function ClickToMove({ disabled, onMove }: { disabled: boolean; onMove: (latitude: number, longitude: number) => void }) {
  useMapEvents({ click(event) { if (!disabled) onMove(event.latlng.lat, event.latlng.lng); } });
  return null;
}
/** Carte Leaflet réellement affichée dans le formulaire; aucune clé fournisseur n'est exposée au navigateur. */
export default function DeliveryLocationMap({ latitude, longitude, disabled = false, onChange }: Props) {
  const [moving, setMoving] = useState(false);
  const markerIcon = useMemo(() => L.divIcon({
    className: "ac-delivery-pin",
    html: '<span style="display:block;width:24px;height:24px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#e63946;border:3px solid #fff;box-shadow:0 2px 4px rgba(0,0,0,.4)"><span style="display:block;width:5px;height:5px;border-radius:50%;background:#fff;position:absolute;top:7px;left:7px"></span></span>',
    iconSize: [30, 38], iconAnchor: [15, 38],
  }), []);
  async function movePin(nextLatitude: number, nextLongitude: number) {
    if (disabled || moving || !validCoordinates(nextLatitude, nextLongitude)) return;
    const next: [number, number] = [Number(nextLatitude.toFixed(7)), Number(nextLongitude.toFixed(7))];
    setMoving(true);
    const reverse = await reverseGeocodeDeliveryLocation(next[0], next[1]);
    setMoving(false);
    onChange(next[0], next[1], { resolutionId: "", address: reverse.success ? reverse.address : undefined, source: "manual_confirmation" });
  }
  if (!validCoordinates(latitude, longitude)) return null;
  const center: LatLngExpression = [latitude, longitude];
  return <section className="ac-mt-8" aria-label="Carte de confirmation du point GPS">
    <p className="ac-help-text">Déplacez le repère rouge ou touchez la carte pour corriger précisément le point.</p>
    <div className="ac-card" style={{ overflow: "hidden", height: MAP_HEIGHT, padding: 0, position: "relative" }}>
      <MapContainer center={center} zoom={INITIAL_ZOOM} scrollWheelZoom={!disabled} dragging={!disabled} doubleClickZoom={!disabled} style={{ width: "100%", height: "100%" }}>
        <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
        <MapViewport latitude={latitude} longitude={longitude} />
        <ClickToMove disabled={disabled || moving} onMove={(nextLatitude, nextLongitude) => { void movePin(nextLatitude, nextLongitude); }} />
        <Marker position={[latitude, longitude]} icon={markerIcon} draggable={!disabled && !moving} eventHandlers={{ dragend: (event) => { const next = (event.target as L.Marker).getLatLng(); void movePin(next.lat, next.lng); } }} alt="Pin rouge déplaçable" />
      </MapContainer>
      {moving && <div role="status" style={{ position: "absolute", left: 12, right: 12, bottom: 12, zIndex: 1000, padding: "8px 10px", textAlign: "center", background: "rgba(17,24,39,.86)", color: "#fff", borderRadius: 8 }}>Mise à jour de l’adresse…</div>}
    </div>
  </section>;
}
