import { useCallback, useEffect, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import { loadReferralAdminSnapshot, type ReferralAdminSnapshot } from "../../services/referralAdminService";

function shortId(value: string | null | undefined) { return value ? `#${value.slice(0, 8).toUpperCase()}` : "—"; }
function dateLabel(value: string | null | undefined) { return value ? formatDateShort(value) : "—"; }
function count<T>(data: { available: boolean; total: number | null; items: T[] }) { return data.available ? data.total ?? data.items.length : "—"; }
function statusClass(status: string) { return ["active", "released", "resolved", "recovered"].includes(status) ? "ac-badge--success" : ["open", "pending", "held", "under_review"].includes(status) ? "ac-badge--warning" : "ac-badge--neutral"; }

export default function AdminReferrals() {
  const [snapshot, setSnapshot] = useState<ReferralAdminSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => { setLoading(true); setError(null); try { setSnapshot(await loadReferralAdminSnapshot()); } catch { setError("Impossible de charger les données de parrainage pour le moment."); } finally { setLoading(false); } }, []);
  useEffect(() => {
    const task = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(task);
  }, [load]);
  const unavailable = snapshot ? Object.values(snapshot).filter((item) => !item.available).length : 0;
  return <section aria-labelledby="admin-referral-title">
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Vue d’ensemble</p><h2 id="admin-referral-title" className="ac-section-title">Parrainage Alliance Colis</h2><p className="ac-text-sm">Activité du programme et informations des comptes concernés.</p></div><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
    {error && <div className="ac-alert ac-alert--danger" role="alert">{error}<button className="ac-btn ac-btn--outline ac-btn--sm" style={{ marginLeft: 12 }} type="button" onClick={() => void load()}>Réessayer</button></div>}
    {snapshot && unavailable > 0 && <div className="ac-alert ac-alert--info">Certaines informations ne sont pas disponibles pour cet espace.</div>}
    {loading ? <div className="ac-skeleton" style={{ height: 200 }} /> : snapshot && <>
      <div className="ac-stat-grid ac-mb-8"><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.members)}</div><div className="ac-stat-card__label">Codes membres</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.network)}</div><div className="ac-stat-card__label">Relations de parrainage</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.ledger)}</div><div className="ac-stat-card__label">Écritures financières</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{count(snapshot.anomalies)}</div><div className="ac-stat-card__label">Anomalies à examiner</div></div></div>
      <div className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Membres et réseau</h3><p className="ac-text-sm">Membres : {count(snapshot.members)} · relations : {count(snapshot.network)}.</p>{snapshot.members.available && snapshot.members.items.length > 0 && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Code</th><th>Utilisateur</th><th>Rôles</th><th>Statut</th><th>Créé le</th></tr></thead><tbody>{snapshot.members.items.slice(0, 20).map((member) => <tr key={member.id}><td><strong>{member.code}</strong></td><td>{member.profile?.full_name ?? shortId(member.user_id)}</td><td>{member.profile?.roles?.join(", ") ?? "—"}</td><td>{member.profile ? member.profile.is_active ? "Actif" : "Inactif" : "Non disponible"}</td><td>{dateLabel(member.created_at)}</td></tr>)}</tbody></table></div>}</div>
      <div className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Activité et portefeuilles</h3><p className="ac-text-sm">Écritures : {count(snapshot.ledger)} · demandes : {count(snapshot.releaseQueue)} · portefeuilles : {count(snapshot.wallets)} · mouvements : {count(snapshot.walletTransactions)}.</p>{snapshot.ledger.available && snapshot.ledger.items.length > 0 && <div className="ac-table-wrap ac-mt-8"><table className="ac-table"><thead><tr><th>Source</th><th>Niveau</th><th>Catégorie</th><th>Montant</th><th>Statut</th></tr></thead><tbody>{snapshot.ledger.items.slice(0, 20).map((row) => <tr key={row.id}><td>{row.source_type} · {shortId(row.source_id)}</td><td>{row.referral_level}</td><td>{row.category}</td><td>{formatFCFA(Number(row.calculated_amount))}</td><td><span className={`ac-badge ${statusClass(row.calculation_status)}`}>{row.calculation_status}</span></td></tr>)}</tbody></table></div>}</div>
      <div className="ac-card ac-card--pad"><h3 className="ac-section-title">Suivi et historique</h3><p className="ac-text-sm">Anomalies : {count(snapshot.anomalies)} · créances : {count(snapshot.receivables)} · campagnes archivées : {count(snapshot.archive)}.</p></div>
    </>}
  </section>;
}
