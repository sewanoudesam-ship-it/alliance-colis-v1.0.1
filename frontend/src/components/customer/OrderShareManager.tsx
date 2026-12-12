import { useCallback, useEffect, useState } from "react";
import { createDeliveryRequestShare, createOrderShare, listMyDeliveryRequestShares, listMyOrderShares, revokeOrderShare, type OrderShareLink } from "../../services/orderShareService";

const PUBLIC_APP_ORIGIN = "https://alliancecolis.com";

type Props = {
  orderId?: string;
  deliveryRequestId?: string;
  isDeliveryCompleted?: boolean;
  serviceLabel?: string;
};

export default function OrderShareManager({ orderId, deliveryRequestId, isDeliveryCompleted = false, serviceLabel = "commande" }: Props) {
  const [shares, setShares] = useState<OrderShareLink[]>([]);
  const [createdLink, setCreatedLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const targetId = orderId ?? deliveryRequestId;
  const isRequest = !orderId && Boolean(deliveryRequestId);

  const refresh = useCallback(async () => {
    if (!targetId) return;
    const result = isRequest ? await listMyDeliveryRequestShares(targetId) : await listMyOrderShares(targetId);
    if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Lecture impossible");
    setShares(Array.isArray(result.shares) ? result.shares : []);
  }, [isRequest, targetId]);

  useEffect(() => { const timer = window.setTimeout(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Partages indisponibles.")); }, 0); return () => window.clearTimeout(timer); }, [refresh]);

  async function create() {
    if (!targetId) return;
    setBusy(true); setError(null); setMessage(null); setCreatedLink("");
    try {
      const result = isRequest ? await createDeliveryRequestShare(targetId) : await createOrderShare(targetId);
      if (!result.ok || typeof result.token !== "string") throw new Error(typeof result.code === "string" ? result.code : "Création impossible.");
      const reference = targetId.slice(0, 4).toUpperCase();
      // La référence rend le lien identifiable ; le code opaque reste indispensable
      // pour empêcher qu’un identifiant de livraison devinable donne accès au suivi.
      const link = new URL(`/commande-partagee/${reference}--${result.token}`, PUBLIC_APP_ORIGIN).toString();
      setCreatedLink(link);
      setMessage(`Lien sécurisé actif jusqu’au ${new Date(String(result.expires_at)).toLocaleString("fr-FR")}.`);
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de créer le partage."); }
    finally { setBusy(false); }
  }

  async function sendLink() {
    const shareData = { title: "Suivi Alliance Colis", text: `Consultez le suivi de cette ${serviceLabel} après connexion avec votre adresse email vérifiée.`, url: createdLink };
    if (navigator.share) { try { await navigator.share(shareData); } catch { /* annulé */ } }
    else window.open(`https://wa.me/?text=${encodeURIComponent(`${shareData.text} ${createdLink}`)}`, "_blank", "noopener,noreferrer");
  }

  async function revoke(share: OrderShareLink) {
    if (!window.confirm("Révoquer définitivement cet accès ?")) return;
    setBusy(true); setError(null);
    try { const result = await revokeOrderShare(share.share_link_id); if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Révocation impossible."); setCreatedLink(""); setMessage("Partage révoqué. Le suivi propriétaire n’est pas modifié."); await refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Révocation impossible."); }
    finally { setBusy(false); }
  }

  if (!targetId || isDeliveryCompleted) return null;

  return <section className="ac-card ac-card--pad ac-mb-8" aria-labelledby="order-share-title">
    <h2 id="order-share-title" className="ac-section-title">Point de partage du suivi</h2>
    <p className="ac-text-sm">Générez un lien sécurisé en lecture seule. Il expire après 7 jours et s’arrête automatiquement dès que la livraison est confirmée.</p>
    <button type="button" className="ac-btn ac-btn--primary ac-mt-8" disabled={busy} onClick={() => void create()}>{busy ? "Génération…" : "Générer le lien de suivi"}</button>
    {createdLink && <div className="ac-card ac-card--pad ac-mt-8"><label className="ac-label" htmlFor="order-share-link">Lien de suivi sécurisé</label><input id="order-share-link" className="ac-input" readOnly value={createdLink} onFocus={(event) => event.currentTarget.select()} /><button className="ac-text-link ac-mt-8" type="button" onClick={() => void sendLink()}>Transmettre le lien</button></div>}
    {message && <p className="ac-alert ac-alert--success ac-mt-8" role="status">{message}</p>}
    {error && <p className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</p>}
    <h3 className="ac-mt-16">Accès accordés</h3>
    {shares.length === 0 ? <p className="ac-text-sm">Aucun partage enregistré pour cette {serviceLabel}.</p> : <div className="ac-list ac-mt-8">{shares.map((share) => <article className="ac-row" key={share.share_link_id}><div className="ac-row__main"><span className="ac-row__title">Lien de suivi sécurisé</span><span className="ac-row__meta">{share.active ? `Expire le ${new Date(share.expires_at).toLocaleString("fr-FR")}` : share.revoked_at ? `Révoqué le ${new Date(share.revoked_at).toLocaleString("fr-FR")}` : "Expiré"} · {share.access_attempts} accès/tentative(s)</span></div><span className={`ac-badge ${share.active ? "ac-badge--success" : "ac-badge--neutral"}`}>{share.active ? "Actif" : share.revoked_at ? "Révoqué" : "Expiré"}</span>{share.active && <button className="ac-btn ac-btn--danger ac-btn--sm" type="button" disabled={busy} onClick={() => void revoke(share)}>Révoquer</button>}</article>)}</div>}
  </section>;
}
