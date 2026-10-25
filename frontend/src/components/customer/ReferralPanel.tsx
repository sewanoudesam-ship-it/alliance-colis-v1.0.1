import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import {
  getOrCreateReferralInvite,
  listActiveReferralCampaigns,
  listMyReferralBonuses,
  listMyReferralRelationships,
  registerReferralByCode,
  updateReferralInviteCode,
  type ReferralBonus,
  type ReferralCampaign,
  type ReferralCampaignWindow,
  type ReferralRelationship,
} from "../../services/referralService";

type Props = {
  initialCode?: string;
  programWindow: ReferralCampaignWindow;
  canRegisterCode: boolean;
};

function formatProgramDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Abidjan",
    dateStyle: "full",
    timeStyle: "short",
  }).format(new Date(value));
}

export default function ReferralPanel({ initialCode = "", programWindow, canRegisterCode }: Props) {
  const [campaign, setCampaign] = useState<ReferralCampaign | null>(null);
  const [inviteCode, setInviteCode] = useState("");
  const [customCode, setCustomCode] = useState("");
  const [codeInput, setCodeInput] = useState(initialCode);
  const [relationships, setRelationships] = useState<ReferralRelationship[]>([]);
  const [bonuses, setBonuses] = useState<ReferralBonus[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const activeRelationships = useMemo(() => relationships.filter((item) => item.status === "active"), [relationships]);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    if (!programWindow.is_open) {
      setCampaign(null);
      setInviteCode("");
      setRelationships([]);
      setBonuses([]);
      setLoading(false);
      return;
    }
    try {
      const [campaigns, links, ledger] = await Promise.all([
        listActiveReferralCampaigns(),
        listMyReferralRelationships(),
        listMyReferralBonuses(),
      ]);
      const active = campaigns.find((item) => item.id === programWindow.campaign_id) ?? null;
      setCampaign(active);
      setRelationships(links);
      setBonuses(ledger);
      const invite = active ? await getOrCreateReferralInvite(active.id) : null;
      setInviteCode(invite?.code ?? "");
      setCustomCode(invite?.code ?? "");
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Impossible de charger le parrainage." });
    } finally {
      setLoading(false);
    }
  }, [programWindow.campaign_id, programWindow.is_open]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function copyOrShare() {
    if (!inviteCode) return;
    const url = `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(inviteCode)}`;
    try {
      if (navigator.share) await navigator.share({ title: "Alliance Colis", text: `Rejoignez-moi sur Alliance Colis avec le code ${inviteCode}.`, url });
      else {
        await navigator.clipboard.writeText(url);
        setNotice({ type: "success", text: "Lien de parrainage copié." });
      }
    } catch {
      setNotice({ type: "success", text: "Votre code est prêt à être partagé." });
    }
  }

  async function attachCode() {
    if (!canRegisterCode || !codeInput.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await registerReferralByCode(codeInput);
      setCodeInput("");
      setNotice({ type: "success", text: "Le parrainage a été enregistré. Le bonus sera calculé sur une commission acquise." });
      await load();
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Code non accepté." });
    } finally {
      setBusy(false);
    }
  }

  async function saveCustomCode() {
    if (!campaign || !customCode.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const invite = await updateReferralInviteCode(campaign.id, customCode);
      setInviteCode(invite.code);
      setCustomCode(invite.code);
      setNotice({ type: "success", text: "Votre code personnel a été modifié." });
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Code personnel non accepté." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="referral-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <p className="ac-eyebrow">Programme terrain</p>
          <h1 id="referral-title" className="ac-section-title">Parrainage et bonus</h1>
          <p className="ac-text-sm">{programWindow.campaign_name} · période en heure d’Abidjan (UTC+00).</p>
        </div>
        {programWindow.is_open && <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>}
      </div>

      {!programWindow.is_open ? (
        <div className="ac-card ac-card--pad" role="status" aria-live="polite">
          <span className="ac-badge ac-badge--neutral">Programme programmé</span>
          <h2 className="ac-section-title ac-mt-8">Le parrainage ouvrira automatiquement</h2>
          <p className="ac-text-sm">Début : {formatProgramDate(programWindow.starts_at)}.</p>
          <p className="ac-text-sm">Fin prévue : {formatProgramDate(programWindow.closes_at)}. Les invitations et l’enregistrement des filleuls seront activés à l’heure de début et bloqués à l’heure de fin.</p>
        </div>
      ) : (
        <>
          <div className="ac-alert ac-alert--success ac-mb-8" role="status">Programme ouvert jusqu’au {formatProgramDate(programWindow.closes_at)}.</div>
          {notice && <div className={`ac-alert ac-alert--${notice.type}`} role={notice.type === "danger" ? "alert" : "status"}>{notice.text}</div>}
          {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : !campaign ? (
            <div className="ac-card ac-card--pad">
              <h2 className="ac-section-title">Campagne momentanément indisponible</h2>
              <p className="ac-text-sm">Le serveur n’a pas confirmé de campagne opérable. Actualisez avant de partager un code.</p>
            </div>
          ) : (
            <>
              <div className="ac-card ac-card--pad ac-mb-8">
                <p className="ac-eyebrow">Votre code personnel</p>
                <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}>
                  <strong style={{ fontSize: 28, letterSpacing: 2 }}>{inviteCode || "—"}</strong>
                  <button className="ac-btn ac-btn--primary" type="button" onClick={() => void copyOrShare()} disabled={!inviteCode}>Partager mon invitation</button>
                </div>
                <div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}>
                  <input
                    className="ac-input"
                    style={{ maxWidth: 260 }}
                    value={customCode}
                    onChange={(event) => setCustomCode(event.target.value)}
                    placeholder="VotrePrénom1234"
                    autoComplete="off"
                    maxLength={64}
                  />
                  <button className="ac-btn ac-btn--outline" type="button" onClick={() => void saveCustomCode()} disabled={busy || !customCode.trim() || customCode === inviteCode}>
                    {busy ? "Enregistrement…" : "Modifier mon code"}
                  </button>
                </div>
                <p className="ac-help-text ac-mt-8">Le code doit commencer par votre prénom et se terminer par 1 à 4 chiffres, par exemple Samson456 ou Jeanne1234.</p>
                <p className="ac-text-sm ac-mt-8">Campagne : {campaign.name}. Le bonus est de {campaign.bonus_rate}% de la commission acquise du client parrainé, sans chaîne indirecte. Le code ne révèle aucune donnée personnelle.</p>
              </div>

              {canRegisterCode && (
                <div className="ac-card ac-card--pad ac-mb-8">
                  <h2 className="ac-section-title">Vous avez reçu un code ?</h2>
                  <p className="ac-text-sm">Un compte client peut enregistrer le code de son parrain une seule fois pendant la campagne.</p>
                  <div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}>
                    <input className="ac-input" style={{ maxWidth: 260 }} value={codeInput} onChange={(event) => setCodeInput(event.target.value.toUpperCase())} placeholder="AC-XXXXXXXXXX" autoComplete="off" />
                    <button className="ac-btn ac-btn--outline" type="button" onClick={() => void attachCode()} disabled={busy || !codeInput.trim()}>{busy ? "Enregistrement…" : "Activer le code"}</button>
                  </div>
                </div>
              )}

              <div className="ac-stat-grid ac-mb-8">
                <div className="ac-stat-card"><div className="ac-stat-card__value">{activeRelationships.length}/{campaign.max_direct_referrals}</div><div className="ac-stat-card__label">Filleuls actifs</div></div>
                <div className="ac-stat-card"><div className="ac-stat-card__value">{formatFCFA(bonuses.reduce((sum, item) => sum + Number(item.bonus_amount), 0))}</div><div className="ac-stat-card__label">Bonus calculés</div></div>
              </div>

              <div className="ac-card ac-card--pad">
                <h2 className="ac-section-title">Historique des bonus</h2>
                {bonuses.length === 0 ? <p className="ac-text-sm">Aucun bonus calculé pour le moment. Il apparaît après une commission acquise liée à un filleul.</p> : (
                  <div className="ac-list">
                    {bonuses.map((bonus) => (
                      <div className="ac-row" key={bonus.id}>
                        <div className="ac-row__main"><strong className="ac-row__title">{formatFCFA(Number(bonus.bonus_amount))}</strong><span className="ac-row__meta">{formatDateShort(bonus.calculated_at)} · {bonus.status}</span></div>
                        <span className="ac-badge ac-badge--success">{Number(bonus.bonus_rate).toFixed(0)}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
