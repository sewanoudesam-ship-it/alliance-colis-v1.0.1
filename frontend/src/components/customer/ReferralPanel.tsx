import { useCallback, useEffect, useState } from "react";
import {
  attachPermanentReferralCode,
  getMyPermanentReferralChain,
  getOrCreatePermanentReferralCode,
  updatePermanentReferralCode,
  type PermanentReferralChain,
} from "../../services/referralService";
import { CANONICAL_APP_ORIGIN } from "../../services/webPushService";

type Props = {
  initialCode?: string;
  canRegisterCode: boolean;
};

export default function ReferralPanel({ initialCode = "", canRegisterCode }: Props) {
  const [referralCode, setReferralCode] = useState("");
  const [digits, setDigits] = useState("");
  const [chain, setChain] = useState<PermanentReferralChain | null>(null);
  const [codeInput, setCodeInput] = useState(initialCode);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [shareOptionsOpen, setShareOptionsOpen] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const [code, currentChain] = await Promise.all([
        getOrCreatePermanentReferralCode(),
        getMyPermanentReferralChain(),
      ]);
      setReferralCode(code);
      setDigits(code.match(/(\d{4})$/)?.[1] ?? "");
      setChain(currentChain);
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Impossible de charger le réseau de parrainage." });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function shareCode() {
    if (!referralCode) return;
    const url = `${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(referralCode)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Alliance Colis", text: `Rejoignez-moi sur Alliance Colis avec le code ${referralCode}.`, url });
        return;
      }
      setShareOptionsOpen(true);
    } catch {
      setNotice({ type: "success", text: "Votre code est prêt à être partagé." });
    }
  }

  async function copyShareLink() {
    const url = `${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(referralCode)}`;
    await navigator.clipboard.writeText(url);
    setNotice({ type: "success", text: "Lien de parrainage copié." });
  }

  async function attachCode() {
    if (!canRegisterCode || !codeInput.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      await attachPermanentReferralCode(codeInput.trim());
      setCodeInput("");
      setNotice({ type: "success", text: "Le rattachement au réseau permanent a été enregistré par le serveur." });
      await load();
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Code non accepté." });
    } finally {
      setBusy(false);
    }
  }

  async function updateCode() {
    if (!/^\d{4}$/.test(digits)) return;
    setBusy(true);
    setNotice(null);
    try {
      const code = await updatePermanentReferralCode(digits);
      setReferralCode(code);
      setNotice({ type: "success", text: "Les quatre chiffres de votre code ont été modifiés." });
    } catch (error) {
      setNotice({ type: "danger", text: error instanceof Error ? error.message : "Impossible de modifier votre code." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="referral-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <p className="ac-eyebrow">Réseau permanent</p>
          <h1 id="referral-title" className="ac-section-title">Parrainage</h1>
          <p className="ac-text-sm">Le code et les rattachements sont gérés par les fonctions sécurisées de Supabase.</p>
        </div>
        <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button>
      </div>

      {notice && <div className={`ac-alert ac-alert--${notice.type}`} role={notice.type === "danger" ? "alert" : "status"}>{notice.text}</div>}
      {loading ? <div className="ac-skeleton" style={{ height: 160 }} /> : (
        <>
          <div className="ac-card ac-card--pad ac-mb-8">
            <p className="ac-eyebrow">Votre code permanent</p>
            <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}>
              <strong style={{ fontSize: 28, letterSpacing: 2 }}>{referralCode || "—"}</strong>
              <button className="ac-btn ac-btn--primary" type="button" onClick={() => void shareCode()} disabled={!referralCode}>Partager mon code</button>
            </div>
            {shareOptionsOpen && (
              <div className="ac-card ac-card--pad ac-mt-8" role="dialog" aria-label="Choisir une application de partage">
                <p className="ac-label">Choisir une application</p>
                <div className="ac-flex ac-gap-8 ac-flex-wrap">
                  <a className="ac-btn ac-btn--primary" href={`https://wa.me/?text=${encodeURIComponent(`Rejoignez-moi sur Alliance Colis avec le code ${referralCode} : ${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(referralCode)}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
                  <a className="ac-btn ac-btn--primary" href={`fb-messenger://share/?link=${encodeURIComponent(`${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(referralCode)}`)}`}>Messenger</a>
                  <a className="ac-btn ac-btn--outline" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(`${CANONICAL_APP_ORIGIN}/?ref=${encodeURIComponent(referralCode)}`)}`} target="_blank" rel="noreferrer">Facebook</a>
                  <button className="ac-btn ac-btn--outline" type="button" onClick={() => void copyShareLink()}>Copier le lien</button>
                  <button className="ac-btn ac-btn--outline" type="button" onClick={() => setShareOptionsOpen(false)}>Fermer</button>
                </div>
              </div>
            )}
            <div className="ac-flex ac-gap-8 ac-items-center ac-mt-8" style={{ flexWrap: "wrap" }}>
              <label className="ac-field" style={{ maxWidth: 220 }}>
                <span className="ac-label">Modifier les 4 chiffres</span>
                <input
                  className="ac-input"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  value={digits}
                  onChange={(event) => setDigits(event.target.value.replace(/\D/g, "").slice(0, 4))}
                  aria-label="Les quatre chiffres du code de parrainage"
                />
              </label>
              <button className="ac-btn ac-btn--outline" type="button" onClick={() => void updateCode()} disabled={busy || !/^\d{4}$/.test(digits)}>
                Enregistrer les chiffres
              </button>
            </div>
            <p className="ac-text-sm ac-mt-8">Le prénom affiché dans le code est fixé par le serveur et ne peut pas être modifié ici.</p>
            <p className="ac-text-sm ac-mt-8">Le code est rattaché au réseau permanent; aucune promotion legacy n’est requise pour le partager.</p>
          </div>

          {canRegisterCode && (
            <div className="ac-card ac-card--pad ac-mb-8">
              <h2 className="ac-section-title">Vous avez reçu un code ?</h2>
              <p className="ac-text-sm">Un rattachement ne peut être effectué que si les règles serveur l’autorisent.</p>
              <div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}>
                <input className="ac-input" style={{ maxWidth: 300 }} value={codeInput} onChange={(event) => setCodeInput(event.target.value.toUpperCase())} placeholder="Code de parrainage" autoComplete="off" maxLength={64} />
                <button className="ac-btn ac-btn--outline" type="button" onClick={() => void attachCode()} disabled={busy || !codeInput.trim()}>{busy ? "Enregistrement…" : "Enregistrer le code"}</button>
              </div>
            </div>
          )}

          <div className="ac-card ac-card--pad">
            <h2 className="ac-section-title">État de votre rattachement</h2>
            {!chain?.direct_referrer_id ? (
              <p className="ac-text-sm">Aucun parrain direct n’est actuellement rattaché à votre compte.</p>
            ) : (
              <>
                <p className="ac-text-sm">Un parrain direct est rattaché à votre compte.</p>
                {chain.indirect_referrer_id && <p className="ac-text-sm">Un second niveau de rattachement est enregistré.</p>}
                {chain.attributed_at && <p className="ac-text-sm">Rattachement enregistré le {new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Abidjan" }).format(new Date(chain.attributed_at))} (heure d’Abidjan).</p>}
              </>
            )}
            <p className="ac-text-sm ac-mt-8">Les règles de taux, bases de calcul et financement restent définies par Supabase. Les montants financiers ne sont pas exposés directement par cette interface.</p>
          </div>
        </>
      )}
    </section>
  );
}
