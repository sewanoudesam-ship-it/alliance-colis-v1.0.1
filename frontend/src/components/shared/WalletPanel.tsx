import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Wallet } from "../../types";
import {
  getWalletSummary,
  getWalletPinStatus,
  listWithdrawalAccounts,
  listWalletWithdrawalHistory,
  requestWalletWithdrawal,
  saveWithdrawalAccount,
  setWalletPin,
  type WalletTransaction,
  type WithdrawalAccount,
  type WalletWithdrawalHistory,
} from "../../services/walletService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { supabase } from "../../lib/supabase";

type Props = { wallet: Wallet | null; transactions: WalletTransaction[]; loading: boolean; error: string | null; onRetry: () => void };
type Network = WithdrawalAccount["network"];
type DeliverySplit = { courierPercent: number; alliancePercent: number };

const NETWORK_LABELS: Record<Network, string> = { moov: "Moov Money", mtn: "MTN Mobile Money", orange: "Orange Money", wave: "Wave" };
const NETWORK_HINTS: Record<Network, string> = { moov: "Le numéro doit commencer par 01.", mtn: "Le numéro doit commencer par 05.", orange: "Le numéro doit commencer par 07.", wave: "Wave accepte tout numéro mobile valide de 10 chiffres." };

function transactionLabel(transaction: WalletTransaction) {
  if (transaction.transaction_type === "debit") return "Retrait réservé";
  if (transaction.transaction_type === "credit") return "Gain crédité";
  return (transaction.reason || "Mouvement financier").replace(/Rémunération coursier\s*-\s*81%/i, "Rémunération coursier - 80%");
}

const NETWORK_SHORT_LABELS: Record<string, string> = {
  moov: "Moov Money",
  mtn: "MTN Mobile Money",
  orange: "Orange Money",
  wave: "Wave",
};

const WITHDRAWAL_STATUS_LABELS: Record<string, string> = {
  pending: "Retrait réservé",
  processing: "Versement en cours",
  paid: "Crédit confirmé",
  rejected: "Retrait rejeté",
  failed: "Échec — fonds recrédités",
};

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function friendlyError(error?: string) {
  if (!error) return "Une erreur est survenue. Réessayez.";
  if (error.includes("wallet_pin_required")) return "Configurez d’abord votre PIN wallet à 5 chiffres.";
  if (error.includes("wallet_current_pin_required")) return "Saisissez votre ancien PIN pour confirmer le changement.";
  if (error.includes("authentication_required")) return "Votre session a expiré. Déconnectez-vous puis reconnectez-vous avant de configurer le PIN.";
  if (error.includes("wallet_role_required")) return "Ce compte n’a pas encore de portefeuille vendeur ou coursier actif.";
  if (error.includes("pin_configuration_unconfirmed")) return "Le serveur n’a pas confirmé la configuration. Actualisez le portefeuille puis réessayez.";
  if (error.includes("wallet_pin_temporarily_locked")) return "PIN temporairement verrouillé après plusieurs erreurs. Réessayez dans 15 minutes.";
  if (error.includes("invalid_wallet_pin")) return "PIN incorrect. Vérifiez votre code à 5 chiffres.";
  if (error.includes("invalid_withdrawal_phone_prefix")) return "Le préfixe ne correspond pas au réseau choisi.";
  if (error.includes("invalid_wave_phone")) return "Le numéro Wave doit contenir 10 chiffres.";
  if (error.includes("payout_network_not_supported")) return "Les retraits automatiques sont disponibles via MTN, Moov ou Wave.";
  if (error.includes("payout_launch_unconfirmed")) return "La demande est enregistrée et les fonds restent réservés. Le versement n’est pas encore confirmé; ne créez pas une seconde demande. Consultez l’historique avant toute nouvelle action.";
  if (error.includes("invalid_payout_amount")) return "Le retrait doit être d’au moins 100 FCFA et d’un montant entier.";
  if (error.includes("withdrawal_idempotency_key_conflict")) return "Une demande existe déjà pour cette session avec un autre montant ou compte. Aucun nouveau débit n’a été effectué; vérifiez la demande avant d’en créer une autre.";
  if (error.includes("withdrawal_idempotency_key_required")) return "Identifiant sécurisé manquant. Fermez puis rouvrez le formulaire avant de réessayer.";
  if (error.includes("withdrawal_backend_idempotency_contract_missing")) return "Le backend live ne fournit pas l’API idempotente attendue pour créer un retrait. Aucun retrait n’a été envoyé; le parcours reste bloqué pour éviter un doublon. Une correction serveur est nécessaire.";
  if (error.includes("wallet_client_update_required")) return "Actualisez l’application pour utiliser la version sécurisée du wallet.";
  if (error.includes("wallet_account_save_unconfirmed")) return "Le serveur n’a pas confirmé l’enregistrement du compte. Actualisez et vérifiez avant de réessayer.";
  if (error.includes("insufficient_available_balance")) return "Le montant dépasse votre solde disponible.";
  if (error.includes("withdrawal_account_limit")) return "Vous pouvez enregistrer au maximum 4 comptes.";
  return error;
}

export default function WalletPanel({ wallet, transactions, loading, error, onRetry }: Props) {
  const [pendingBalance, setPendingBalance] = useState(0);
  const [deliverySplit, setDeliverySplit] = useState<DeliverySplit | null>(null);
  const [accounts, setAccounts] = useState<WithdrawalAccount[]>([]);
  const [withdrawalHistory, setWithdrawalHistory] = useState<WalletWithdrawalHistory[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [panel, setPanel] = useState<"overview" | "withdraw" | "settings">("overview");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [currentPin, setCurrentPin] = useState("");
  const [pinConfigured, setPinConfigured] = useState(false);
  const [slot, setSlot] = useState(1);
  const [network, setNetwork] = useState<Network>("moov");
  const [phone, setPhone] = useState("");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflictingRequestId, setConflictingRequestId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: "success" | "danger" | "info"; text: string } | null>(null);
  const refreshInProgress = useRef(false);
  const onRetryRef = useRef(onRetry);

  const loadFinancialData = useCallback(async () => {
    const [summary, savedAccounts, pinStatus, commissionSetting, history] = await Promise.all([
      getWalletSummary(),
      listWithdrawalAccounts(),
      getWalletPinStatus(),
      supabase.from("system_settings").select("value").eq("key", "courier_commission").maybeSingle(),
      listWalletWithdrawalHistory(),
    ]);
    if (summary) {
      setPendingBalance(summary.pending_balance);
      setPinConfigured(pinStatus ?? summary.pin_configured);
    }
    const value = commissionSetting.data?.value;
    const courierPercent = value && typeof value === "object" && "courier_percent" in value ? Number(value.courier_percent) : NaN;
    const alliancePercent = value && typeof value === "object" && "alliance_percent" in value ? Number(value.alliance_percent) : NaN;
    setDeliverySplit(
      Number.isFinite(courierPercent) && Number.isFinite(alliancePercent) && courierPercent >= 0 && alliancePercent >= 0 && courierPercent + alliancePercent === 100
        ? { courierPercent, alliancePercent }
        : null,
    );
    setAccounts(savedAccounts);
    setWithdrawalHistory(history);
  }, []);

  useEffect(() => {
    onRetryRef.current = onRetry;
  }, [onRetry]);

  const refreshWallet = useCallback(async () => {
    if (refreshInProgress.current) return;
    refreshInProgress.current = true;
    try {
      await loadFinancialData();
      onRetryRef.current();
    } finally {
      refreshInProgress.current = false;
    }
  }, [loadFinancialData]);

  useEffect(() => {
    void refreshWallet();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refreshWallet();
    };
    const timer = window.setInterval(refreshWhenVisible, 60_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenVisible);
    };
  }, [wallet?.id, refreshWallet]);

  const payoutAccounts = useMemo(() => accounts.filter((account) => account.network === "mtn" || account.network === "moov" || account.network === "wave"), [accounts]);
  const selectedAccount = useMemo(() => payoutAccounts.find((account) => account.id === selectedAccountId) ?? payoutAccounts[0], [payoutAccounts, selectedAccountId]);
  const available = wallet?.balance ?? 0;
  const availabilityHint = wallet?.wallet_type === "courier"
    ? "Disponibilité prévue 10 minutes après la fin réussie de la livraison."
    : wallet?.wallet_type === "seller"
      ? "Disponibilité prévue 24 heures après la fin réussie de la livraison."
      : "Disponibilité selon les règles applicables à votre portefeuille.";
  const financialPolicy = wallet?.wallet_type === "courier"
    ? deliverySplit
      ? `Votre part est de ${deliverySplit.courierPercent} % des frais de livraison; Alliance Colis conserve ${deliverySplit.alliancePercent} %. Les gains deviennent disponibles 10 minutes après la fin réussie de la livraison.`
      : "La répartition des frais de livraison est temporairement indisponible. Les montants sont calculés et contrôlés côté serveur."
    : wallet?.wallet_type === "seller"
      ? "La commission prélevée par Alliance Colis est de 5 % pour 0 à 9 commandes livrées, 8 % pour 10 à 24 et 10 % à partir de 25. Les gains deviennent disponibles 24 heures après la fin réussie de la livraison; la base de calcul suit les règles commerciales applicables."
      : null;

  async function handleSetPin() {
    if (!/^\d{5}$/.test(pin) || pin !== pinConfirm) { setNotice({ type: "danger", text: "Le PIN doit contenir 5 chiffres identiques dans les deux champs." }); return; }
    setBusy(true); const result = await setWalletPin(pin, pinConfigured ? currentPin : undefined); setBusy(false);
    if (!result.ok) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
    setPinConfigured(true); setPin(""); setPinConfirm(""); setCurrentPin(""); setNotice({ type: "success", text: pinConfigured ? "PIN wallet modifié avec succès." : "PIN wallet activé. Il sera demandé pour chaque action sensible." });
  }

  async function handleSaveAccount() {
    setBusy(true); const result = await saveWithdrawalAccount(slot, network, phone, label, pin); setBusy(false);
    if (!result.ok) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
    await loadFinancialData(); setPhone(""); setLabel(""); setPin(""); setNotice({ type: "success", text: `${NETWORK_LABELS[network]} enregistré dans le compte ${slot}.` });
  }

  async function handleWithdraw() {
    if (conflictingRequestId) return;
    if (!selectedAccount) { setNotice({ type: "danger", text: "Sélectionnez un compte de réception." }); return; }
    const value = Number(amount);
    if (!Number.isSafeInteger(value) || value < 100) { setNotice({ type: "danger", text: "Le retrait FeexPay doit être d’au moins 100 FCFA et d’un montant entier." }); return; }
    if (value > available) { setNotice({ type: "danger", text: `Le montant demandé dépasse votre solde disponible de ${formatFCFA(available)}. Le solde en cours n’est pas retirable.` }); return; }
    const storageKey = `alliance-colis:withdrawal-idempotency:${wallet?.id ?? ""}`;
    let idempotencyKey: string;
    try {
      const previous = window.sessionStorage.getItem(storageKey);
      idempotencyKey = previous && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(previous)
        ? previous
        : window.crypto.randomUUID();
      window.sessionStorage.setItem(storageKey, idempotencyKey);
    } catch {
      setNotice({ type: "danger", text: "Le navigateur ne peut pas conserver la clé de sécurité de la demande. Activez le stockage de session puis réessayez; aucun retrait n’a été envoyé." });
      return;
    }
    setBusy(true);
    try {
      const result = await requestWalletWithdrawal(selectedAccount.id, value, pin, idempotencyKey);
      if (result.error === "payout_launch_unconfirmed" && result.data) {
        await refreshWallet();
        setNotice({ type: "info", text: `La demande #${result.data.request_id.slice(0, 8).toUpperCase()} est enregistrée et les fonds restent réservés. Le versement n’est pas encore confirmé; ne créez pas une seconde demande. Vérifiez son statut dans l’historique.` });
        return;
      }
      if (result.error === "withdrawal_idempotency_key_conflict" && result.data) {
        await refreshWallet();
        setConflictingRequestId(result.data.request_id);
        setNotice({ type: "danger", text: `La demande #${result.data.request_id.slice(0, 8).toUpperCase()} existe déjà (${result.data.status}, ${formatFCFA(result.data.amount)}). Aucun nouveau débit n’a été effectué; vérifiez son état avant toute nouvelle demande.` });
        return;
      }
      if (result.error || !result.data) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
      window.sessionStorage.removeItem(storageKey);
      setConflictingRequestId(null);
      setAmount(""); setPin("");
      await refreshWallet();
      const payoutStatus = result.data.payout_status?.toLowerCase();
      setNotice({
        type: payoutStatus === "paid" || payoutStatus === "successful" ? "success" : payoutStatus === "failed" ? "danger" : "info",
        text: payoutStatus === "paid" || payoutStatus === "successful"
          ? "Le versement est confirmé. Consultez l’historique pour le détail."
          : payoutStatus === "failed"
          ? "Le versement a échoué; les fonds ont été recrédités sur votre portefeuille."
          : result.data.existing
          ? "Cette demande existe déjà. Aucun nouveau débit ni second versement n’a été lancé; son statut apparaît dans l’historique."
          : "Demande enregistrée. Les fonds sont réservés et le versement est lancé automatiquement. Son statut apparaîtra dans l’historique.",
      });
    } finally {
      setBusy(false);
    }
  }

  if (loading && !wallet) return <div className="ac-card ac-card--pad"><p className="ac-text-sm">Chargement du portefeuille…</p></div>;
  if (error && !wallet) return <div className="ac-alert ac-alert--danger" role="alert"><strong>Portefeuille indisponible</strong><p className="ac-text-sm ac-mt-8">{error}</p><button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={onRetry}>Réessayer</button></div>;
  if (!wallet) return <div className="ac-alert ac-alert--info">Votre portefeuille sera initialisé dès qu’une opération financière vous concernera.</div>;

  return <div className="ac-wallet">
    <div className="ac-wallet__hero">
      <div><span className="ac-wallet__eyebrow">Portefeuille professionnel</span><h2 className="ac-wallet__title">Vos gains, organisés et sécurisés</h2><p className="ac-wallet__sub">Les montants en cours deviennent disponibles selon le délai de règlement prévu.</p></div>
      <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => { void refreshWallet(); }} disabled={busy}>Actualiser</button>
    </div>
    <div className="ac-wallet__balances">
      <div className="ac-wallet-balance ac-wallet-balance--pending"><span>Solde en cours</span><strong>{formatFCFA(pendingBalance)}</strong><small>{availabilityHint}</small></div>
      <div className="ac-wallet-balance ac-wallet-balance--available"><span>Solde disponible</span><strong>{formatFCFA(available)}</strong><small>Montant retirable maintenant</small></div>
    </div>
    {financialPolicy && <div className="ac-alert ac-alert--info ac-mt-8" role="note"><strong>Règles de rémunération</strong><p className="ac-text-sm ac-mt-8">{financialPolicy}</p></div>}
    <div className="ac-wallet__workspace">
      <aside className="ac-wallet__navigation" aria-label="Navigation du portefeuille"><div className="ac-wallet__navigation-label">Espace financier</div><div className="ac-wallet__actions" role="tablist" aria-label="Sections du portefeuille"><button type="button" role="tab" aria-selected={panel === "overview"} className={`ac-btn ${panel === "overview" ? "ac-btn--dark" : "ac-btn--outline"}`} onClick={() => setPanel("overview")}><span className="ac-wallet__nav-title">Vue d’ensemble</span><span className="ac-wallet__nav-help">Soldes et activité</span></button><button type="button" role="tab" aria-selected={panel === "withdraw"} className={`ac-btn ${panel === "withdraw" ? "ac-btn--primary" : "ac-btn--outline"}`} onClick={() => setPanel("withdraw")}><span className="ac-wallet__nav-title">Retirer mes gains</span><span className="ac-wallet__nav-help">Demander un versement</span></button><button type="button" role="tab" aria-selected={panel === "settings"} className={`ac-btn ac-wallet__settings-button ${panel === "settings" ? "ac-btn--dark" : "ac-btn--outline"}`} onClick={() => setPanel("settings")}><span className="ac-wallet__nav-title">Paramètres</span><span className="ac-wallet__nav-help">PIN et comptes de réception</span></button></div></aside>
      <main className="ac-wallet__workspace-main">
    {notice && <div className={`ac-alert ac-alert--${notice.type}`} role="status">{notice.text}{conflictingRequestId && <button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={() => { try { window.sessionStorage.removeItem(`alliance-colis:withdrawal-idempotency:${wallet.id}`); setConflictingRequestId(null); setNotice({ type: "success", text: "Vous avez confirmé avoir vérifié la demande existante. Une nouvelle demande nécessitera une nouvelle confirmation." }); } catch { setNotice({ type: "danger", text: "Impossible de réinitialiser la clé de session; aucune nouvelle demande ne sera autorisée." }); } }}>J’ai vérifié la demande; permettre une nouvelle demande</button>}</div>}

    {panel === "withdraw" && <div className="ac-wallet__withdraw ac-card ac-card--pad">
      <div className="ac-section-title">Retirer mes gains</div>
      <p className="ac-text-sm">Choisissez un compte vérifié MTN, Moov ou Wave. Seul le solde disponible peut être retiré; les gains en cours restent bloqués jusqu’à leur échéance. À la confirmation, les fonds sont réservés et FeexPay est sollicité automatiquement.</p>
      {payoutAccounts.length > 0 ? <><label className="ac-field"><span className="ac-field__label">Compte de réception</span><select className="ac-select" value={selectedAccount?.id ?? ""} onChange={(event) => { setSelectedAccountId(event.target.value); if (!conflictingRequestId) setNotice(null); }}><option value="">Sélectionner un compte pris en charge</option>{payoutAccounts.map((account) => <option key={account.id} value={account.id}>{NETWORK_LABELS[account.network]} · {account.phone}</option>)}</select></label><div className="ac-form-grid"><input className="ac-input" inputMode="numeric" placeholder="Montant entier (FCFA)" value={amount} onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="PIN wallet" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--primary ac-btn--block ac-mt-8" onClick={() => void handleWithdraw()} disabled={busy || available <= 0 || Boolean(conflictingRequestId)}>Confirmer le retrait</button></> : <div className="ac-alert ac-alert--warning">Les retraits automatiques sont disponibles via MTN, Moov ou Wave. Ajoutez un compte pris en charge ci-dessous.</div>}
    </div>}

    {panel === "settings" && <div className="ac-wallet__settings ac-card ac-card--pad">
      <div className="ac-wallet__settings-head"><div><span className="ac-wallet__eyebrow ac-wallet__eyebrow--dark">Configuration sécurisée</span><h3 className="ac-section-title">Paramètres du portefeuille</h3><p className="ac-text-sm">Gérez ici votre sécurité et vos comptes de réception. Ces réglages restent séparés des demandes de retrait.</p></div><span className="ac-wallet__settings-icon" aria-hidden="true">⚙</span></div>
      <section className="ac-wallet__settings-section" aria-labelledby="wallet-pin-settings"><div className="ac-wallet__settings-section-title"><div><h4 id="wallet-pin-settings">Sécurité et PIN</h4><p className="ac-text-sm">Le PIN à 5 chiffres protège l’ajout de comptes et chaque retrait.</p></div><span className={`ac-status-pill ${pinConfigured ? "ac-status-pill--success" : "ac-status-pill--warning"}`}>{pinConfigured ? "Activé" : "À configurer"}</span></div><div className="ac-form-grid">{pinConfigured && <input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="Ancien PIN (5 chiffres)" value={currentPin} onChange={(event) => setCurrentPin(event.target.value.replace(/\D/g, ""))} />}<input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="Nouveau PIN (5 chiffres)" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="Confirmer le nouveau PIN" value={pinConfirm} onChange={(event) => setPinConfirm(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--primary ac-mt-8" onClick={() => void handleSetPin()} disabled={busy}>{pinConfigured ? "Modifier le PIN" : "Activer le PIN"}</button></section>
      <section className="ac-wallet__settings-section" aria-labelledby="wallet-accounts-settings"><div className="ac-wallet__settings-section-title"><div><h4 id="wallet-accounts-settings">Comptes de réception</h4><p className="ac-text-sm">Jusqu’à 4 comptes Mobile Money autorisés pour vos versements.</p></div><span className="ac-badge ac-badge--info">{accounts.length}/4</span></div><div className="ac-wallet__account-list">{[1, 2, 3, 4].map((accountSlot) => { const account = accounts.find((item) => item.slot === accountSlot); return <div className="ac-wallet-account" key={accountSlot}><span className="ac-wallet-account__slot">{accountSlot}</span>{account ? <div className="ac-wallet-account__main"><strong>{NETWORK_LABELS[account.network]}</strong><span>{account.phone}{account.label ? ` · ${account.label}` : ""}</span></div> : <span className="ac-text-sm">Compte non configuré</span>}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => { setSlot(accountSlot); if (account) { setNetwork(account.network === "orange" ? "moov" : account.network); setPhone(account.phone); setLabel(account.label ?? ""); } }}>Configurer</button></div>; })}</div><div className="ac-wallet__account-form"><div className="ac-form-grid"><select className="ac-select" value={network} onChange={(event) => setNetwork(event.target.value as Network)}><option value="moov">Moov Money</option><option value="mtn">MTN Mobile Money</option><option value="orange" disabled>Orange Money — indisponible pour retrait</option><option value="wave">Wave</option></select><input className="ac-input" inputMode="tel" placeholder="Numéro de réception" value={phone} onChange={(event) => setPhone(event.target.value)} /></div><p className="ac-text-sm">{NETWORK_HINTS[network]}</p><div className="ac-form-grid"><input className="ac-input" placeholder="Nom du compte (facultatif)" value={label} onChange={(event) => setLabel(event.target.value)} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="PIN wallet" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--dark" onClick={() => void handleSaveAccount()} disabled={busy || !phone}>Enregistrer le compte {slot}</button><p className="ac-text-xs">La compatibilité opérateur/numéro est contrôlée côté serveur. Le PIN ne quitte jamais cette opération sécurisée.</p></div></section>
    </div>}

    {panel === "overview" && <>
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><p className="ac-section-title">Activité récente</p><span className="ac-text-xs">Actualisation auto chaque minute et au retour sur l’écran</span></div>
      <div className="ac-list">{transactions.length === 0 && <p className="ac-text-sm">Aucun mouvement pour le moment.</p>}{transactions.map((transaction) => { const positive = transaction.transaction_type !== "debit"; return <div key={transaction.id} className="ac-row"><div className="ac-row__main"><span className="ac-row__title">{transactionLabel(transaction)}</span><span className="ac-row__meta">{transaction.reason || ""} · {formatDateShort(transaction.created_at)}</span></div><strong style={{ color: positive ? "var(--success)" : "var(--danger)" }}>{positive ? "+" : "−"}{formatFCFA(Math.abs(transaction.amount))}</strong></div>; })}</div>
      <div className="ac-card ac-card--pad ac-mt-8">
        <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><p className="ac-section-title">Historique des retraits</p><p className="ac-text-sm">Traçabilité des demandes et du compte qui a reçu les fonds.</p></div><span className="ac-badge ac-badge--info">{withdrawalHistory.length}</span></div>
        {withdrawalHistory.length === 0 && <p className="ac-text-sm">Aucun retrait enregistré.</p>}
        <div className="ac-list">{withdrawalHistory.map((withdrawal) => <details className="ac-row" key={withdrawal.request_id}>
          <summary className="ac-flex ac-justify-between ac-items-center" style={{ cursor: "pointer", listStyle: "none", gap: 12 }}>
            <span className="ac-row__main"><span className="ac-row__title">{WITHDRAWAL_STATUS_LABELS[withdrawal.status] ?? withdrawal.status}</span><span className="ac-row__meta">{NETWORK_SHORT_LABELS[withdrawal.network] ?? withdrawal.network} · {withdrawal.phone} · {formatDateTime(withdrawal.created_at)}</span></span>
            <strong style={{ color: withdrawal.status === "paid" ? "var(--success)" : withdrawal.status === "rejected" || withdrawal.status === "failed" ? "var(--danger)" : "var(--text)" }}>{formatFCFA(withdrawal.amount)}</strong>
          </summary>
          <div className="ac-text-sm ac-mt-8" style={{ display: "grid", gap: 6 }}>
            <span><strong>Numéro bénéficiaire :</strong> {withdrawal.phone}</span>
            <span><strong>Demande :</strong> #{withdrawal.request_id.slice(0, 8).toUpperCase()}</span>
            <span><strong>Dernière mise à jour :</strong> {formatDateTime(withdrawal.updated_at)}</span>
            {withdrawal.processed_at && <span><strong>Traitée le :</strong> {formatDateTime(withdrawal.processed_at)}</span>}
            {withdrawal.provider_reference && <span><strong>Référence FeexPay :</strong> {withdrawal.provider_reference}</span>}
            {withdrawal.rejection_reason && <span><strong>Motif :</strong> {withdrawal.rejection_reason}</span>}
            {withdrawal.audit_events.length > 0 && <div><strong>Journal des changements :</strong><ul className="ac-text-sm" style={{ margin: "6px 0 0 18px" }}>{withdrawal.audit_events.map((event, index) => <li key={`${withdrawal.request_id}-${index}`}>{event.from_status ? `${event.from_status} → ` : ""}{event.to_status} · {formatDateTime(event.created_at)}{event.reason ? ` · ${event.reason}` : ""}</li>)}</ul></div>}
          </div>
        </details>)}</div>
      </div>
    </>}
      </main>
    </div>
  </div>;
}
