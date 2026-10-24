import { useEffect, useState } from "react";
import { closeAdminReferralCampaign, getAdminReferralOverview, listAdminReferralCampaigns, saveAdminReferralCampaign, type ReferralCampaign, type ReferralOverview } from "../../services/referralService";
import { formatDateShort, formatFCFA } from "../../utils/format";

export default function AdminReferrals() {
  const [campaigns, setCampaigns] = useState<ReferralCampaign[]>([]);
  const [overview, setOverview] = useState<ReferralOverview | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  async function load() {
    setLoading(true); setError(null);
    try { const [items, stats] = await Promise.all([listAdminReferralCampaigns(), getAdminReferralOverview()]); setCampaigns(items); setOverview(stats); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger le programme de parrainage."); }
    finally { setLoading(false); }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, []);
  async function createCampaign() {
    setBusy(true); setError(null); setSuccess(null);
    try { await saveAdminReferralCampaign({ code, name, status: "active" }); setCode(""); setName(""); setSuccess("Campagne active enregistrée."); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible d’enregistrer la campagne."); }
    finally { setBusy(false); }
  }
  async function closeCampaign(campaign: ReferralCampaign) {
    if (!window.confirm(`Clôturer la campagne ${campaign.name} ?`)) return;
    setBusy(true); setError(null); setSuccess(null);
    try { await closeAdminReferralCampaign(campaign.id); setSuccess("Campagne clôturée. Les relations historiques restent consultables."); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de clôturer la campagne."); }
    finally { setBusy(false); }
  }
  return <section><div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Contrôle programme</p><h2 className="ac-section-title">Parrainage</h2><p className="ac-text-sm">Taux serveur fixe de 2 %, plafond de cinq filleuls directs, aucun bonus indirect.</p></div><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
    {error && <div className="ac-alert ac-alert--danger">{error}</div>}{success && <div className="ac-alert ac-alert--success">{success}</div>}
    {overview && <div className="ac-stat-grid ac-mb-8"><div className="ac-stat-card"><div className="ac-stat-card__value">{overview.active_campaigns}/{overview.campaigns}</div><div className="ac-stat-card__label">Campagnes actives</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{overview.active_relationships}</div><div className="ac-stat-card__label">Relations actives</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{formatFCFA(Number(overview.calculated_bonus))}</div><div className="ac-stat-card__label">Bonus calculés</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{overview.open_anomalies}</div><div className="ac-stat-card__label">Anomalies ouvertes</div></div></div>}
    <div className="ac-card ac-card--pad ac-mb-8"><h3 className="ac-section-title">Ouvrir une campagne</h3><div className="ac-form-grid"><label className="ac-field"><span className="ac-label">Code campagne</span><input className="ac-input" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="TERRAIN-2026" /></label><label className="ac-field"><span className="ac-label">Nom public</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Campagne terrain Alliance Colis" /></label></div><button className="ac-btn ac-btn--primary ac-mt-8" type="button" onClick={() => void createCampaign()} disabled={busy || code.trim().length < 4 || name.trim().length < 3}>Créer et activer</button></div>
    <div className="ac-card ac-card--pad"><h3 className="ac-section-title">Campagnes</h3>{loading ? <div className="ac-skeleton" style={{ height: 160 }} /> : <div className="ac-list">{campaigns.length === 0 && <p className="ac-text-sm">Aucune campagne.</p>}{campaigns.map((campaign) => <div className="ac-row" key={campaign.id}><div className="ac-row__main"><strong className="ac-row__title">{campaign.name}</strong><span className="ac-row__meta">{campaign.code} · {formatDateShort(campaign.created_at)} · {campaign.bonus_rate}% · plafond {campaign.max_direct_referrals}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${campaign.status === "active" ? "ac-badge--success" : "ac-badge--neutral"}`}>{campaign.status}</span>{campaign.status === "active" && <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void closeCampaign(campaign)} disabled={busy}>Clôturer</button>}</div></div>)}</div>}</div>
  </section>;
}
