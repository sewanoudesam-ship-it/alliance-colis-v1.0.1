import { useEffect, useState } from "react";
import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import type { Delivery } from "../../types";
import { supabase } from "../../lib/supabase";
import "leaflet/dist/leaflet.css";

type Props = { delivery: Delivery };

type CourierPosition = {
  courier_id: string;
  latitude: number;
  longitude: number;
  accuracy_m: number | null;
  last_seen_at: string | null;
};

/** Affiche la position du coursier, lue via une RPC qui vérifie le propriétaire de la commande. */
export default function LiveTracking({ delivery: initial }: Props) {
  const [delivery, setDelivery] = useState<Delivery>(initial);
  const [position, setPosition] = useState<CourierPosition | null>(null);

  useEffect(() => {
    let stopped = false;

    const loadPosition = async () => {
      const { data, error } = await supabase.rpc("get_customer_delivery_courier_position", {
        p_delivery_id: initial.id,
      });
      if (stopped) return;
      if (error) {
        console.error("get_customer_delivery_courier_position:", error.message);
        return;
      }
      const next = Array.isArray(data) ? data[0] : data;
      setPosition(next?.latitude != null && next?.longitude != null ? next as CourierPosition : null);
    };

    void loadPosition();
    const interval = window.setInterval(() => void loadPosition(), 15_000);

    const channel = supabase
      .channel(`delivery-${initial.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "deliveries", filter: `id=eq.${initial.id}` },
        (payload) => setDelivery((prev) => ({ ...prev, ...(payload.new as Delivery) }))
      )
      .subscribe();

    return () => {
      stopped = true;
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [initial.id]);

  if (!position) {
    return (
      <div className="ac-card ac-card--pad ac-text-center">
        <div style={{ fontSize: 28, marginBottom: 6 }}>📡</div>
        <p className="ac-text-sm">
          {delivery.status === "delivered" ? "Livraison terminée." : "En attente de la position du coursier…"}
        </p>
      </div>
    );
  }

  const mapPosition: [number, number] = [position.latitude, position.longitude];

  return (
    <div className="ac-card" style={{ overflow: "hidden", height: 260 }}>
      <MapContainer center={mapPosition} zoom={14} style={{ height: "100%", width: "100%" }} scrollWheelZoom={false}>
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <Marker position={mapPosition}>
          <Popup>Votre coursier est ici</Popup>
        </Marker>
      </MapContainer>
    </div>
  );
}
