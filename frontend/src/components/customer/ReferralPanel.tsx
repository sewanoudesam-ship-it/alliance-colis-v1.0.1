import { useCallback, useEffect, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import { attachPermanentReferralCode, getMyPermanentReferralChain, getOrCreatePermanentReferralCode, listMyPermanentReferrals, type PermanentReferralChain, type PermanentReferralNetworkRow } from "../../services/referralNetworkService";
import { getMyReferralWallet, type ReferralWallet } from "../../services/referralWalletService";

type Props = { userId: string; initialCode?: string; canAttachCode: boolean };
type Notice = { type: "success" | "danger"; text: string } | null;
const PUBLIC_REFERRAL_ORIGIN = "https://www.alliancecolis.com";

function shortId(value: string | null | undefined) { return value ? `#${value.slice(0, 8).toUpperCase()}` : "—"; }

export default function ReferralPanel({ userId, initialCode = "", canAttachCode }: Props) {
  const [code, setCode] = useState("");
  const [inputCode, setInputCode] = useState(initialCode.trim().toUpperCase());
  const [chain, setChain] = useState<PermanentReferralChain | null>(null);
  const [referrals, setReferrals] = useState<PermanentReferralNetworkRow[]>([]);
  const [wallet, setWallet] = useState<ReferralWallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  const load = useCallback(async () => {
    setLoading(true); setNotice(null);
    try {
      const [nextCode, nextChain, nextReferrals, nextWallet] = await Promise.all([
        getOrCreatePermanentReferralCode(), getMyPermanentReferralChain(), listMyPermanentReferrals(userId), getMyReferralWallet(userId),
      ]);
      setCode(nextCode); setChain(nextChain); setReferrals(nextReferrals.items); setWallet(nextWallet);
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Impossible de charger le réseau permanent." });
    } finally { setLoading(false); }
  }, [userId]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function share() {
    if (!code) return;
    const url = new URL("/", PUBLIC_REFERRAL_ORIGIN);
    url.searchParams.set("ref", code);
    try {
      if (navigator.share) await navigator.share({ title: "Alliance Colis", text: `Mon code Alliance Colis : ${code}`, url: url.toString() });
      else { await navigator.clipboard.writeText(url.toString()); setNotice({ type: "success", text: "Lien permanent copié." }); }
    } catch { setNotice({ type: "success", text: "Votre code permanent est prêt à être partagé." }); }
  }

  async function attach() {
    if (!canAttachCode || !inputCode.trim()) return;
    setBusy(true); setNotice(null);
    try { await attachPermanentReferralCode(inputCode); setInputCode(""); setNotice({ type: "success", text: "Rattachement permanent confirmé par le serveur." }); await load(); }
    catch (error) { setNotice({ type: "danger", text: error instanceof Error ? error.message : "Code permanent non accepté." }); }
    finally { setBusy(false); }
  }

  const hasReferrer = Boolean(chain?.direct_referrer_id);
  return <section aria-labelledby="referral-title">
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}>
      <div><p className="ac-eyebrow">Réseau permanent</p><h1 id="referral-title" className="ac-section-title">Parrainage Alliance Colis</h1><p className="ac-text-sm">Code, rattachement et wallet sont lus depuis Supabase. Les campagnes historiques ne sont pas réactivées.</p></div>
      <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>
    </div>
    {notice && <div className={`ac-alert ac-alert--${notice.type}`} role={notice.type === "danger" ? "alert" : "status"}>{notice.text}</div>}
    {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : <>
      <div className="ac-card ac-card--pad ac-mb-8"><p className="ac-eyebrow">Votre code personnel permanent</p><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}><strong style={{ fontSize: 28, letterSpacing: 2 }}>{code || "—"}</strong><button className="ac-btn ac-btn--primary" type="button" onClick={() => void share()} disabled={!code}>Partager mon invitation</button></div><p className="ac-help-text ac-mt-8">Le code est généré par le backend et n’est pas modifiable depuis le frontend.</p></div>
      {canAttachCode && !hasReferrer && <div className="ac-card ac-card--pad ac-mb-8"><h2 className="ac-section-title">Vous avez reçu un code ?</h2><p className="ac-text-sm">Un seul rattachement permanent est autorisé par le serveur.</p><div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}><input className="ac-input" style={{ maxWidth: 280 }} value={inputCode} onChange={(event) => setInputCode(event.target.value.toUpperCase())} placeholder="Code permanent" autoComplete="off" /><button className="ac-btn ac-btn--outline" type="button" onClick={() => void attach()} disabled={busy || !inputCode.trim()}>{busy ? "Vérification…" : "Activer le code"}</button></div></div>}
      <div className="ac-stat-grid ac-mb-8"><div className="ac-stat-card"><div className="ac-stat-card__value">{referrals.length}</div><div className="ac-stat-card__label">Filleuls directs affichés</div></div><div className="ac-stat-card"><div className="ac-stat-card__value">{wallet ? formatFCFA(Number(wallet.available_balance)) : "—"}</div><div className="ac-stat-card__label">Solde wallet disponible</div></div></div>
      <div className="ac-card ac-card--pad ac-mb-8"><h2 className="ac-section-title">Mon rattachement</h2><div className="ac-detail-grid ac-mt-8"><div><span className="ac-detail-label">Parrain direct</span><strong>{shortId(chain?.direct_referrer_id)}</strong></div><div><span className="ac-detail-label">Parrain indirect</span><strong>{shortId(chain?.indirect_referrer_id)}</strong></div><div><span className="ac-detail-label">Attribué le</span><strong>{chain?.attributed_at ? formatDateShort(chain.attributed_at) : "Aucun rattachement"}</strong></div></div></div>
      <div className="ac-card ac-card--pad"><h2 className="ac-section-title">Filleuls directs</h2>{referrals.length === 0 ? <p className="ac-text-sm">Aucune relation permanente enregistrée.</p> : <div className="ac-list">{referrals.map((row) => <div className="ac-row" key={row.id}><div className="ac-row__main"><strong className="ac-row__title">Membre {shortId(row.referred_user_id)}</strong><span className="ac-row__meta">Rattaché le {formatDateShort(row.attributed_at)}</span></div><span className="ac-badge ac-badge--success">Permanent</span></div>)}</div>}</div>
    </>}
  </section>;
}
