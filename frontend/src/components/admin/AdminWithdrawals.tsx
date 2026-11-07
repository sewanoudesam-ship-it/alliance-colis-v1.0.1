import { useCallback, useEffect, useState } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import {
  launchFeexPayPayout,
  listAdminWithdrawals,
  type AdminWithdrawal,
} from "../../services/adminWithdrawalService";

const NETWORK_LABELS: Record<string, string> = {
  moov: "Moov Money",
  mtn: "MTN Mobile Money",
  orange: "Orange Money",
  wave: "Wave",
};
const STATUS_LABELS: Record<AdminWithdrawal["status"], string> = {
  pending: "En attente",
  processing: "Versement en cours",
  paid: "Crédit confirmé",
  rejected: "Refusé (ancien)",
  failed: "Échec — fonds recrédités",
};

function formatDateTime(value?: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function errorLabel(error?: string) {
  if (error?.includes("payout_reconciliation_attempt_required")) {
    return "Aucune tentative de versement n’est enregistrée pour cette demande. Aucun nouveau paiement n’a été envoyé.";
  }
  if (error?.includes("payout_actor_unauthorized") || error?.includes("admin_required")) {
    return "La session administrateur n’est plus autorisée.";
  }
  if (error?.includes("payout_network_not_supported") || error?.includes("payout_network_or_phone_not_supported")) {
    return "Le réseau ou le numéro n’est pas pris en charge pour un versement automatique.";
  }
  if (error?.includes("feexpay_environment_misconfigured") || error?.includes("payout_sandbox_only")) {
    return "Le serveur n’est pas configuré pour le traitement de test. Aucun versement n’a été lancé.";
  }
  if (error?.includes("provider_status_unavailable")) {
    return "Le statut n’est pas disponible. Les fonds restent réservés; la vérification pourra être relancée.";
  }
  if (error?.includes("payout_terminal_conflict")) {
    return "Le statut reçu contredit une clôture déjà enregistrée. Une vérification opérateur est requise.";
  }
  if (error?.includes("withdrawal_terminal_state")) {
    return "Cette demande est clôturée et ne peut pas être relancée.";
  }
  return error ?? "Opération impossible.";
}

export default function AdminWithdrawals() {
  const [statusFilter, setStatusFilter] = useState("processing");
  const [items, setItems] = useState<AdminWithdrawal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{
    type: "success" | "danger" | "info";
    text: string;
  } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await listAdminWithdrawals(statusFilter));
    } catch (cause) {
      setError(cause instanceof Error
        ? cause.message
        : "Impossible de charger les retraits.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  async function reconcile(item: AdminWithdrawal) {
    if (checkingId || !item.payout_attempt_id) return;
    setCheckingId(item.id);
    setNotice(null);
    try {
      const result = await launchFeexPayPayout(item.id);
      if (!result.ok) {
        setNotice({ type: "danger", text: errorLabel(result.error) });
        return;
      }
      const status = result.status?.toLowerCase();
      const text = status === "paid" || status === "successful"
        ? "Le crédit est confirmé et le statut du retrait a été actualisé."
        : status === "failed"
        ? "L’échec est confirmé; les fonds réservés ont été recrédités une seule fois."
        : "Vérification effectuée. Aucune nouvelle tentative de versement n’a été créée.";
      setNotice({
        type: status === "paid" || status === "successful"
          ? "success"
          : status === "failed"
          ? "danger"
          : "info",
        text,
      });
      await refresh();
    } finally {
      setCheckingId(null);
    }
  }

  return <div className="ac-admin-withdrawals">
    <div className="ac-card ac-card--pad ac-mb-8">
      <div className="ac-flex ac-justify-between ac-items-center ac-flex-wrap ac-gap-8">
        <div>
          <h2 className="ac-section-title">Suivi des retraits</h2>
          <p className="ac-text-sm">Les nouvelles demandes sont envoyées automatiquement après confirmation du titulaire. Cette page sert au suivi et à la vérification d’une tentative existante; elle ne permet ni approbation manuelle ni nouvel envoi.</p>
        </div>
        <div className="ac-flex ac-gap-8">
          <select className="ac-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
            <option value="pending">En attente</option>
            <option value="processing">Versements en cours</option>
            <option value="failed">Échecs clôturés</option>
            <option value="paid">Crédits confirmés</option>
            <option value="rejected">Refusés (anciens)</option>
            <option value="all">Tous les statuts</option>
          </select>
          <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void refresh()} disabled={loading}>Actualiser</button>
        </div>
      </div>
    </div>

    {notice && <div className={`ac-alert ac-alert--${notice.type} ac-mb-8`} role="status">{notice.text}</div>}
    {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={() => void refresh()}>Réessayer</button></div>}
    <div className="ac-alert ac-alert--info ac-mb-8" role="note">Les retraits normaux sont lancés et confirmés automatiquement. Cette file sert uniquement au suivi des incidents, réponses ambiguës et perturbations réseau; la vérification ne renvoie jamais un second versement.</div>

    {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : items.length === 0 ? <div className="ac-empty"><div className="ac-empty__icon">✓</div><div className="ac-empty__title">Aucune demande dans cette file</div></div> : (
      <div className="ac-admin-withdrawals__list">
        {items.map((item) => {
          const tone = item.status === "paid" ? "success"
            : item.status === "failed" || item.status === "rejected" ? "danger"
            : item.status === "pending" ? "warning" : "brand";
          return <article className="ac-card ac-card--pad ac-admin-withdrawal-card" key={item.id}>
            <div className="ac-flex ac-justify-between ac-items-center ac-gap-8">
              <div>
                <span className="ac-row__title">{item.owner_name || "Profil sans nom"}</span>
                <span className="ac-row__meta">Demande #{item.id.slice(0, 8).toUpperCase()} · {formatDateShort(item.created_at)}</span>
              </div>
              <span className={`ac-badge ac-badge--${tone}`}>{STATUS_LABELS[item.status]}</span>
            </div>
            <div className="ac-admin-withdrawal-card__grid">
              <div><span className="ac-text-xs">Montant</span><strong>{formatFCFA(item.amount)}</strong></div>
              <div><span className="ac-text-xs">Réception</span><strong>{NETWORK_LABELS[item.network] ?? item.network}</strong><span className="ac-text-sm">{item.phone}</span></div>
              <div><span className="ac-text-xs">Contact</span><span className="ac-text-sm">{item.owner_email ?? item.owner_phone ?? "Non renseigné"}</span></div>
            </div>
            {item.provider_reference && <p className="ac-text-sm ac-mt-8">Référence de transaction : <code>{item.provider_reference}</code></p>}
            {item.rejection_reason && <div className="ac-alert ac-alert--warning ac-mt-8"><strong>Motif :</strong> {item.rejection_reason}</div>}
            <details className="ac-card ac-card--muted ac-card--pad ac-mt-8">
              <summary style={{ cursor: "pointer", fontWeight: 700 }}>Voir les détails de traçabilité</summary>
              <div className="ac-text-sm ac-mt-8" style={{ display: "grid", gap: 6 }}>
                <span><strong>Numéro bénéficiaire :</strong> {item.phone}</span>
                <span><strong>Créée le :</strong> {formatDateTime(item.created_at)}</span>
                <span><strong>Mise à jour :</strong> {formatDateTime(item.updated_at)}</span>
                {item.processed_at && <span><strong>Traitée le :</strong> {formatDateTime(item.processed_at)}</span>}
                {item.payout_attempt_id && <span><strong>Tentative de versement :</strong> #{item.payout_attempt_id.slice(0, 8).toUpperCase()} · {item.payout_status ?? "—"}</span>}
                {item.payout_reference && <span><strong>Référence :</strong> {item.payout_reference}</span>}
                {item.payout_last_error && <span><strong>Détail technique :</strong> {item.payout_last_error}</span>}
                {item.audit_events && item.audit_events.length > 0 && <div><strong>Journal d’audit :</strong><ul className="ac-text-sm" style={{ margin: "6px 0 0 18px" }}>{item.audit_events.map((event, index) => <li key={`${item.id}-audit-${index}`}>{event.from_status ? `${event.from_status} → ` : ""}{event.to_status} · {formatDateTime(event.created_at)}{event.actor_type ? ` · ${event.actor_type}` : ""}{event.reason ? ` · ${event.reason}` : ""}</li>)}</ul></div>}
              </div>
            </details>
            {item.status === "pending" && <p className="ac-text-sm ac-mt-8">Demande sans tentative persistée. Le lancement automatique doit être vérifié côté session du titulaire; aucune approbation financière manuelle n’est proposée ici.</p>}
            {item.status === "processing" && <div className="ac-flex ac-justify-between ac-items-center ac-gap-8 ac-mt-16 ac-flex-wrap">
              <p className="ac-text-sm">La vérification consulte uniquement la tentative persistée et ne renvoie pas un second versement.</p>
              {item.payout_attempt_id && <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void reconcile(item)} disabled={checkingId !== null}>{checkingId === item.id ? "Vérification…" : "Vérifier le statut"}</button>}
            </div>}
            {item.status === "failed" && <p className="ac-text-sm ac-mt-8">Échec confirmé; les fonds réservés ont été recrédités. Le titulaire devra soumettre une nouvelle demande pour réessayer.</p>}
          </article>;
        })}
      </div>
    )}
  </div>;
}
