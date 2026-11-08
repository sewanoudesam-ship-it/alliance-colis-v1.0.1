import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { confirmLocation, resolveLocation, reverseGeocodeDeliveryLocation } from "../../services/orderService";

type Props = {
  latitude: number;
  longitude: number;
  disabled?: boolean;
  purpose?: "customer_delivery" | "pickup" | "dropoff";
  onChange: (latitude: number, longitude: number, metadata?: { resolutionId: string; address?: string; source: "manual_confirmation" }) => void;
};

type Point = { x: number; y: number };
const ZOOM = 16;
const WORLD_SIZE = 512 * 2 ** ZOOM;
const MAP_HEIGHT = 280;

function clampLatitude(value: number): number {
  return Math.max(-85.0511, Math.min(85.0511, value));
}

function projectLatitude(latitude: number): number {
  const radians = clampLatitude(latitude) * Math.PI / 180;
  return (1 - Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) / 2;
}

function unprojectLatitude(worldY: number): number {
  const value = Math.PI * (1 - 2 * worldY);
  return 180 / Math.PI * Math.atan(Math.sinh(value));
}

function offsetToCoordinates(latitude: number, longitude: number, offset: Point) {
  const centerX = (longitude + 180) / 360;
  const centerY = projectLatitude(latitude);
  const nextX = centerX + offset.x / WORLD_SIZE;
  const nextY = centerY + offset.y / WORLD_SIZE;
  const nextLongitude = ((nextX * 360 + 540) % 360) - 180;
  return {
    latitude: clampLatitude(unprojectLatitude(nextY)),
    longitude: nextLongitude,
  };
}

function pointerPosition(event: React.PointerEvent<HTMLDivElement>, element: HTMLDivElement): Point {
  const bounds = element.getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

/** Carte Mapbox proxifiée par le serveur : aucune clé cartographique n'est exposée au navigateur. */
export default function DeliveryLocationMap({ latitude, longitude, disabled = false, purpose = "customer_delivery", onChange }: Props) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [dragPoint, setDragPoint] = useState<Point | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const dragStart = useRef<Point | null>(null);
  const hasMoved = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const resetStateTimer = window.setTimeout(() => {
      if (!cancelled) {
        setError(null);
        setImageUrl(null);
      }
    }, 0);
    void supabase.functions.invoke("render-location-map", {
      body: { latitude, longitude, zoom: ZOOM },
    }).then(({ data, error: invokeError }) => {
      if (cancelled) return;
      if (invokeError || !(data instanceof Blob)) {
        setError("La carte n’a pas pu être chargée. Vous pouvez toujours vérifier l’adresse et confirmer le point.");
        return;
      }
      objectUrl = URL.createObjectURL(data);
      setImageUrl(objectUrl);
    }).catch(() => {
      if (!cancelled) setError("La carte n’a pas pu être chargée. Réessayez dans quelques secondes.");
    });
    return () => {
      cancelled = true;
      window.clearTimeout(resetStateTimer);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [latitude, longitude]);

  async function confirmPoint(nextLatitude: number, nextLongitude: number) {
    setConfirming(true);
    setError(null);
    const resolution = await resolveLocation({ purpose, source: "manual_pin", latitude: nextLatitude, longitude: nextLongitude });
    if (!resolution.success || !resolution.resolutionId) {
      setConfirming(false);
      setError(resolution.error ?? "Le serveur n’a pas pu préparer ce point GPS.");
      return;
    }
    const confirmed = await confirmLocation({ resolutionId: resolution.resolutionId, latitude: nextLatitude, longitude: nextLongitude, method: "manual_pin" });
    if (!confirmed.success || !confirmed.location) {
      setConfirming(false);
      setError(confirmed.error ?? "Le serveur a refusé la confirmation de ce point GPS.");
      return;
    }
    const reverse = await reverseGeocodeDeliveryLocation(nextLatitude, nextLongitude);
    setConfirming(false);
    onChange(nextLatitude, nextLongitude, {
      resolutionId: confirmed.location.resolutionId,
      address: reverse.success ? reverse.address : undefined,
      source: "manual_confirmation",
    });
  }

  function finishMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!mapRef.current || !dragStart.current || disabled || confirming) return;
    const current = pointerPosition(event, mapRef.current);
    const bounds = mapRef.current.getBoundingClientRect();
    const offset = {
      x: current.x - bounds.width / 2,
      y: current.y - bounds.height / 2,
    };
    const next = offsetToCoordinates(latitude, longitude, offset);
    dragStart.current = null;
    setDragPoint(null);
    if (hasMoved.current) void confirmPoint(Number(next.latitude.toFixed(7)), Number(next.longitude.toFixed(7)));
    hasMoved.current = false;
  }

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (disabled || confirming || !mapRef.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = pointerPosition(event, mapRef.current);
    hasMoved.current = false;
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart.current || !mapRef.current || disabled || confirming) return;
    const point = pointerPosition(event, mapRef.current);
    const start = dragStart.current;
    if (Math.abs(point.x - start.x) + Math.abs(point.y - start.y) > 4) hasMoved.current = true;
    setDragPoint(point);
  }

  function handlePointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (!dragStart.current || confirming) return;
    if (!hasMoved.current && mapRef.current) {
      const point = pointerPosition(event, mapRef.current);
      const bounds = mapRef.current.getBoundingClientRect();
      const next = offsetToCoordinates(latitude, longitude, {
        x: point.x - bounds.width / 2,
        y: point.y - bounds.height / 2,
      });
      void confirmPoint(Number(next.latitude.toFixed(7)), Number(next.longitude.toFixed(7)));
      dragStart.current = null;
      return;
    }
    finishMove(event);
  }

  const pinStyle = dragPoint
    ? { left: dragPoint.x, top: dragPoint.y }
    : { left: "50%", top: "50%" };

  return (
    <section className="ac-mt-8" aria-label="Carte Mapbox de confirmation du point GPS">
      <p className="ac-help-text">Déplacez le repère rouge ou touchez la carte pour corriger précisément le point de livraison.</p>
      <div
        ref={mapRef}
        className="ac-card"
        style={{ overflow: "hidden", height: MAP_HEIGHT, position: "relative", background: "#e8edf2", touchAction: disabled || confirming ? "auto" : "none", cursor: disabled || confirming ? "default" : "crosshair" }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={(event) => { dragStart.current = null; setDragPoint(null); event.currentTarget.releasePointerCapture?.(event.pointerId); }}
      >
        {imageUrl && <img src={imageUrl} alt="Carte Mapbox de la position de livraison" style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", userSelect: "none", pointerEvents: "none" }} draggable={false} />}
        <div aria-hidden="true" style={{ position: "absolute", transform: "translate(-50%, -100%)", ...pinStyle, width: 30, height: 38, pointerEvents: "none", filter: "drop-shadow(0 2px 3px rgba(0,0,0,.35))" }}>
          <div style={{ width: 26, height: 26, margin: "0 auto", borderRadius: "50% 50% 50% 0", transform: "rotate(-45deg)", background: "#e63946", border: "3px solid #fff" }} />
          <div style={{ width: 4, height: 4, borderRadius: "50%", background: "#fff", position: "absolute", top: 11, left: 13 }} />
        </div>
        {!imageUrl && !error && <div role="status" style={{ position: "absolute", inset: 0, display: "grid", placeItems: "center" }}>Chargement de la carte…</div>}
        {error && <div role="alert" style={{ position: "absolute", inset: 12, display: "grid", placeItems: "center", textAlign: "center", background: "rgba(255,255,255,.9)", borderRadius: 8 }}>{error}</div>}
        {confirming && <div role="status" style={{ position: "absolute", left: 12, right: 12, bottom: 12, padding: "8px 10px", textAlign: "center", background: "rgba(17,24,39,.86)", color: "#fff", borderRadius: 8 }}>Validation serveur du point et recherche de l’adresse…</div>}
      </div>
    </section>
  );
}
