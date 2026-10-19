import { useCallback, useEffect, useState } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { launchFeexPayPayout, listAdminWithdrawals, reviewAdminWithdrawal, type AdminWithdrawal } from "../../services/adminWithdrawalService";

const NETWORK_LABELS: Record<string, string> = { moov: "Moov Money", mtn: "MTN Mobile Money", orange: "Orange Money", wave: "Wave" };
const STATUS_LABELS: Record<AdminWithdrawal["status"], string> = { pending: "À traiter", processing: "En traitement", paid: "Payé", rejected: "Rejeté", failed: "Échec — clôturé" };

type AdminAction = "launch" | "rejected" | null;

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
  const [notice, setNotice] = useState<{ type: "success" | "danger"; text: string } | null>(null);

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
    if (!action) return;
    if (action === "launch") {
      const result = await launchFeexPayPayout(item.id);
      if (!result.ok) {
        setNotice({ type: "danger", text: errorLabel(result.error) });
        return;
      }
      const text = result.status === "successful" || result.status === "paid"
        ? "FeexPay a confirmé le crédit; le retrait est marqué payé."
        : result.status === "failed"
        ? "FeexPay a confirmé l’échec; les fonds réservés ont été recrédités une seule fois."
        : "Le statut FeexPay reste en vérification/réconciliation. Aucun second payout ne sera envoyé automatiquement.";
      setNotice({ type: "success", text });
      cancelAction();
      await refresh();
      return;
    }

    if (!reason.trim()) {
      setNotice({ type: "danger", text: "Le motif est obligatoire pour cette décision." });
      return;
    }
    const result = await reviewAdminWithdrawal(item.id, "rejected", reason);
    if (!result.ok) {
      setNotice({ type: "danger", text: errorLabel(result.error) });
      return;
    }
    setNotice({ type: "success", text: "Rejet enregistré et fonds recrédités conformément à la demande." });
    cancelAction();
    await refresh();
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

    {notice && <div className={`ac-alert ac-alert--${notice.type === "success" ? "success" : "danger"} ac-mb-8`} role="status">{notice.text}</div>}
    {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={() => void refresh()}>Réessayer</button></div>}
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
            {editing ? <div className="ac-admin-withdrawal-card__form">
              <strong>{action === "launch" ? "Lancer ou vérifier le Payout FeexPay" : "Rejeter la demande avant tout envoi"}</strong>
              {action === "rejected" && <textarea className="ac-input" rows={3} placeholder="Motif obligatoire" value={reason} onChange={(event) => setReason(event.target.value)} />}
              {action === "rejected" && <p className="ac-text-sm">Le rejet est refusé par la base dès qu’une tentative Payout a été créée. Un échec après envoi doit être confirmé par FeexPay.</p>}
              {action === "launch" && <p className="ac-text-sm">Le numéro, le montant et la référence seront contrôlés côté serveur. Si une tentative existe déjà, seule une relecture de statut sera effectuée; aucun second payout ne sera soumis.</p>}
              <div className="ac-flex ac-gap-8">
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void submitAction(item)}>{action === "launch" ? "Lancer / vérifier" : "Confirmer le rejet"}</button>
                <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={cancelAction}>Annuler</button>
              </div>
            </div> : <div className="ac-flex ac-gap-8 ac-mt-16 ac-flex-wrap">
              {item.status === "pending" && <>
                {isMoov && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "launch")}>Lancer Payout FeexPay</button>}
                {!isMoov && <p className="ac-text-sm">Le payout automatique FeexPay est configuré uniquement pour Moov CI.</p>}
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "rejected")}>Rejeter</button>
              </>}
              {item.status === "processing" && <>
                {isMoov && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "launch")}>Vérifier / poursuivre Payout FeexPay</button>}
                {!isMoov && <p className="ac-text-sm">Aucun payout automatique n’est disponible pour ce réseau.</p>}
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "rejected")}>Rejeter avant envoi</button>
              </>}
              {item.status === "failed" && <p className="ac-text-sm">Échec confirmé par FeexPay; les fonds ont été recrédités. Une nouvelle tentative exige une nouvelle demande.</p>}
            </div>}
          </article>;
        })}
      </div>
    )}
  </div>;
}
