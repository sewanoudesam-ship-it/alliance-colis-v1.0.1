import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { getOrderShareTracking, type SharedOrderTracking } from "../../services/orderShareService";
import MapboxRouteMap from "../shared/MapboxRouteMap";
import DeliveryProgressTimeline from "../tracking/DeliveryProgressTimeline";

const ORDER_LABELS: Record<string, string> = { payment_pending: "Paiement en attente", pending: "Commande enregistrée", processing: "En préparation", ready: "Prête", delivery_pending: "En attente de livraison", in_delivery: "En cours de livraison", delivered: "Livrée", cancelled: "Annulée" };
const DELIVERY_LABELS: Record<string, string> = { waiting: "En recherche d’un coursier", assigned: "Coursier affecté", accepted: "Course acceptée", picked_up: "Colis récupéré", in_progress: "En cours de livraison", delivered: "Livraison terminée", cancelled: "Course annulée" };
const PAYMENT_LABELS: Record<string, string> = { paid: "Paiement confirmé", pending: "Paiement en attente", processing: "Paiement en cours", failed: "Tentative échouée", cancelled: "Paiement annulé", refunded: "Remboursé", reconciliation_pending: "Vérification du paiement en cours" };
const FRESH_MS = 120_000;

function traveledGeometry(fullGeometry: GeoJSON.Geometry | null, latitude: number, longitude: number): GeoJSON.Geometry | null {
  if (!fullGeometry) return null;
  const coordinates = fullGeometry.type === "LineString" ? fullGeometry.coordinates : fullGeometry.type === "MultiLineString" ? fullGeometry.coordinates.flat() : [];
  if (coordinates.length < 2) return null;
  let nearest = 0;
  let distance = Number.POSITIVE_INFINITY;
  coordinates.forEach(([lng, lat], index) => {
    const nextDistance = (lng - longitude) ** 2 + (lat - latitude) ** 2;
    if (nextDistance < distance) { nearest = index; distance = nextDistance; }
  });
  return { type: "LineString", coordinates: [...coordinates.slice(0, nearest + 1), [longitude, latitude] as [number, number]] };
}

export default function PublicOrderSharePage({ token, userId }: { token: string; userId?: string }) {
  const [tracking, setTracking] = useState<SharedOrderTracking | null>(null);
  const [shareId, setShareId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [clock, setClock] = useState(() => Date.now());

  const refresh = useCallback(async () => {
    const result = await getOrderShareTracking(token);
    if (!result.ok || !result.tracking) {
      setTracking(null); setShareId(null);
      setError("Ce partage n’est pas accessible. Vérifiez que vous êtes connecté au compte destinataire autorisé et que le lien n’a pas expiré ou été révoqué.");
      return false;
    }
    setTracking(result.tracking); setShareId(result.tracking.share_link_id); setError(null);
    return true;
  }, [token]);

  useEffect(() => {
    let disposed = false;
    const timer = window.setTimeout(() => { void (async () => {
      setLoading(true); setError(null);
      await refresh();
      if (!disposed) setLoading(false);
    })().catch(() => { if (!disposed) { setError("Le service de suivi est momentanément indisponible."); setLoading(false); } }); }, 0);
    return () => { disposed = true; window.clearTimeout(timer); };
  }, [token, refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!shareId || !userId) return undefined;
    const channel = supabase.channel(`shared-order-tracking-${shareId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "order_share_tracking", filter: `share_link_id=eq.${shareId}` }, () => { void refresh(); })
      .subscribe();
    const timer = window.setInterval(() => { void refresh(); }, 15000);
    return () => { window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [shareId, userId, refresh]);

  const gpsFresh = Boolean(tracking?.courier_last_seen_at && clock - Date.parse(tracking.courier_last_seen_at) <= FRESH_MS && clock - Date.parse(tracking.courier_last_seen_at) >= -5000);
  const hasGps = typeof tracking?.courier_lat === "number" && typeof tracking?.courier_lng === "number" && Number.isFinite(tracking.courier_lat) && Number.isFinite(tracking.courier_lng);

  return <main className="ac-main" style={{ maxWidth: 1180, margin: "0 auto", width: "100%" }}>
    <header className="ac-card ac-card--pad ac-mb-8"><span className="ac-eyebrow">Alliance Colis · Lien sécurisé</span><h1 className="ac-page-title">Suivi de course partagé</h1><p className="ac-text-sm">Ce lien donne uniquement accès au suivi en lecture seule. Aucun paiement, modification, annulation ou confirmation de réception n’est possible depuis cette page.</p></header>
    {loading ? <div className="ac-card ac-card--pad" role="status">Chargement du suivi…</div>
      : error ? <section className="ac-card ac-card--pad"><p className="ac-alert ac-alert--danger" role="alert">{error}</p><button type="button" className="ac-btn ac-btn--outline" onClick={() => void refresh()}>Réessayer</button></section>
      : tracking && <>
        <section className="ac-card ac-card--pad ac-mb-8"><div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}><div><span className="ac-eyebrow">Commande</span><h2>{tracking.order_reference}</h2></div><span className="ac-badge ac-badge--brand">{ORDER_LABELS[tracking.order_status] ?? tracking.order_status}</span></div>
          <p className="ac-help-text">Mise à jour {new Date(tracking.updated_at).toLocaleTimeString("fr-FR")}</p>
          {tracking.payment_status && <p className="ac-text-sm">Paiement : <strong>{PAYMENT_LABELS[tracking.payment_status] ?? tracking.payment_status}</strong></p>}
          {tracking.items.length > 0 && <div className="ac-list ac-mt-8">{tracking.items.map((item, index) => <div className="ac-row" key={`${item.name}-${index}`}><span>{item.name}</span><span>× {item.quantity}</span></div>)}</div>}
          {tracking.delivery_status && <div className="ac-card ac-card--pad ac-mt-8"><h3>Livraison · {DELIVERY_LABELS[tracking.delivery_status] ?? tracking.delivery_status}</h3><p className="ac-text-sm">Destination : {tracking.delivery_address ?? "Non renseignée"}</p>
            {tracking.courier_name && <div className="ac-flex ac-items-center ac-gap-8 ac-mt-8">{tracking.courier_avatar_url && <img src={tracking.courier_avatar_url} alt="" width={42} height={42} style={{ borderRadius: "50%", objectFit: "cover" }} />}<div><strong>{tracking.courier_name}</strong>{tracking.courier_phone && <div><a href={`tel:${tracking.courier_phone}`}>Appeler le coursier</a></div>}</div></div>}
            {tracking.remaining_route_distance_m != null && tracking.remaining_route_duration_seconds != null && <p className="ac-text-sm ac-mt-8">Distance restante : <strong>{tracking.remaining_route_distance_m >= 1000 ? `${(tracking.remaining_route_distance_m / 1000).toFixed(1)} km` : `${tracking.remaining_route_distance_m} m`}</strong> · Durée estimée : <strong>{Math.max(1, Math.round(tracking.remaining_route_duration_seconds / 60))} min</strong></p>}
          </div>}
          {!tracking.delivery_status && <p className="ac-alert ac-alert--info ac-mt-8">La commande est enregistrée. Le suivi de livraison apparaîtra dès qu’une livraison sera créée.</p>}
        </section>
        {hasGps && <section className="ac-card ac-card--pad ac-mb-8"><p className="ac-text-sm" role="status">{gpsFresh ? `Position GPS actualisée à ${new Date(tracking.courier_last_seen_at!).toLocaleTimeString("fr-FR")}. Le coursier affecté est visible en direct.` : "Dernière position GPS ancienne — elle n’est pas présentée comme actuelle."}</p><div className="ac-flex ac-gap-8 ac-mb-8" style={{ flexWrap: "wrap" }}><span className="ac-badge" style={{ background: "#fde2df", color: "#b42318" }}>Rouge : trajet parcouru</span><span className="ac-badge" style={{ background: "#dcfce7", color: "#15803d" }}>Vert : trajet restant</span></div><MapboxRouteMap courier={{ latitude: tracking.courier_lat!, longitude: tracking.courier_lng!, label: gpsFresh ? "Position actualisée du coursier" : "Dernière position connue — ancienne", color: gpsFresh ? "#1f6feb" : "#d97706" }} geometry={gpsFresh ? tracking.remaining_route_geometry : null} traveledGeometry={gpsFresh ? traveledGeometry(tracking.route_geometry, tracking.courier_lat!, tracking.courier_lng!) : null} height={520} /><DeliveryProgressTimeline deliveryMode={tracking.delivery_mode} deliveryStatus={tracking.delivery_status ?? "waiting"} courierName={tracking.courier_name} courierAvatarUrl={tracking.courier_avatar_url} courierPhone={tracking.courier_phone} remainingDistance={tracking.remaining_route_distance_m == null ? null : tracking.remaining_route_distance_m >= 1000 ? `${(tracking.remaining_route_distance_m / 1000).toFixed(1)} km` : `${tracking.remaining_route_distance_m} m`} remainingDuration={tracking.remaining_route_duration_seconds == null ? null : `${Math.max(1, Math.round(tracking.remaining_route_duration_seconds / 60))} min`} /></section>}
        {!hasGps && tracking.delivery_status && !["delivered", "cancelled"].includes(tracking.delivery_status) && <p className="ac-alert ac-alert--info">La position GPS du coursier n’est pas actuellement disponible. Le suivi continue automatiquement.</p>}
        {tracking.delivery_status === "delivered" && <p className="ac-alert ac-alert--success">Livraison terminée. La localisation du coursier n’est plus partagée.</p>}
      </>}
    <footer className="ac-help-text ac-text-center ac-mt-16">Ce partage n’autorise aucune action de paiement, d’annulation, de modification ou de confirmation de réception.</footer>
  </main>;
}
