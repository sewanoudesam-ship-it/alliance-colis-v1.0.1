import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Wallet } from "../../types";
import {
  getWalletSummary,
  getWalletPinStatus,
  listWithdrawalAccounts,
  requestWalletWithdrawal,
  saveWithdrawalAccount,
  setWalletPin,
  type WalletTransaction,
  type WithdrawalAccount,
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
  return transaction.reason || "Mouvement financier";
}

function friendlyError(error?: string) {
  if (!error) return "Une erreur est survenue. Réessayez.";
  if (error.includes("wallet_pin_required")) return "Configurez d’abord votre PIN wallet à 5 chiffres.";
  if (error.includes("authentication_required")) return "Votre session a expiré. Déconnectez-vous puis reconnectez-vous avant de configurer le PIN.";
  if (error.includes("wallet_role_required")) return "Ce compte n’a pas encore de portefeuille vendeur ou coursier actif.";
  if (error.includes("pin_configuration_unconfirmed")) return "Le serveur n’a pas confirmé la configuration. Actualisez le portefeuille puis réessayez.";
  if (error.includes("wallet_pin_temporarily_locked")) return "PIN temporairement verrouillé après plusieurs erreurs. Réessayez dans 15 minutes.";
  if (error.includes("invalid_wallet_pin")) return "PIN incorrect. Vérifiez votre code à 5 chiffres.";
  if (error.includes("invalid_withdrawal_phone_prefix")) return "Le préfixe ne correspond pas au réseau choisi.";
  if (error.includes("invalid_wave_phone")) return "Le numéro Wave doit contenir 10 chiffres.";
  if (error.includes("insufficient_available_balance")) return "Le montant dépasse votre solde disponible.";
  if (error.includes("withdrawal_account_limit")) return "Vous pouvez enregistrer au maximum 4 comptes.";
  return error;
}

export default function WalletPanel({ wallet, transactions, loading, error, onRetry }: Props) {
  const [pendingBalance, setPendingBalance] = useState(0);
  const [deliverySplit, setDeliverySplit] = useState<DeliverySplit | null>(null);
  const [accounts, setAccounts] = useState<WithdrawalAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [panel, setPanel] = useState<"overview" | "withdraw">("overview");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [pinConfigured, setPinConfigured] = useState(false);
  const [slot, setSlot] = useState(1);
  const [network, setNetwork] = useState<Network>("moov");
  const [phone, setPhone] = useState("");
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "danger"; text: string } | null>(null);
  const refreshInProgress = useRef(false);
  const onRetryRef = useRef(onRetry);

  const loadFinancialData = useCallback(async () => {
    const [summary, savedAccounts, pinStatus, commissionSetting] = await Promise.all([
      getWalletSummary(),
      listWithdrawalAccounts(),
      getWalletPinStatus(),
      supabase.from("system_settings").select("value").eq("key", "courier_commission").maybeSingle(),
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

  const selectedAccount = useMemo(() => accounts.find((account) => account.id === selectedAccountId) ?? accounts[0], [accounts, selectedAccountId]);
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
    setBusy(true); const result = await setWalletPin(pin); setBusy(false);
    if (!result.ok) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
    setPinConfigured(true); setPin(""); setPinConfirm(""); setNotice({ type: "success", text: "PIN wallet activé. Il sera demandé pour chaque action sensible." });
  }

  async function handleSaveAccount() {
    setBusy(true); const result = await saveWithdrawalAccount(slot, network, phone, label, pin); setBusy(false);
    if (!result.ok) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
    await loadFinancialData(); setPhone(""); setLabel(""); setPin(""); setNotice({ type: "success", text: `${NETWORK_LABELS[network]} enregistré dans le compte ${slot}.` });
  }

  async function handleWithdraw() {
    if (!selectedAccount) { setNotice({ type: "danger", text: "Sélectionnez un compte de réception." }); return; }
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) { setNotice({ type: "danger", text: "Saisissez un montant de retrait valide." }); return; }
    setBusy(true); const result = await requestWalletWithdrawal(selectedAccount.id, value, pin); setBusy(false);
    if (result.error || !result.data) { setNotice({ type: "danger", text: friendlyError(result.error) }); return; }
    setAmount(""); setPin(""); await refreshWallet(); setNotice({ type: "success", text: "Demande enregistrée. Vos fonds sont réservés et seront traités par l’administration." });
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
    <div className="ac-wallet__actions"><button type="button" className={`ac-btn ${panel === "overview" ? "ac-btn--dark" : "ac-btn--outline"}`} onClick={() => setPanel("overview")}>Vue d’ensemble</button><button type="button" className={`ac-btn ${panel === "withdraw" ? "ac-btn--primary" : "ac-btn--outline"}`} onClick={() => setPanel("withdraw")}>Retirer mes gains</button></div>
    {notice && <div className={`ac-alert ac-alert--${notice.type === "success" ? "success" : "danger"}`} role="status">{notice.text}</div>}

    {panel === "withdraw" && <div className="ac-wallet__withdraw ac-card ac-card--pad">
      <div className="ac-section-title">Retirer mes gains</div>
      <p className="ac-text-sm">Choisissez l’un de vos comptes vérifiés. Une demande de retrait est réservée immédiatement puis traitée de façon sécurisée.</p>
      {!pinConfigured && <div className="ac-wallet__security"><strong>Activez votre PIN wallet</strong><p className="ac-text-sm">Ce code à 5 chiffres protège l’ajout de comptes et chaque retrait.</p><div className="ac-form-grid"><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="Nouveau PIN (5 chiffres)" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="Confirmer le PIN" value={pinConfirm} onChange={(event) => setPinConfirm(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--primary ac-mt-8" onClick={() => void handleSetPin()} disabled={busy}>Activer le PIN</button></div>}
      {accounts.length > 0 ? <><label className="ac-field"><span className="ac-field__label">Compte de réception</span><select className="ac-select" value={selectedAccount?.id ?? ""} onChange={(event) => { setSelectedAccountId(event.target.value); setNotice(null); }}><option value="">Sélectionner un compte</option>{accounts.map((account) => <option key={account.id} value={account.id}>{NETWORK_LABELS[account.network]} · {account.phone}</option>)}</select></label><div className="ac-form-grid"><input className="ac-input" inputMode="decimal" placeholder="Montant à retirer" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.]/g, ""))} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="PIN wallet" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--primary ac-btn--block ac-mt-8" onClick={() => void handleWithdraw()} disabled={busy || available <= 0}>Confirmer le retrait</button></> : <div className="ac-alert ac-alert--warning">Ajoutez d’abord un compte de réception sécurisé ci-dessous.</div>}
    </div>}

    <div className="ac-wallet__accounts ac-card ac-card--pad"><div className="ac-flex ac-justify-between ac-items-center"><div><div className="ac-section-title">Comptes de réception</div><p className="ac-text-sm">Jusqu’à 4 comptes Mobile Money autorisés.</p></div><span className="ac-badge ac-badge--info">{accounts.length}/4</span></div><div className="ac-wallet__account-list">{[1, 2, 3, 4].map((accountSlot) => { const account = accounts.find((item) => item.slot === accountSlot); return <div className="ac-wallet-account" key={accountSlot}><span className="ac-wallet-account__slot">{accountSlot}</span>{account ? <div className="ac-wallet-account__main"><strong>{NETWORK_LABELS[account.network]}</strong><span>{account.phone}{account.label ? ` · ${account.label}` : ""}</span></div> : <span className="ac-text-sm">Compte non configuré</span>}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => { setSlot(accountSlot); if (account) { setNetwork(account.network); setPhone(account.phone); setLabel(account.label ?? ""); } }}>Configurer</button></div>; })}</div><div className="ac-wallet__account-form"><div className="ac-form-grid"><select className="ac-select" value={network} onChange={(event) => setNetwork(event.target.value as Network)}><option value="moov">Moov Money</option><option value="mtn">MTN Mobile Money</option><option value="orange">Orange Money</option><option value="wave">Wave</option></select><input className="ac-input" inputMode="tel" placeholder="Numéro de réception" value={phone} onChange={(event) => setPhone(event.target.value)} /></div><p className="ac-text-sm">{NETWORK_HINTS[network]}</p><div className="ac-form-grid"><input className="ac-input" placeholder="Nom du compte (facultatif)" value={label} onChange={(event) => setLabel(event.target.value)} /><input className="ac-input" inputMode="numeric" maxLength={5} type="password" placeholder="PIN wallet" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))} /></div><button type="button" className="ac-btn ac-btn--dark" onClick={() => void handleSaveAccount()} disabled={busy || !phone}>Enregistrer le compte {slot}</button><p className="ac-text-xs">La compatibilité opérateur/numéro est contrôlée côté serveur. Le PIN ne quitte jamais cette opération sécurisée.</p></div></div>

    {panel === "overview" && <><div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><p className="ac-section-title">Activité récente</p><span className="ac-text-xs">Actualisation auto chaque minute et au retour sur l’écran</span></div><div className="ac-list">{transactions.length === 0 && <p className="ac-text-sm">Aucun mouvement pour le moment.</p>}{transactions.map((transaction) => { const positive = transaction.transaction_type !== "debit"; return <div key={transaction.id} className="ac-row"><div className="ac-row__main"><span className="ac-row__title">{transactionLabel(transaction)}</span><span className="ac-row__meta">{transaction.reason || ""} · {formatDateShort(transaction.created_at)}</span></div><strong style={{ color: positive ? "var(--success)" : "var(--danger)" }}>{positive ? "+" : "−"}{formatFCFA(Math.abs(transaction.amount))}</strong></div>; })}</div></>}
  </div>;
}
