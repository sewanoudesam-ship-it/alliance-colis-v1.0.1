import { useEffect, useState } from "react";
import { activateAdminReferralCampaign, closeAdminReferralCampaign, getAdminReferralOverview, listAdminReferralCampaigns, saveAdminReferralCampaign, type ReferralCampaign, type ReferralOverview } from "../../services/referralService";
import { formatDateShort, formatFCFA } from "../../utils/format";

const ABIDJAN_TIME_ZONE = "Africa/Abidjan";

function datePartsInAbidjan(date: Date) {
  const parts = new Intl.DateTimeFormat("sv-SE", {
    timeZone: ABIDJAN_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date).reduce<Record<string, string>>((result, part) => {
    if (part.type !== "literal") result[part.type] = part.value;
    return result;
  }, {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function abidjanInputToIso(value: string): string | null {
  if (!value) return null;
  // La Côte d’Ivoire est UTC+00 sans changement saisonnier : le suffixe est
  // explicite pour éviter que le fuseau du téléphone de l’administrateur ne
  // décale la fenêtre financière enregistrée en base.
  return `${value}:00+00:00`;
}

function formatAbidjan(value: string | null): string {
  if (!value) return "Sans date";
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: ABIDJAN_TIME_ZONE,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default function AdminReferrals() {
  const [campaigns, setCampaigns] = useState<ReferralCampaign[]>([]);
  const [overview, setOverview] = useState<ReferralOverview | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [startsAt, setStartsAt] = useState(() => datePartsInAbidjan(new Date(Date.now() + 5 * 60_000)));
  const [closesAt, setClosesAt] = useState("");
  const [nowMs, setNowMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const [items, stats] = await Promise.all([listAdminReferralCampaigns(), getAdminReferralOverview()]);
      setCampaigns(items);
      setOverview(stats);
      setNowMs(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger le programme de parrainage.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  async function createCampaign() {
    if (!startsAt || !closesAt) {
      setError("Les dates de début et de fin sont obligatoires.");
      return;
    }
    if (closesAt <= startsAt) {
      setError("La fin de campagne doit être strictement postérieure au début.");
      return;
    }
    const startsAtIso = abidjanInputToIso(startsAt);
    if (!startsAtIso || new Date(startsAtIso).getTime() <= Date.now()) {
      setError("Le début doit être futur pour laisser le temps d’activer la campagne.");
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await saveAdminReferralCampaign({
        code,
        name,
        status: "draft",
        startsAt: startsAtIso,
        closesAt: abidjanInputToIso(closesAt),
      });
      setCode("");
      setName("");
      setStartsAt(datePartsInAbidjan(new Date(Date.now() + 5 * 60_000)));
      setClosesAt("");
      setSuccess("Brouillon enregistré. Après activation, vendeurs et coursiers verront le programme programmé ; les opérations s’ouvriront au début et disparaîtront automatiquement à l’heure de fin.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d’enregistrer la campagne.");
    } finally {
      setBusy(false);
    }
  }

  async function activateCampaign(campaign: ReferralCampaign) {
    if (!campaign.starts_at || new Date(campaign.starts_at).getTime() <= nowMs) {
      setError("Cette campagne ne peut plus être activée : sa date de début est passée.");
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await activateAdminReferralCampaign(campaign.id);
      setSuccess("Campagne activée. Le serveur la rendra visible à sa date de début.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible d’activer la campagne.");
    } finally {
      setBusy(false);
    }
  }

  async function closeCampaign(campaign: ReferralCampaign) {
    const action = campaign.status === "draft" ? "archiver" : "désactiver";
    if (!window.confirm(`${action[0].toUpperCase()}${action.slice(1)} la campagne « ${campaign.name} » ? Les historiques financiers seront conservés.`)) return;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await closeAdminReferralCampaign(campaign.id);
      setSuccess(campaign.status === "draft" ? "Brouillon archivé." : "Campagne désactivée. Elle est retirée de la visibilité opérationnelle.");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de désactiver la campagne.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <p className="ac-eyebrow">Contrôle financier serveur</p>
          <h2 className="ac-section-title">Parrainage</h2>
          <p className="ac-text-sm">Taux serveur fixe de 2 %, plafond de cinq filleuls directs, aucun bonus indirect.</p>
        </div>
        <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>
      </div>

      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {success && <div className="ac-alert ac-alert--success" role="status">{success}</div>}

      {overview && (
        <div className="ac-stat-grid ac-mb-8">
          <div className="ac-stat-card"><div className="ac-stat-card__value">{overview.active_campaigns}/{overview.campaigns}</div><div className="ac-stat-card__label">Campagnes ouvertes maintenant</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{overview.active_relationships}</div><div className="ac-stat-card__label">Relations actives</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{formatFCFA(Number(overview.calculated_bonus))}</div><div className="ac-stat-card__label">Bonus calculés</div></div>
          <div className="ac-stat-card"><div className="ac-stat-card__value">{overview.open_anomalies}</div><div className="ac-stat-card__label">Anomalies ouvertes</div></div>
        </div>
      )}

      <div className="ac-card ac-card--pad ac-mb-8">
        <h3 className="ac-section-title">Créer une campagne unique</h3>
          <p className="ac-text-sm ac-mb-8">La création produit d’abord un brouillon. Les dates sont enregistrées en heure d’Abidjan (UTC+00). Après activation, vendeurs et coursiers voient la programmation ; le serveur autorise les opérations uniquement dans cette fenêtre et l’interface se retire à la fin exacte.</p>
        <div className="ac-form-grid">
          <label className="ac-field"><span className="ac-label">Code campagne</span><input className="ac-input" value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="TERRAIN-2026" /></label>
          <label className="ac-field"><span className="ac-label">Nom public</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Campagne terrain Alliance Colis" /></label>
          <label className="ac-field"><span className="ac-label">Début — Abidjan (UTC+00)</span><input className="ac-input" type="datetime-local" step="60" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} required /></label>
          <label className="ac-field"><span className="ac-label">Fin — Abidjan (UTC+00), obligatoire</span><input className="ac-input" type="datetime-local" step="60" value={closesAt} min={startsAt} onChange={(event) => setClosesAt(event.target.value)} required /></label>
        </div>
        <button className="ac-btn ac-btn--primary ac-mt-8" type="button" onClick={() => void createCampaign()} disabled={busy || code.trim().length < 4 || name.trim().length < 3 || !startsAt || !closesAt || closesAt <= startsAt}>
          {busy ? "Enregistrement…" : "Créer le brouillon"}
        </button>
      </div>

      <div className="ac-card ac-card--pad">
        <h3 className="ac-section-title">Campagnes enregistrées</h3>
        {loading ? <div className="ac-skeleton" style={{ height: 160 }} /> : (
          <div className="ac-list">
            {campaigns.length === 0 && <p className="ac-text-sm">Aucune campagne.</p>}
            {campaigns.map((campaign) => (
              <div className="ac-row" key={campaign.id}>
                <div className="ac-row__main">
                  <strong className="ac-row__title">{campaign.name}</strong>
                  <span className="ac-row__meta">{campaign.code} · créée le {formatDateShort(campaign.created_at)} · {campaign.bonus_rate}% · plafond {campaign.max_direct_referrals}</span>
                  <span className="ac-row__meta">Ouverture : {formatAbidjan(campaign.starts_at)} · fermeture : {formatAbidjan(campaign.closes_at)}</span>
                </div>
                <div className="ac-flex ac-gap-8 ac-items-center">
                  <span className={`ac-badge ${campaign.status === "active" && campaign.closes_at && new Date(campaign.closes_at).getTime() > nowMs ? "ac-badge--success" : "ac-badge--neutral"}`}>{campaign.status === "active" && campaign.closes_at && new Date(campaign.closes_at).getTime() <= nowMs ? "terminée automatiquement" : campaign.status}</span>
                  {campaign.status === "draft" && campaign.starts_at && new Date(campaign.starts_at).getTime() > nowMs && <button className="ac-btn ac-btn--primary ac-btn--sm" type="button" onClick={() => void activateCampaign(campaign)} disabled={busy}>Activer</button>}
                  {campaign.status === "draft" && campaign.starts_at && new Date(campaign.starts_at).getTime() <= nowMs && <span className="ac-badge ac-badge--warning">Date dépassée</span>}
                  {(campaign.status === "draft" || campaign.status === "active") && <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void closeCampaign(campaign)} disabled={busy}>{campaign.status === "draft" || (campaign.closes_at && new Date(campaign.closes_at).getTime() <= nowMs) ? "Archiver" : "Désactiver"}</button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
