import { useEffect, useMemo, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import { getOrCreateReferralInvite, listActiveReferralCampaigns, listMyReferralBonuses, listMyReferralRelationships, registerReferralByCode, type ReferralBonus, type ReferralCampaign, type ReferralRelationship } from "../../services/referralService";

type Props = { initialCode?: string };
export default function ReferralPanel({ initialCode = "" }: Props) {
  const [campaign, setCampaign] = useState<ReferralCampaign | null>(null);
  const [inviteCode, setInviteCode] = useState("");
  const [codeInput, setCodeInput] = useState(initialCode);
  const [relationships, setRelationships] = useState<ReferralRelationship[]>([]);
  const [bonuses, setBonuses] = useState<ReferralBonus[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const activeRelationships = useMemo(() => relationships.filter((item) => item.status === "active"), [relationships]);
  async function load() {
    setLoading(true); setNotice(null);
    try {
      const [campaigns, links, ledger] = await Promise.all([listActiveReferralCampaigns(), listMyReferralRelationships(), listMyReferralBonuses()]);
      const active = campaigns[0] ?? null;
      setCampaign(active); setRelationships(links); setBonuses(ledger);
      if (active) setInviteCode((await getOrCreateReferralInvite(active.id)).code);
    } catch (error) { setNotice({ type: "danger", text: error instanceof Error ? error.message : "Impossible de charger le parrainage." }); }
    finally { setLoading(false); }
  }
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, []);
  async function copyOrShare() {
    if (!inviteCode) return;
    const url = `${window.location.origin}${window.location.pathname}?ref=${encodeURIComponent(inviteCode)}`;
    try {
      if (navigator.share) await navigator.share({ title: "Alliance Colis", text: `Rejoignez-moi sur Alliance Colis avec le code ${inviteCode}.`, url });
      else { await navigator.clipboard.writeText(url); setNotice({ type: "success", text: "Lien de parrainage copié." }); }
    } catch { setNotice({ type: "success", text: "Votre code est prêt à être partagé." }); }
  }
  async function attachCode() {
    if (!codeInput.trim()) return;
    setBusy(true); setNotice(null);
    try { await registerReferralByCode(codeInput); setCodeInput(""); setNotice({ type: "success", text: "Le parrainage a été enregistré. Le bonus sera calculé sur une commission acquise." }); await load(); }
    catch (error) { setNotice({ type: "danger", text: error instanceof Error ? error.message : "Code non accepté." }); }
    finally { setBusy(false); }
  }
  return <section aria-labelledby="referral-title">
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Programme terrain</p><h1 id="referral-title" className="ac-section-title">Parrainez vos proches</h1><p className="ac-text-sm">Invitez jusqu’à {campaign?.max_direct_referrals ?? 5} proches. Le bonus est de {campaign?.bonus_rate ?? 2}% de la commission acquise, sans chaîne indirecte.</p></div><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
    {notice && <div className={`ac-alert ac-alert--${notice.type}`}>{notice.text}</div>}
    {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : !campaign ? <div className="ac-card ac-card--pad"><h2 className="ac-section-title">Campagne momentanément indisponible</h2><p className="ac-text-sm">L’administration n’a pas encore ouvert de campagne active.</p></div> : <>
      <div className="ac-card ac-card--pad ac-mb-8"><p className="ac-eyebrow">Votre code personnel</p><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}><strong style={{ fontSize: 28, letterSpacing: 2 }}>{inviteCode || "—"}</strong><button className="ac-btn ac-btn--primary" type="button" onClick={() => void copyOrShare()} disabled={!inviteCode}>Partager mon invitation</button></div><p className="ac-text-sm ac-mt-8">Campagne : {campaign.name}. Le code ne révèle aucune donnée personnelle.</p></div>
      <div className="ac-card ac-card--pad ac-mb-8"><h2 className="ac-section-title">Vous avez reçu un code ?</h2><p className="ac-text-sm">Saisissez le code de votre parrain une seule fois sur votre compte.</p><div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}><input className="ac-input" style={{ maxWidth: 260 }} value={codeInput} onChange={(event) => setCodeInput(event.target.value.toUpperCase())} placeholder="AC-XXXXXXXXXX" autoComplete="off" /><button className="ac-btn ac-btn--outline" type="button" onClick={() => void attachCode()} disabled={busy || !codeInput.trim()}>{busy ? "Enregistrement…" : "Activer le code"}</button></div></div>
      <div className="ac-stat-grid ac-mb-8"><div className="ac-stat-card"><div className="ac-stat-card__value">{activeRelationships.length}/{campaign.max_direct_referrals}</div><div className="ac-stat-card__label">Filleuls actifs</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{formatFCFA(bonuses.reduce((sum, item) => sum + Number(item.bonus_amount), 0))}</div><div className="ac-stat-card__label">Bonus calculés</div></div></div>
      <div className="ac-card ac-card--pad"><h2 className="ac-section-title">Historique des bonus</h2>{bonuses.length === 0 ? <p className="ac-text-sm">Aucun bonus calculé pour le moment. Il apparaît après une commission acquise liée à un filleul.</p> : <div className="ac-list">{bonuses.map((bonus) => <div className="ac-row" key={bonus.id}><div className="ac-row__main"><strong className="ac-row__title">{formatFCFA(Number(bonus.bonus_amount))}</strong><span className="ac-row__meta">{formatDateShort(bonus.calculated_at)} · {bonus.status}</span></div><span className="ac-badge ac-badge--success">{Number(bonus.bonus_rate).toFixed(0)}%</span></div>)}</div>}</div>
    </>}
  </section>;
}
