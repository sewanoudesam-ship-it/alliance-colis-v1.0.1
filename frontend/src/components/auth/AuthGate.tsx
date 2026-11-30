import { useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { COUNTRIES } from "../../lib/constants";
import { TERMS_VERSION, TERMS_SECTIONS, PRIVACY_SECTIONS } from "../../lib/legalContent";
import { brandVisuals } from "../../lib/brandVisuals";
import LegalPage from "../legal/LegalPage";
import Footer from "../layout/Footer";
import logo from "../../assets/logo.webp";
import type { AuthError } from "@supabase/supabase-js";
import { getPublicReferralCampaignWindow, registerReferralByCode, type ReferralCampaignWindow } from "../../services/referralService";

/**
 * Convertit une erreur Supabase Auth en message lisible. Filet de sécurité
 * pour les erreurs mal formées côté serveur (ex : 500 "Error sending
 * recovery email" quand le SMTP du projet est mal configuré, qui peut
 * remonter sans message exploitable).
 */
function friendlyAuthError(error: AuthError | Error): string {
  const raw = error.message?.trim();
  if (!raw || raw === "{}" || raw.length < 3) {
    return "Une erreur est survenue côté serveur (souvent : l'envoi d'email n'est pas configuré). Réessayez dans un instant ou contactez le support.";
  }
  if (raw.toLowerCase().includes("email rate limit")) {
    return "Trop de tentatives récentes pour cet email. Réessayez dans quelques minutes.";
  }
  return raw;
}

type View = "login" | "signup" | "forgot" | "reset";
type LegalView = "terms" | "privacy" | null;
type RecoveryState = "idle" | "checking" | "valid" | "invalid";

const RESET_PASSWORD_PATH = "/reset-password";
const PRODUCTION_ORIGIN = "https://www.alliancecolis.com";
const RECOVERY_MESSAGE = "Si un compte correspond à cette adresse, vous recevrez un e-mail contenant les instructions de récupération.";
const RECOVERY_VALIDITY_MS = 180_000;
const PENDING_REFERRAL_CODE_KEY = "alliance_colis_pending_referral_code";

function getRecoveryRedirectUrl() {
  const hostname = window.location.hostname;
  const isCanonicalHost = hostname === "alliancecolis.com"
    || hostname === "www.alliancecolis.com"
    || hostname === "app.alliancecolis.com";
  return `${isCanonicalHost ? window.location.origin : PRODUCTION_ORIGIN}${RESET_PASSWORD_PATH}`;
}

function hasRecoveryRedirect() {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return query.has("code") || hash.get("type") === "recovery" || hash.has("access_token");
}

// Supabase peut consommer le hash et émettre PASSWORD_RECOVERY avant que
// AuthGate soit monté (useAuth initialise la session au même moment). On
// capture donc le signal dès l'évaluation du module pour ne pas perdre le
// contexte de récupération.
const initialRecoveryRedirect = hasRecoveryRedirect();

function passwordStrengthError(value: string): string | null {
  if (value.length < 10) return "Le mot de passe doit contenir au moins 10 caractères.";
  if (/\s/.test(value)) return "Le mot de passe ne doit pas contenir d'espace.";
  if (!/[a-z]/.test(value)) return "Ajoutez au moins une lettre minuscule au mot de passe.";
  if (!/[A-Z]/.test(value)) return "Ajoutez au moins une lettre majuscule au mot de passe.";
  if (!/[0-9]/.test(value)) return "Ajoutez au moins un chiffre au mot de passe.";
  if (!/[^A-Za-z0-9]/.test(value)) return "Ajoutez au moins un caractère spécial au mot de passe.";
  return null;
}

type AuthGateProps = { initialReferralCode?: string };

export default function AuthGate({ initialReferralCode = "" }: AuthGateProps) {
  const isResetRoute = window.location.pathname.replace(/\/$/, "") === RESET_PASSWORD_PATH;
  const isPartnersApp = import.meta.env.VITE_APP_SURFACE === "pro";
  const recoveryRedirectPresent = isResetRoute && (initialRecoveryRedirect || hasRecoveryRedirect());
  const [view, setView] = useState<View>(() => isResetRoute ? "reset" : initialReferralCode.trim() && !isPartnersApp ? "signup" : "login");
  const [legalView, setLegalView] = useState<LegalView>(null);
  const [message, setMessage] = useState<{ type: "danger" | "success" | "info"; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showSignupConfirmation, setShowSignupConfirmation] = useState(false);

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState("CI");
  const [signupReferralCode, setSignupReferralCode] = useState(initialReferralCode.trim().toUpperCase());
  const [referralCampaignWindow, setReferralCampaignWindow] = useState<ReferralCampaignWindow | null>(null);
  const [referralCampaignResolved, setReferralCampaignResolved] = useState(!initialReferralCode.trim());
  const [termsAccepted, setTermsAccepted] = useState(false);

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showResetConfirmation, setShowResetConfirmation] = useState(false);
  const [recoveryState, setRecoveryState] = useState<RecoveryState>(() => isResetRoute ? "checking" : "idle");

  useEffect(() => {
    if (isResetRoute) return;
    let disposed = false;
    void getPublicReferralCampaignWindow()
      .then((window) => {
        if (disposed) return;
        setReferralCampaignWindow(window);
        setReferralCampaignResolved(true);
      })
      .catch((error) => {
        if (disposed) return;
        console.error("getPublicReferralCampaignWindow:", error);
        setReferralCampaignWindow(null);
        setReferralCampaignResolved(true);
      });
    return () => { disposed = true; };
  }, [isResetRoute]);

  useEffect(() => {
    if (!referralCampaignWindow) return;
    const closesAt = Date.parse(referralCampaignWindow.closes_at);
    const serverNow = Date.parse(referralCampaignWindow.server_now);
    if (!Number.isFinite(closesAt) || !Number.isFinite(serverNow)) return;
    const timer = window.setTimeout(() => setReferralCampaignWindow(null), Math.max(0, closesAt - serverNow) + 100);
    return () => window.clearTimeout(timer);
  }, [referralCampaignWindow]);

  async function attachPendingReferralCode(code: string) {
    const normalized = code.trim();
    if (!normalized) return;
    try {
      await registerReferralByCode(normalized);
      window.localStorage.removeItem(PENDING_REFERRAL_CODE_KEY);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "";
      if (/campaign_not_active|referral_code_invalid|already_attached|self_referral/i.test(detail)) {
        window.localStorage.removeItem(PENDING_REFERRAL_CODE_KEY);
      }
      console.warn("registerReferralByCode:", error);
    }
  }

  useEffect(() => {
    let timeoutId: number | undefined;
    let disposed = false;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") {
        if (timeoutId) window.clearTimeout(timeoutId);
        if (session) {
          setRecoveryState("valid");
          setView("reset");
        }
      }
    });

    if (isResetRoute) {
      const query = new URLSearchParams(window.location.search);
      const code = query.get("code");

      if (!recoveryRedirectPresent) {
        timeoutId = window.setTimeout(() => setRecoveryState("invalid"), 0);
      } else if (code) {
        void supabase.auth.getSession().then(async ({ data: sessionData }) => {
          if (disposed) return;
          if (sessionData.session) {
            setRecoveryState("valid");
            setView("reset");
            return;
          }

          // Le client Supabase PKCE peut déjà avoir consommé le code pendant
          // son initialisation. On ne tente l'échange manuel qu'en l'absence
          // d'une session restaurée afin de ne jamais invalider le lien par
          // un second échange.
          const { data: exchange, error } = await supabase.auth.exchangeCodeForSession(code);
          if (disposed) return;
          if (error || !exchange.session) {
            setRecoveryState("invalid");
            return;
          }
          setRecoveryState("valid");
          setView("reset");
        });
      } else {
        void supabase.auth.getSession().then(({ data: sessionData }) => {
          if (disposed) return;
          const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
          const recoveryAccessToken = hash.get("access_token");
          const sessionMatchesRecoveryLink = Boolean(
            sessionData.session && (
              !recoveryAccessToken
              || sessionData.session.access_token === recoveryAccessToken
            ),
          );
          if (sessionMatchesRecoveryLink && recoveryRedirectPresent) {
            setRecoveryState("valid");
            setView("reset");
            return;
          }
          setRecoveryState("invalid");
        });
        // Le traitement du hash peut être retardé par le navigateur mobile,
        // la reprise de session ou le chargement du bundle. Ne jamais déclarer
        // le lien expiré après quelques secondes : la fenêtre contractuelle
        // de récupération est de 180 secondes.
        timeoutId = window.setTimeout(() => setRecoveryState("invalid"), RECOVERY_VALIDITY_MS);
      }
    }

    return () => {
      disposed = true;
      if (timeoutId) window.clearTimeout(timeoutId);
      data.subscription.unsubscribe();
    };
  }, [isResetRoute, recoveryRedirectPresent]);

  function resetMessage() {
    setMessage(null);
  }

  async function handleLogin() {
    resetMessage();
    if (!email || !password) {
      setMessage({ type: "danger", text: "Veuillez renseigner votre email et votre mot de passe." });
      return;
    }
    setLoading(true);
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    setLoading(false);
    if (error) setMessage({ type: "danger", text: friendlyAuthError(error) });
    else {
      const pendingCode = window.localStorage.getItem(PENDING_REFERRAL_CODE_KEY);
      if (pendingCode && data.session) await attachPendingReferralCode(pendingCode);
    }
  }

  async function handleSignup() {
    resetMessage();
    if (isPartnersApp) {
      setMessage({ type: "danger", text: "La création de compte se fait dans Alliance Colis Client. Utilisez ici votre compte Client existant." });
      return;
    }
    if (!fullName || !phone || !email || !password || !confirmPassword) {
      setMessage({ type: "danger", text: "Veuillez remplir tous les champs." });
      return;
    }
    const passwordError = passwordStrengthError(password);
    if (passwordError) {
      setMessage({ type: "danger", text: passwordError });
      return;
    }
    if (password !== confirmPassword) {
      setMessage({ type: "danger", text: "Les deux mots de passe ne correspondent pas." });
      return;
    }
    if (!termsAccepted) {
      setMessage({ type: "danger", text: "Vous devez accepter les Conditions d'utilisation pour continuer." });
      return;
    }
    if (initialReferralCode.trim() && referralCampaignResolved && !referralCampaignWindow?.is_open) {
      setMessage({ type: "danger", text: "Cette campagne de parrainage n'est plus active. Demandez un nouveau lien." });
      return;
    }

    setLoading(true);
    const selected = COUNTRIES.find((c) => c.code === country);
    const fullPhone = `${selected?.prefix ?? ""}${phone}`;
    const referralCode = (referralCampaignWindow?.is_open || initialReferralCode.trim()) ? signupReferralCode.trim().toUpperCase() : "";
    if (initialReferralCode.trim() && !referralCode) {
      setLoading(false);
      setMessage({ type: "danger", text: "Le code de parrainage est obligatoire pour ce lien." });
      return;
    }

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName,
          phone: fullPhone,
          country,
          terms_accepted: true,
          terms_version: TERMS_VERSION,
          referral_code: referralCode || undefined,
        },
      },
    });

    if (error) {
      setLoading(false);
      setMessage({ type: "danger", text: friendlyAuthError(error) });
      return;
    }

    if (referralCode) {
      window.localStorage.setItem(PENDING_REFERRAL_CODE_KEY, referralCode);
      if (data.session) await attachPendingReferralCode(referralCode);
    }
    setLoading(false);
    setMessage({ type: "success", text: referralCode ? "Compte créé. Votre code de parrainage sera activé après la confirmation et la connexion." : "Compte créé avec succès. Vous pouvez vous connecter." });
    setView("login");
  }

  async function handleForgotPassword() {
    resetMessage();
    if (!email) {
      setMessage({ type: "danger", text: "Renseignez votre email pour recevoir le lien de réinitialisation." });
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: getRecoveryRedirectUrl(),
    });
    setLoading(false);

    if (error) {
      setMessage({ type: "danger", text: friendlyAuthError(error) });
      return;
    }
    setMessage({ type: "success", text: RECOVERY_MESSAGE });
  }

  async function handleResetPassword() {
    resetMessage();
    if (!newPassword || !confirmPassword) {
      setMessage({ type: "danger", text: "Veuillez renseigner et confirmer votre nouveau mot de passe." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage({ type: "danger", text: "Les deux mots de passe ne correspondent pas." });
      return;
    }
    const passwordError = passwordStrengthError(newPassword);
    if (passwordError) {
      setMessage({ type: "danger", text: passwordError });
      return;
    }
    setLoading(true);
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      setLoading(false);
      setMessage({ type: "danger", text: friendlyAuthError(error) });
      return;
    }

    await supabase.auth.signOut({ scope: "local" });
    setLoading(false);
    setNewPassword("");
    setConfirmPassword("");
    setPassword("");
    setRecoveryState("idle");
    window.history.replaceState({}, "", "/");
    setView("login");
    setMessage({ type: "success", text: "Mot de passe modifié avec succès. Vous pouvez vous reconnecter." });
  }

  if (legalView === "terms") {
    return <LegalPage title="Conditions d'utilisation" sections={TERMS_SECTIONS} onClose={() => setLegalView(null)} />;
  }
  if (legalView === "privacy") {
    return <LegalPage title="Politique de confidentialité" sections={PRIVACY_SECTIONS} onClose={() => setLegalView(null)} />;
  }

  return (
    <div className="ac-auth" style={{ flexDirection: "column", height: "auto", minHeight: "100vh" }}>
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", width: "100%" }}>
        <div className="ac-auth__card">
          <div className="ac-auth__logo">
            <img src={logo} alt="Alliance Colis" />
          </div>
          <h1 className="ac-auth__title">Alliance Colis</h1>
          <p className="ac-auth__subtitle">{isPartnersApp ? "Connectez-vous avec votre compte Alliance Colis Client pour accéder à Partners." : "Achetez dans plusieurs boutiques et faites vous livrer en un seul colis partout à Abidjan."}</p>

          {message && <div className={`ac-alert ac-alert--${message.type}`}>{message.text}</div>}

          {(view === "login" || view === "signup") && (
            <>
              {!isPartnersApp && <div className="ac-auth__switch">
                <button className={view === "login" ? "active" : ""} onClick={() => { setView("login"); resetMessage(); }}>
                  Connexion
                </button>
                <button className={view === "signup" ? "active" : ""} onClick={() => { setView("signup"); resetMessage(); }}>
                  Créer un compte client
                </button>
              </div>}

              {view === "signup" && (
                <>
                  <div className="ac-field">
                    <label className="ac-label">Nom complet</label>
                    <input className="ac-input" value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Ex : Awa Traoré" />
                  </div>
                  <div className="ac-field">
                    <label className="ac-label">Pays &amp; téléphone</label>
                    <div className="ac-input-group">
                      <select className="ac-select" value={country} onChange={(e) => setCountry(e.target.value)}>
                        {COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>{c.flag} {c.name} ({c.prefix})</option>
                        ))}
                      </select>
                      <input className="ac-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="XX XX XX XX" />
                    </div>
                  </div>
                  {(Boolean(initialReferralCode.trim()) && !referralCampaignResolved) || referralCampaignWindow?.is_open ? (
                    <div className="ac-field">
                      <label className="ac-label">Code de parrainage{initialReferralCode.trim() ? " (obligatoire)" : " (facultatif)"}</label>
                      <input
                        className="ac-input"
                        value={signupReferralCode}
                        onChange={(e) => setSignupReferralCode(e.target.value.toUpperCase())}
                        placeholder="Ex : SAMSON456"
                        autoComplete="off"
                        maxLength={64}
                      />
                      <span className="ac-help-text">Le code sera validé par le serveur pendant la campagne active.</span>
                    </div>
                  ) : null}
                </>
              )}

              <div className="ac-field">
                <label className="ac-label">Email</label>
                <input className="ac-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" />
              </div>
              <div className="ac-field">
                <label className="ac-label">Mot de passe</label>
                <div className="ac-password-field">
                  <input className="ac-input" type={showPassword ? "text" : "password"} autoComplete={view === "login" ? "current-password" : "new-password"} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
                  <button type="button" className="ac-password-toggle" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Masquer le mot de passe" : "Afficher le mot de passe"} aria-pressed={showPassword}>
                    {showPassword ? "Masquer" : "Afficher"}
                  </button>
                </div>
                {view === "signup" && <span className="ac-help-text">10 caractères minimum, avec majuscule, minuscule, chiffre et caractère spécial.</span>}
              </div>

              {view === "signup" && (
                <div className="ac-field">
                  <label className="ac-label">Confirmer le mot de passe</label>
                  <div className="ac-password-field">
                    <input className="ac-input" type={showSignupConfirmation ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" />
                    <button type="button" className="ac-password-toggle" onClick={() => setShowSignupConfirmation((visible) => !visible)} aria-label={showSignupConfirmation ? "Masquer la confirmation du mot de passe" : "Afficher la confirmation du mot de passe"} aria-pressed={showSignupConfirmation}>
                      {showSignupConfirmation ? "Masquer" : "Afficher"}
                    </button>
                  </div>
                </div>
              )}

              {view === "signup" && (
                <div className="ac-checkbox-row">
                  <input
                    type="checkbox"
                    id="terms-checkbox"
                    checked={termsAccepted}
                    onChange={(e) => setTermsAccepted(e.target.checked)}
                  />
                  <label htmlFor="terms-checkbox">
                    J'ai lu et j'accepte les{" "}
                    <a onClick={(e) => { e.preventDefault(); setLegalView("terms"); }} href="#">Conditions d'utilisation</a>
                    {" "}ainsi que la{" "}
                    <a onClick={(e) => { e.preventDefault(); setLegalView("privacy"); }} href="#">Politique de confidentialité</a>
                    {" "}d'Alliance Colis.
                  </label>
                </div>
              )}

              <button
                className="ac-btn ac-btn--primary"
                disabled={loading || (view === "signup" && !termsAccepted)}
                onClick={view === "login" ? handleLogin : handleSignup}
              >
                {loading ? "Veuillez patienter…" : view === "login" ? "Se connecter" : "Créer mon compte client"}
              </button>

              {view === "login" && (
                <p className="ac-auth__link" onClick={() => { setView("forgot"); resetMessage(); }}>
                  Mot de passe oublié ?
                </p>
              )}
            </>
          )}

          {view === "forgot" && (
            <>
              <img className="ac-visual-kit ac-visual-kit--auth" src={brandVisuals.passwordRecovery} alt="Illustration de récupération sécurisée du mot de passe" loading="lazy" decoding="async" />
              <div className="ac-field">
                <label className="ac-label">Email</label>
                <input className="ac-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="vous@exemple.com" />
              </div>
              <button className="ac-btn ac-btn--primary" disabled={loading} onClick={handleForgotPassword}>
                {loading ? "Envoi…" : "Recevoir le lien de réinitialisation"}
              </button>
              <p className="ac-auth__link" onClick={() => { setView("login"); resetMessage(); }}>
                Retour à la connexion
              </p>
            </>
          )}

          {view === "reset" && recoveryState === "checking" && (
            <>
              <p className="ac-text-sm ac-mb-8">Vérification sécurisée du lien de récupération…</p>
              <div className="ac-skeleton" style={{ height: 44 }} />
            </>
          )}

          {view === "reset" && recoveryState === "invalid" && (
            <>
              <p className="ac-text-sm ac-mb-8">Ce lien de récupération n’est plus valide ou a expiré. Veuillez demander un nouveau lien.</p>
              <button
                className="ac-btn ac-btn--primary"
                onClick={() => {
                  setRecoveryState("idle");
                  setView("forgot");
                  resetMessage();
                  window.history.replaceState({}, "", "/");
                }}
              >
                Demander un nouveau lien
              </button>
            </>
          )}

          {view === "reset" && recoveryState === "valid" && (
            <>
              <img className="ac-visual-kit ac-visual-kit--auth" src={brandVisuals.passwordRecovery} alt="Illustration de récupération sécurisée du mot de passe" loading="lazy" decoding="async" />
              <p className="ac-text-sm ac-mb-8">Choisissez votre nouveau mot de passe.</p>
              <div className="ac-field">
                <label className="ac-label">Nouveau mot de passe</label>
                <div className="ac-password-field">
                  <input className="ac-input" type={showNewPassword ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="••••••••" />
                  <button type="button" className="ac-password-toggle" onClick={() => setShowNewPassword((visible) => !visible)} aria-label={showNewPassword ? "Masquer le nouveau mot de passe" : "Afficher le nouveau mot de passe"} aria-pressed={showNewPassword}>
                    {showNewPassword ? "Masquer" : "Afficher"}
                  </button>
                </div>
                <span className="ac-help-text">10 caractères minimum, avec majuscule, minuscule, chiffre et caractère spécial.</span>
              </div>
              <div className="ac-field">
                <label className="ac-label">Confirmer le nouveau mot de passe</label>
                <div className="ac-password-field">
                  <input className="ac-input" type={showResetConfirmation ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="••••••••" />
                  <button type="button" className="ac-password-toggle" onClick={() => setShowResetConfirmation((visible) => !visible)} aria-label={showResetConfirmation ? "Masquer la confirmation du mot de passe" : "Afficher la confirmation du mot de passe"} aria-pressed={showResetConfirmation}>
                    {showResetConfirmation ? "Masquer" : "Afficher"}
                  </button>
                </div>
              </div>
              <button className="ac-btn ac-btn--primary" disabled={loading} onClick={handleResetPassword}>
                {loading ? "Mise à jour…" : "Modifier mon mot de passe"}
              </button>
            </>
          )}
        </div>
      </div>
      <Footer variant="dark" onOpenTerms={() => setLegalView("terms")} onOpenPrivacy={() => setLegalView("privacy")} />
    </div>
  );
}
