import { useCallback, useEffect, useState } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { launchFeexPayPayout, listAdminWithdrawals, reviewAdminWithdrawal, type AdminWithdrawal } from "../../services/adminWithdrawalService";

const NETWORK_LABELS: Record<string, string> = { moov: "Moov Money", mtn: "MTN Mobile Money", orange: "Orange Money", wave: "Wave" };
const STATUS_LABELS: Record<AdminWithdrawal["status"], string> = { pending: "À traiter", processing: "En traitement", paid: "Payé", rejected: "Rejeté", failed: "Échec — clôturé" };

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

type AdminAction = "payout" | "rejected" | null;

function errorLabel(error?: string) {
  if (error?.includes("provider_reference_required")) return "La référence du prestataire manque; le paiement ne peut pas être confirmé.";
  if (error?.includes("withdrawal_reason_required")) return "Le motif est obligatoire pour un rejet.";
  if (error?.includes("payout_network_not_supported")) return "Le Payout FeexPay est actuellement configuré uniquement pour Moov CI.";
  if (error?.includes("payout_network_or_phone_not_supported")) return "Le réseau ou le numéro du bénéficiaire n’est pas compatible avec le Payout Moov CI.";
  if (error?.includes("invalid_payout_amount")) return "Le montant doit être un nombre entier d’au moins 100 FCFA pour le Payout FeexPay.";
  if (error?.includes("invalid_payout_phone")) return "Le numéro Moov CI enregistré est invalide; aucun payout n’a été lancé.";
  if (error?.includes("payout_already_started")) return "Une tentative FeexPay existe déjà. Le rejet est bloqué; vérifiez son statut au lieu de renvoyer le paiement.";
  if (error?.includes("payout_terminal_conflict")) return "FeexPay renvoie un statut contradictoire avec le retrait déjà clôturé. Une réconciliation manuelle est requise.";
  if (error?.includes("feexpay_environment_misconfigured")) return "La configuration FeexPay Sandbox/Production est incohérente; aucun payout n’a été lancé.";
  if (error?.includes("admin_required")) return "Votre compte administrateur n’est plus actif ou autorisé. Aucun payout n’a été lancé.";
  if (error?.includes("payout_backend_authorization_failed")) return "Le contrôle serveur de l’administrateur a échoué. Aucun paiement n’a été envoyé; contactez le support technique.";
  if (error?.includes("payout_reconciliation_attempt_required")) return "Aucune tentative persistée ne correspond à cette demande; la réconciliation est bloquée et aucun payout n’a été lancé.";
  if (error?.includes("provider_reference_mismatch")) return "La référence ne correspond pas à cette tentative FeexPay. Elle n’a pas été enregistrée.";
  if (error?.includes("provider_reference_invalid")) return "La référence FeexPay doit être valide et ne pas dépasser 256 caractères.";
  if (error?.includes("provider_status_invalid")) return "La réponse FeexPay est invalide. Les fonds restent réservés jusqu’à une vérification fiable.";
  if (error?.includes("provider_callback_mismatch")) return "Le callback FeexPay ne correspond pas à cette tentative; aucun statut n’a été confirmé.";
  if (error?.includes("provider_status_unavailable")) return "FeexPay ne permet pas de vérifier le statut maintenant. Les fonds restent réservés; aucun renvoi automatique n’a lieu.";
  if (error?.includes("provider_phone_mismatch")) return "Le bénéficiaire retourné par FeexPay ne correspond pas au numéro Moov enregistré. Le retrait reste en réconciliation.";
  if (error?.includes("provider_amount_mismatch")) return "Le montant retourné par FeexPay est incohérent. Le retrait reste en réconciliation.";
  if (error?.includes("wallet_client_update_required")) return "Actualisez l’application pour sécuriser votre prochaine opération wallet.";
  if (error?.includes("payout_rpc_upgrade_required")) return "Le serveur payout est en cours de mise à jour; aucun nouvel envoi n’a été effectué.";
  if (error?.includes("invalid_withdrawal_transition")) return "Cette transition n’est pas autorisée depuis le statut actuel.";
  if (error?.includes("withdrawal_terminal_state")) return "Cette demande est clôturée. Toute nouvelle tentative exige une nouvelle demande.";
  return error ?? "Opération impossible.";
}

export default function AdminWithdrawals() {
  const [statusFilter, setStatusFilter] = useState("pending");
  const [items, setItems] = useState<AdminWithdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [action, setAction] = useState<AdminAction>(null);
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<{ type: "success" | "danger" | "info"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await listAdminWithdrawals(statusFilter));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger les retraits.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  function startAction(item: AdminWithdrawal, next: AdminAction) {
    setActionId(item.id);
    setAction(next);
    setReason("");
    setNotice(null);
  }

  function cancelAction() {
    setActionId(null);
    setAction(null);
    setReason("");
  }

  async function submitAction(item: AdminWithdrawal) {
    if (!action || submitting) return;
    if (action === "payout") {
      setSubmitting(true);
      try {
        const result = await launchFeexPayPayout(item.id);
        if (!result.ok) {
          setNotice({ type: "danger", text: errorLabel(result.error) });
          return;
        }
        const normalizedStatus = result.status?.toLowerCase();
        const text = normalizedStatus === "successful" || normalizedStatus === "paid"
          ? "FeexPay a confirmé le crédit; le retrait est marqué payé."
          : normalizedStatus === "failed"
          ? "FeexPay a confirmé l’échec; les fonds réservés ont été recrédités une seule fois."
          : "Le serveur a enregistré ou vérifié la tentative. Une tentative existante n’est pas renvoyée automatiquement.";
        const type = normalizedStatus === "successful" || normalizedStatus === "paid"
          ? "success"
          : normalizedStatus === "failed"
          ? "danger"
          : "info";
        setNotice({ type, text });
        cancelAction();
        await refresh();
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!reason.trim()) {
      setNotice({ type: "danger", text: "Le motif est obligatoire pour cette décision." });
      return;
    }
    setSubmitting(true);
    try {
      const result = await reviewAdminWithdrawal(item.id, "rejected", reason);
      if (!result.ok) {
        setNotice({ type: "danger", text: errorLabel(result.error) });
        return;
      }
      setNotice({ type: "success", text: "Rejet enregistré et fonds recrédités conformément à la demande." });
      cancelAction();
      await refresh();
    } finally {
      setSubmitting(false);
    }
  }

  return <div className="ac-admin-withdrawals">
    <div className="ac-card ac-card--pad ac-mb-8">
      <div className="ac-flex ac-justify-between ac-items-center ac-flex-wrap ac-gap-8">
        <div>
          <h2 className="ac-section-title">Centre des retraits</h2>
          <p className="ac-text-sm">Les statuts payé/échec proviennent uniquement d’une vérification FeexPay. Chaque décision est auditée.</p>
        </div>
        <div className="ac-flex ac-gap-8">
          <select className="ac-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="pending">À traiter</option>
            <option value="processing">En traitement</option>
            <option value="failed">Échecs clôturés</option>
            <option value="paid">Payés</option>
            <option value="rejected">Rejetés</option>
            <option value="all">Tous les statuts</option>
          </select>
          <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void refresh()} disabled={loading}>Actualiser</button>
        </div>
      </div>
    </div>

      {notice && <div className={`ac-alert ac-alert--${notice.type} ac-mb-8`} role="status">{notice.text}</div>}
      {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={() => void refresh()}>Réessayer</button></div>}
      <div className="ac-alert ac-alert--info ac-mb-8" role="note">Chaque retrait affiche son bénéficiaire, sa référence FeexPay, son état de traitement et son journal d’audit. Les payloads sensibles et les PIN ne sont jamais exposés.</div>
      {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : items.length === 0 ? <div className="ac-empty"><div className="ac-empty__icon">✓</div><div className="ac-empty__title">Aucune demande dans cette file</div></div> : (
      <div className="ac-admin-withdrawals__list">
        {items.map((item) => {
          const editing = actionId === item.id;
          const isMoov = item.network === "moov";
          return <article className="ac-card ac-card--pad ac-admin-withdrawal-card" key={item.id}>
            <div className="ac-flex ac-justify-between ac-items-center ac-gap-8">
              <div>
                <span className="ac-row__title">{item.owner_name || "Profil sans nom"}</span>
                <span className="ac-row__meta">Demande #{item.id.slice(0, 8).toUpperCase()} · {formatDateShort(item.created_at)}</span>
              </div>
              <span className={`ac-badge ac-badge--${item.status === "pending" ? "warning" : item.status === "paid" ? "success" : item.status === "rejected" || item.status === "failed" ? "danger" : "brand"}`}>{STATUS_LABELS[item.status]}</span>
            </div>
            <div className="ac-admin-withdrawal-card__grid">
              <div><span className="ac-text-xs">Montant</span><strong>{formatFCFA(item.amount)}</strong></div>
              <div><span className="ac-text-xs">Réception</span><strong>{NETWORK_LABELS[item.network] ?? item.network}</strong><span className="ac-text-sm">{item.phone}</span></div>
              <div><span className="ac-text-xs">Contact</span><span className="ac-text-sm">{item.owner_email ?? item.owner_phone ?? "Non renseigné"}</span></div>
            </div>
            {item.provider_reference && <p className="ac-text-sm ac-mt-8">Référence FeexPay : <code>{item.provider_reference}</code></p>}
            {item.rejection_reason && <div className="ac-alert ac-alert--warning ac-mt-8"><strong>Motif :</strong> {item.rejection_reason}</div>}
            <details className="ac-card ac-card--muted ac-card--pad ac-mt-8">
              <summary style={{ cursor: "pointer", fontWeight: 700 }}>Voir les détails de traçabilité</summary>
              <div className="ac-text-sm ac-mt-8" style={{ display: "grid", gap: 6 }}>
                <span><strong>Numéro bénéficiaire :</strong> {item.phone}</span>
                <span><strong>Créée le :</strong> {formatDateTime(item.created_at)}</span>
                <span><strong>Mise à jour :</strong> {formatDateTime(item.updated_at)}</span>
                {item.processed_at && <span><strong>Traitée le :</strong> {formatDateTime(item.processed_at)}</span>}
                {item.payout_attempt_id && <span><strong>Tentative payout :</strong> #{item.payout_attempt_id.slice(0, 8).toUpperCase()} · {item.payout_status ?? "—"}</span>}
                {item.payout_reference && <span><strong>Référence payout :</strong> {item.payout_reference}</span>}
                {item.payout_last_error && <span><strong>Dernière erreur fournisseur :</strong> {item.payout_last_error}</span>}
                {item.audit_events && item.audit_events.length > 0 && <div><strong>Journal d’audit :</strong><ul className="ac-text-sm" style={{ margin: "6px 0 0 18px" }}>{item.audit_events.map((event, index) => <li key={`${item.id}-audit-${index}`}>{event.from_status ? `${event.from_status} → ` : ""}{event.to_status} · {formatDateTime(event.created_at)}{event.actor_type ? ` · ${event.actor_type}` : ""}{event.reason ? ` · ${event.reason}` : ""}</li>)}</ul></div>}
              </div>
            </details>
            {editing ? <div className="ac-admin-withdrawal-card__form">
              <strong>{action === "payout" ? "Traiter / vérifier via FeexPay" : "Rejeter la demande avant tout envoi"}</strong>
              {action === "rejected" && <textarea className="ac-input" rows={3} placeholder="Motif obligatoire" value={reason} onChange={(event) => setReason(event.target.value)} />}
              {action === "rejected" && <p className="ac-text-sm">Le rejet est refusé par la base dès qu’une tentative Payout existe. Un échec après envoi doit être confirmé par FeexPay.</p>}
              {action === "payout" && <p className="ac-text-sm">Le numéro et le montant sont contrôlés côté serveur. Toute tentative persistée est réconciliée par le backend, sans renvoi automatique.</p>}
              <div className="ac-flex ac-gap-8">
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void submitAction(item)} disabled={submitting}>{action === "payout" ? "Traiter / vérifier" : "Confirmer le rejet"}</button>
                <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={cancelAction} disabled={submitting}>Annuler</button>
              </div>
            </div> : <div className="ac-flex ac-gap-8 ac-mt-16 ac-flex-wrap">
              {item.status === "pending" && <>
                {isMoov && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "payout")}>Traiter / vérifier via FeexPay</button>}
                {!isMoov && <p className="ac-text-sm">Le payout automatique FeexPay est configuré uniquement pour Moov CI.</p>}
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "rejected")}>Rejeter avant tout envoi</button>
              </>}
              {item.status === "processing" && <>
                {isMoov && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "payout")}>Traiter / vérifier via FeexPay</button>}
                {!isMoov && <p className="ac-text-sm">Aucun payout automatique n’est disponible pour ce réseau.</p>}
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "rejected")}>Rejeter avant tout envoi</button>
              </>}
              {item.status === "failed" && <p className="ac-text-sm">Échec confirmé par FeexPay; les fonds ont été recrédités. Une nouvelle tentative exige une nouvelle demande.</p>}
            </div>}
          </article>;
        })}
      </div>
    )}
  </div>;
}
