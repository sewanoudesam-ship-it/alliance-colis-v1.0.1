import { useCallback, useEffect, useState } from "react";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { launchFeexPayPayout, listAdminWithdrawals, reviewAdminWithdrawal, type AdminWithdrawal } from "../../services/adminWithdrawalService";

const NETWORK_LABELS: Record<string, string> = { moov: "Moov Money", mtn: "MTN Mobile Money", orange: "Orange Money", wave: "Wave" };
const STATUS_LABELS: Record<AdminWithdrawal["status"], string> = { pending: "À traiter", processing: "En traitement", paid: "Payé", rejected: "Rejeté", failed: "Échec — clôturé" };

function errorLabel(error?: string) {
  if (error?.includes("provider_reference_required")) return "La référence du prestataire est obligatoire pour confirmer un paiement.";
  if (error?.includes("withdrawal_reason_required")) return "Le motif est obligatoire pour un rejet ou un échec.";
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
  const [action, setAction] = useState<"processing" | "launch" | "paid" | "rejected" | "failed" | null>(null);
  const [reason, setReason] = useState("");
  const [providerReference, setProviderReference] = useState("");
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

  function startAction(item: AdminWithdrawal, next: typeof action) {
    setActionId(item.id);
    setAction(next);
    setReason("");
    setProviderReference(item.provider_reference ?? "");
    setNotice(null);
  }

  function cancelAction() {
    setActionId(null);
    setAction(null);
    setReason("");
    setProviderReference("");
  }

  async function submitAction(item: AdminWithdrawal) {
    if (!action) return;
    if (action === "launch") {
      const result = await launchFeexPayPayout(item.id);
      if (!result.ok) { setNotice({ type: "danger", text: errorLabel(result.error) }); return; }
      setNotice({ type: "success", text: result.status === "reconciliation_pending" ? "Payout lancé ; confirmation FeexPay en attente." : "Payout lancé et contrôlé par FeexPay." });
      cancelAction();
      await refresh();
      return;
    }
    if ((action === "rejected" || action === "failed") && !reason.trim()) {
      setNotice({ type: "danger", text: "Le motif est obligatoire pour cette décision." });
      return;
    }
    if (action === "paid" && !providerReference.trim()) {
      setNotice({ type: "danger", text: "La référence du prestataire est obligatoire." });
      return;
    }
    const result = await reviewAdminWithdrawal(item.id, action, reason, providerReference);
    if (!result.ok) {
      setNotice({ type: "danger", text: errorLabel(result.error) });
      return;
    }
    setNotice({
      type: "success",
      text: action === "paid"
        ? "Retrait marqué comme payé et journalisé."
        : action === "processing"
          ? "Retrait passé en traitement."
          : "Décision enregistrée et fonds traités conformément au statut.",
    });
    cancelAction();
    await refresh();
  }

  return <div className="ac-admin-withdrawals">
    <div className="ac-card ac-card--pad ac-mb-8">
      <div className="ac-flex ac-justify-between ac-items-center ac-flex-wrap ac-gap-8">
        <div>
          <h2 className="ac-section-title">Centre des retraits</h2>
          <p className="ac-text-sm">Chaque décision est contrôlée côté serveur et inscrite dans l’audit.</p>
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
            {item.rejection_reason && <div className="ac-alert ac-alert--warning ac-mt-8"><strong>Motif :</strong> {item.rejection_reason}</div>}
            {editing ? <div className="ac-admin-withdrawal-card__form">
              <strong>{action === "launch" ? "Lancer le Payout FeexPay" : action === "paid" ? "Confirmer le paiement" : action === "processing" ? "Passer en traitement" : action === "rejected" ? "Rejeter la demande" : "Déclarer l’échec"}</strong>
              {(action === "rejected" || action === "failed") && <textarea className="ac-input" rows={3} placeholder="Motif obligatoire" value={reason} onChange={(event) => setReason(event.target.value)} />}
              {action === "paid" && <input className="ac-input" placeholder="Référence du prestataire obligatoire" value={providerReference} onChange={(event) => setProviderReference(event.target.value)} />}
              {action === "processing" && <p className="ac-text-sm">Le montant reste réservé. Le paiement ne sera pas considéré comme effectué avant la référence du prestataire.</p>}
              {action === "launch" && <p className="ac-text-sm">L’appel Moov sera vérifié par le statut fournisseur. Une réponse inconnue reste en réconciliation, jamais en payé.</p>}
              <div className="ac-flex ac-gap-8">
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void submitAction(item)}>Confirmer</button>
                <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={cancelAction}>Annuler</button>
              </div>
            </div> : <div className="ac-flex ac-gap-8 ac-mt-16 ac-flex-wrap">
              {item.status === "pending" && <>
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "processing")}>Prendre en charge</button>
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "rejected")}>Rejeter</button>
              </>}
              {item.status === "processing" && <>
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "launch")}>Lancer Payout FeexPay</button>
                <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => startAction(item, "paid")}>Confirmer payé</button>
                <button type="button" className="ac-btn ac-btn--danger ac-btn--sm" onClick={() => startAction(item, "failed")}>Déclarer échec</button>
              </>}
              {item.status === "failed" && <p className="ac-text-sm">Demande clôturée et fonds restitués. Une nouvelle tentative doit créer une nouvelle demande.</p>}
            </div>}
          </article>;
        })}
      </div>
    )}
  </div>;
}
