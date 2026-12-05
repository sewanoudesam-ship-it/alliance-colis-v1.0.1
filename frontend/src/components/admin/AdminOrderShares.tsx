import { useCallback, useEffect, useState } from "react";
import { adminRevokeOrderShare, listAdminOrderShares, type AdminOrderShare } from "../../services/orderShareService";
import { formatDateShort } from "../../utils/format";

export default function AdminOrderShares() {
  const [shares, setShares] = useState<AdminOrderShare[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (nextOffset = 0, append = false) => {
    setBusy(true); setError(null);
    try {
      const result = await listAdminOrderShares(200, nextOffset);
      if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Accès administrateur requis.");
      const rows = Array.isArray(result.shares) ? result.shares : [];
      setShares((current) => append ? [...current, ...rows] : rows);
      setOffset(nextOffset); setHasMore(rows.length === 200);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Lecture des partages impossible."); }
    finally { setBusy(false); }
  }, []);

  useEffect(() => { const initial = window.setTimeout(() => { void load(); }, 0); const interval = window.setInterval(() => { void load(); }, 30000); return () => { window.clearTimeout(initial); window.clearInterval(interval); }; }, [load]);
  useEffect(() => { const interval = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(interval); }, []);

  async function revoke(row: AdminOrderShare) {
    const reason = window.prompt(`Motif obligatoire de révocation du partage ${row.order_reference} (${row.recipient_email}) :`)?.trim();
    if (!reason) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await adminRevokeOrderShare(row.share_link_id, reason);
      if (!result.ok) throw new Error(typeof result.code === "string" ? result.code : "Révocation refusée.");
      setNotice(`Partage de ${row.recipient_email} révoqué. L’événement est journalisé côté serveur.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Révocation impossible."); }
    finally { setBusy(false); }
  }

  const needle = filter.trim().toLowerCase();
  const visible = shares.filter((row) => !needle || [row.order_reference, row.order_id, row.owner_name, row.recipient_email, row.owner_id].some((value) => value?.toLowerCase().includes(needle)));

  return <section aria-labelledby="admin-order-shares-title">
    <h2 id="admin-order-shares-title" className="ac-section-title">Partages privés de commandes</h2>
    <p className="ac-text-sm">Supervision des liens, destinataires, dates d’expiration, tentatives et révocations. L’interface n’affiche jamais le jeton secret.</p>
    <div className="ac-input-group ac-mt-8"><input className="ac-input" aria-label="Rechercher les partages" placeholder="Référence, commande, propriétaire, destinataire…" value={filter} onChange={(event) => setFilter(event.target.value)} /><button className="ac-btn ac-btn--outline" type="button" disabled={busy} onClick={() => void load()}>Actualiser</button></div>
    {notice && <p className="ac-alert ac-alert--success ac-mt-8" role="status">{notice}</p>}
    {error && <p className="ac-alert ac-alert--danger ac-mt-8" role="alert">{error}</p>}
    {busy && shares.length === 0 && <div className="ac-skeleton ac-mt-8" style={{ height: 100 }} />}
    {!busy && shares.length === 0 && !error && <div className="ac-empty"><div className="ac-empty__title">Aucun partage enregistré</div></div>}
    <div className="ac-list ac-mt-8">{visible.map((row) => <article key={row.share_link_id} className="ac-card ac-card--pad">
      <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}><div><strong>{row.order_reference}</strong><span className="ac-row__meta ac-block">Commande {row.order_id} · {row.owner_name ?? row.owner_id}</span></div><span className={`ac-badge ${row.revoked_at ? "ac-badge--neutral" : new Date(row.expires_at).getTime() > now ? "ac-badge--success" : "ac-badge--warning"}`}>{row.revoked_at ? "Révoqué" : new Date(row.expires_at).getTime() > now ? "Actif" : "Expiré"}</span></div>
      <div className="ac-detail-grid ac-mt-8"><div><span className="ac-detail-label">Destinataire</span><strong>{row.recipient_email} · {row.recipient_email_verified ? "email vérifié" : "non réclamé / non vérifié"}</strong></div><div><span className="ac-detail-label">Créé / expire</span><strong>{formatDateShort(row.created_at)} / {formatDateShort(row.expires_at)}</strong></div><div><span className="ac-detail-label">Accès / dernières visites</span><strong>{row.access_attempts} · {row.last_access_at ? formatDateShort(row.last_access_at) : "aucune visite autorisée"}</strong></div>{row.revoked_at && <div><span className="ac-detail-label">Motif / révocation</span><strong>{row.revoke_reason ?? "Propriétaire"} · {formatDateShort(row.revoked_at)}</strong></div>}</div>
      <details className="ac-mt-8"><summary>Événements récents ({row.recent_events.length})</summary><ul>{row.recent_events.map((event, index) => <li key={`${event.at}-${index}`}>{event.event} · {formatDateShort(event.at)}{event.user_id ? ` · ${event.user_id}` : ""}</li>)}</ul></details>
      {!row.revoked_at && new Date(row.expires_at).getTime() > now && <button type="button" className="ac-btn ac-btn--danger ac-btn--sm ac-mt-8" disabled={busy} onClick={() => void revoke(row)}>Révoquer avec motif</button>}
    </article>)}</div>
    {hasMore && <button type="button" className="ac-btn ac-btn--outline ac-mt-8" disabled={busy} onClick={() => void load(offset + 200, true)}>Charger la suite</button>}
  </section>;
}
