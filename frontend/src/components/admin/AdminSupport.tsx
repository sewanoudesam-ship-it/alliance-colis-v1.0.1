import { useCallback, useEffect, useState } from "react";
import { decideClaimFinancialCase, listAdminClaimFinancialCases, listAdminSupportTickets, updateAdminSupportTicket } from "../../services/supportService";
import type { ClaimFinancialCase, SupportTicket, SupportTicketStatus } from "../../types";
import { formatDateShort, formatFCFA } from "../../utils/format";

const STATUS_LABELS: Record<SupportTicketStatus, string> = { open: "Ouverte", processing: "En traitement", resolved: "Résolue", closed: "Clôturée" };
const CLAIM_STATUS_LABELS: Record<ClaimFinancialCase["status"], string> = {
  under_review: "À vérifier", approved_pending_refund: "Remboursement à exécuter", partially_approved_pending_refund: "Accord partiel à exécuter", rejected: "Refusée", refunded: "Remboursée", closed: "Clôturée",
};

export default function AdminSupport() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [claims, setClaims] = useState<ClaimFinancialCase[]>([]);
  const [status, setStatus] = useState<SupportTicketStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [fees, setFees] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [nextTickets, nextClaims] = await Promise.all([
        listAdminSupportTickets(status || undefined),
        listAdminClaimFinancialCases("under_review"),
      ]);
      setTickets(nextTickets); setClaims(nextClaims);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la file Support."); }
    finally { setLoading(false); }
  }, [status]);
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function changeStatus(ticket: SupportTicket, nextStatus: SupportTicketStatus) {
    setBusyId(ticket.id); setError(null);
    try { await updateAdminSupportTicket(ticket.id, nextStatus, ticket.assigned_admin, `Statut changé par l’administration : ${STATUS_LABELS[nextStatus]}.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de mettre à jour la demande."); }
    finally { setBusyId(null); }
  }

  async function decide(claim: ClaimFinancialCase, decision: "approve" | "partial" | "reject") {
    const approvedAmount = decision === "reject" ? 0 : Number(amounts[claim.id] ?? claim.requested_amount);
    const providerFeeAmount = decision === "reject" ? 0 : Number(fees[claim.id] ?? 0);
    if (!Number.isFinite(approvedAmount) || approvedAmount < 0 || approvedAmount > claim.requested_amount) { setError("Le montant accordé doit être compris entre 0 et le montant demandé."); return; }
    if (!Number.isFinite(providerFeeAmount) || providerFeeAmount < 0) { setError("Les frais FeexPay doivent être un montant positif ou nul."); return; }
    if (!notes[claim.id]?.trim()) { setError("Une note de décision est obligatoire pour audit."); return; }
    setBusyId(claim.id); setError(null);
    try { await decideClaimFinancialCase({ claimId: claim.id, decision, approvedAmount, providerFeeAmount, note: notes[claim.id] }); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible d’enregistrer la décision."); }
    finally { setBusyId(null); }
  }

  return <section>
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ flexWrap: "wrap", gap: 12 }}>
      <div><p className="ac-eyebrow">Service client et contrôle financier</p><h2 className="ac-section-title">Réclamations et demandes</h2><p className="ac-text-sm">Les dus boutiques sont réservés dès qu’une demande liée à une commande est créée. Aucun remboursement n’est déclenché par le client.</p></div>
      <div className="ac-flex ac-gap-8"><select className="ac-select" value={status} onChange={(event) => setStatus(event.target.value as SupportTicketStatus | "")}><option value="">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
    </div>
    {error && <div className="ac-alert ac-alert--danger">{error}</div>}
    <div className="ac-card ac-card--pad ac-mb-16"><h3 className="ac-section-title">Décisions financières à vérifier</h3><p className="ac-text-sm ac-mb-8">La décision est réservée à un administrateur. Les frais de paiement FeexPay sont saisis séparément et ne sont pas imputés à Alliance Colis.</p>{loading ? <div className="ac-skeleton" style={{ height: 140 }} /> : claims.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucune réclamation financière en attente</div></div> : <div className="ac-list">{claims.map((claim) => <article className="ac-card ac-card--muted ac-card--pad" key={claim.id}><div className="ac-flex ac-justify-between" style={{ gap: 12 }}><div><strong>Réclamation #{claim.id.slice(0, 8).toUpperCase()}</strong><p className="ac-text-sm">Commande : {claim.order_id ? `#${claim.order_id.slice(0, 8).toUpperCase()}` : "non liée"} · {formatDateShort(claim.created_at)}</p></div><span className="ac-badge ac-badge--warning">{CLAIM_STATUS_LABELS[claim.status]}</span></div><p className="ac-text-sm ac-mt-8">Réserve boutiques : <strong>{formatFCFA(claim.reserve_amount)}</strong> · Demande : <strong>{formatFCFA(claim.requested_amount)}</strong></p><div className="ac-grid-2 ac-mt-8"><input className="ac-input" type="number" min="0" step="1" placeholder="Montant accordé" value={amounts[claim.id] ?? ""} onChange={(event) => setAmounts((current) => ({ ...current, [claim.id]: event.target.value }))} /><input className="ac-input" type="number" min="0" step="1" placeholder="Frais FeexPay non imputés à Alliance" value={fees[claim.id] ?? ""} onChange={(event) => setFees((current) => ({ ...current, [claim.id]: event.target.value }))} /></div><textarea className="ac-input ac-mt-8" rows={2} placeholder="Motif et décision auditables (obligatoire)" value={notes[claim.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [claim.id]: event.target.value }))} /><div className="ac-flex ac-gap-8 ac-mt-8"><button className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "approve")}>Approuver</button><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "partial")}>Accord partiel</button><button className="ac-btn ac-btn--danger ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "reject")}>Refuser et libérer les dus</button></div></article>)}</div>}</div>
    <div className="ac-list">{loading ? <div className="ac-skeleton" style={{ height: 220 }} /> : tickets.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucune demande dans cette file</div></div> : tickets.map((ticket) => <article className="ac-card ac-card--pad" key={ticket.id}><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 16 }}><div><h3 className="ac-section-title">{ticket.subject}</h3><p className="ac-text-sm">#{ticket.id.slice(0, 8).toUpperCase()} · utilisateur {ticket.user_id.slice(0, 8)} · {formatDateShort(ticket.created_at)}</p></div><span className={`ac-badge ${ticket.priority === "urgent" ? "ac-badge--warning" : "ac-badge--neutral"}`}>{ticket.priority}</span></div><p className="ac-text-sm ac-mt-8">{ticket.description}</p><div className="ac-flex ac-justify-between ac-items-center ac-mt-16" style={{ gap: 12, flexWrap: "wrap" }}><span className="ac-badge ac-badge--brand">{ticket.category}</span><select className="ac-select" value={ticket.status} disabled={busyId === ticket.id} onChange={(event) => void changeStatus(ticket, event.target.value as SupportTicketStatus)}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></article>)}</div>
  </section>;
}
