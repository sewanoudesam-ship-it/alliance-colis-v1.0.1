import { useEffect } from "react";
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from "react-leaflet";
import type { LatLngTuple } from "leaflet";
import "leaflet/dist/leaflet.css";

type Props = {
  latitude: number;
  longitude: number;
  disabled?: boolean;
  onChange: (latitude: number, longitude: number) => void;
};

function Recenter({ position }: { position: LatLngTuple }) {
  const map = useMap();
  useEffect(() => { map.setView(position, Math.max(map.getZoom(), 15)); }, [map, position]);
  return null;
}

function ClickToMove({ disabled, onChange }: Pick<Props, "disabled" | "onChange">) {
  useMapEvents({
    click(event) {
      if (!disabled) onChange(event.latlng.lat, event.latlng.lng);
    },
  });
  return null;
}

/** Carte de confirmation du point de livraison : clic sur la carte ou déplacement du marqueur. */
export default function DeliveryLocationMap({ latitude, longitude, disabled = false, onChange }: Props) {
  const position: LatLngTuple = [latitude, longitude];
  return (
    <section className="ac-mt-8" aria-label="Carte de confirmation du point GPS">
      <p className="ac-help-text">Vérifiez le marqueur. Touchez la carte ou déplacez-le pour corriger le point GPS.</p>
      <div className="ac-card" style={{ overflow: "hidden", height: 280 }}>
        <MapContainer center={position} zoom={15} style={{ height: "100%", width: "100%" }} scrollWheelZoom={false}>
          <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
          <Recenter position={position} />
          <ClickToMove disabled={disabled} onChange={onChange} />
          <Marker
            position={position}
            draggable={!disabled}
            eventHandlers={{ dragend(event) {
              const marker = event.target;
              const point = marker.getLatLng();
              onChange(point.lat, point.lng);
            } }}
          />
        </MapContainer>
      </div>
    </section>
  );
}
