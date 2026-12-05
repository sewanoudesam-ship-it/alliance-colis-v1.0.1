import { useCallback, useEffect, useState } from "react";
import { createOrderShare, listMyOrderShares, revokeOrderShare, type OrderShareLink } from "../../services/orderShareService";

export default function OrderShareManager({ orderId }: { orderId: string }) {
  const [email, setEmail] = useState("");
  const [shares, setShares] = useState<OrderShareLink[]>([]);
  const [createdLink, setCreatedLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const result = await listMyOrderShares(orderId);
    if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Lecture impossible");
    setShares(Array.isArray(result.shares) ? result.shares : []);
  }, [orderId]);

  useEffect(() => { const timer = window.setTimeout(() => { void refresh().catch((cause) => setError(cause instanceof Error ? cause.message : "Partages indisponibles.")); }, 0); return () => window.clearTimeout(timer); }, [refresh]);

  async function create() {
    setBusy(true); setError(null); setMessage(null); setCreatedLink("");
    try {
      const result = await createOrderShare(orderId, email);
      if (!result.ok || typeof result.token !== "string") throw new Error(typeof result.code === "string" ? result.code : "Création impossible.");
      const link = new URL(`/commande-partagee/${result.token}`, window.location.origin).toString();
      setCreatedLink(link);
      setEmail("");
      setMessage(`Lien actif jusqu’au ${new Date(String(result.expires_at)).toLocaleString("fr-FR")}. Seul le compte vérifié associé à l’adresse indiquée peut le consulter.`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de créer le partage.");
    } finally { setBusy(false); }
  }

  async function copyLink() {
    try { await navigator.clipboard.writeText(createdLink); setMessage("Lien copié."); }
    catch { setError("Copie indisponible sur cet appareil. Sélectionnez puis copiez le lien affiché."); }
  }

  async function sendLink() {
    const shareData = { title: "Suivi de commande Alliance Colis", text: "Consultez le suivi de cette commande après connexion avec votre adresse email vérifiée.", url: createdLink };
    if (navigator.share) {
      try { await navigator.share(shareData); } catch { /* partage annulé par l’utilisateur */ }
    } else {
      window.open(`https://wa.me/?text=${encodeURIComponent(`${shareData.text} ${createdLink}`)}`, "_blank", "noopener,noreferrer");
    }
  }

  async function revoke(share: OrderShareLink) {
    if (!window.confirm(`Révoquer définitivement l’accès de ${share.recipient_email} ?`)) return;
    setBusy(true); setError(null);
    try {
      const result = await revokeOrderShare(share.share_link_id);
      if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Révocation impossible.");
      setCreatedLink("");
      setMessage("Partage révoqué. La commande et votre suivi propriétaire ne sont pas modifiés.");
      await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Révocation impossible."); }
    finally { setBusy(false); }
  }

  return <section className="ac-card ac-card--pad ac-mb-8" aria-labelledby="order-share-title">
    <h2 id="order-share-title" className="ac-section-title">Partager le suivi de cette commande</h2>
    <p className="ac-text-sm">Partage privé en lecture seule, limité à un compte dont l’adresse email est vérifiée. Le lien expire après 7 jours et reste révocable. Le destinataire ne peut ni modifier, annuler, payer ni confirmer la réception.</p>
    <div className="ac-input-group ac-mt-8">
      <input className="ac-input" type="email" autoComplete="email" aria-label="Email du destinataire" placeholder="email@exemple.com" value={email} onChange={(event) => setEmail(event.target.value)} disabled={busy} />
      <button type="button" className="ac-btn ac-btn--primary" style={{ width: "auto" }} disabled={busy || !email.trim()} onClick={() => void create()}>{busy ? "Traitement…" : "Créer un lien sécurisé"}</button>
    </div>
    {createdLink && <div className="ac-card ac-card--pad ac-mt-8"><label className="ac-label" htmlFor="order-share-link">Lien — à transmettre uniquement au destinataire</label><input id="order-share-link" className="ac-input" readOnly value={createdLink} onFocus={(event) => event.currentTarget.select()} /><div className="ac-flex ac-gap-8 ac-mt-8 ac-flex-wrap"><button className="ac-btn ac-btn--outline" type="button" onClick={() => void copyLink()}>Copier</button><button className="ac-btn ac-btn--outline" type="button" onClick={() => void sendLink()}>Partager / WhatsApp</button></div></div>}
    {message && <p className="ac-alert ac-alert--success ac-mt-8" role="status">{message}</p>}
    {error && <p className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</p>}
    <h3 className="ac-mt-16">Accès accordés</h3>
    {shares.length === 0 ? <p className="ac-text-sm">Aucun partage enregistré pour cette commande.</p> : <div className="ac-list ac-mt-8">{shares.map((share) => <article className="ac-row" key={share.share_link_id}><div className="ac-row__main"><span className="ac-row__title">{share.recipient_email}</span><span className="ac-row__meta">{share.active ? `Expire le ${new Date(share.expires_at).toLocaleString("fr-FR")}` : share.revoked_at ? `Révoqué le ${new Date(share.revoked_at).toLocaleString("fr-FR")}` : "Expiré"} · {share.access_attempts} accès/tentative(s)</span></div><span className={`ac-badge ${share.active ? "ac-badge--success" : "ac-badge--neutral"}`}>{share.active ? share.email_verified ? "Actif · email vérifié" : "Actif · en attente de réclamation" : share.revoked_at ? "Révoqué" : "Expiré"}</span>{share.active && <button className="ac-btn ac-btn--danger ac-btn--sm" type="button" disabled={busy} onClick={() => void revoke(share)}>Révoquer</button>}</article>)}</div>}
  </section>;
}
