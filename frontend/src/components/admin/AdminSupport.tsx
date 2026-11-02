import { useCallback, useEffect, useState } from "react";
import {
  decideClaimFinancialCase,
  listAdminClaimFinancialCases,
  listAdminSupportTickets,
  listSupportMessages,
  sendSupportMessage,
  updateAdminSupportTicket,
} from "../../services/supportService";
import type { ClaimFinancialCase, SupportMessage, SupportTicket, SupportTicketStatus } from "../../types";
import { formatDateShort, formatFCFA } from "../../utils/format";

const STATUS_LABELS: Record<SupportTicketStatus, string> = { open: "Ouverte", processing: "En traitement", resolved: "Résolue", closed: "Clôturée" };
const CLAIM_STATUS_LABELS: Record<ClaimFinancialCase["status"], string> = {
  under_review: "À vérifier",
  approved_pending_refund: "Remboursement à exécuter",
  partially_approved_pending_refund: "Accord partiel à exécuter",
  rejected: "Refusée",
  refunded: "Remboursée",
  closed: "Clôturée",
};

export default function AdminSupport() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [claims, setClaims] = useState<ClaimFinancialCase[]>([]);
  const [selected, setSelected] = useState<SupportTicket | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [status, setStatus] = useState<SupportTicketStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [conversationLoading, setConversationLoading] = useState(false);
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
      if (selected) {
        const refreshed = nextTickets.find((ticket) => ticket.id === selected.id);
        if (refreshed) setSelected(refreshed);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la file Support."); }
    finally { setLoading(false); }
  }, [selected, status]);

  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [load]);

  async function openConversation(ticket: SupportTicket) {
    setSelected(ticket); setConversationLoading(true); setError(null);
    try { setMessages(await listSupportMessages(ticket.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la conversation."); }
    finally { setConversationLoading(false); }
  }

  async function submitReply(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !reply.trim()) return;
    setBusyId(selected.id); setError(null);
    try {
      await sendSupportMessage(selected.id, reply, internal);
      setReply("");
      setInternal(false);
      await openConversation(selected);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible d’envoyer la réponse."); }
    finally { setBusyId(null); }
  }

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
      <div><p className="ac-eyebrow">Service client et contrôle financier</p><h2 className="ac-section-title">Réclamations et demandes</h2><p className="ac-text-sm">Répondez directement aux utilisateurs depuis leur conversation. Les notes internes restent invisibles au client.</p></div>
      <div className="ac-flex ac-gap-8"><select className="ac-select" value={status} onChange={(event) => setStatus(event.target.value as SupportTicketStatus | "")}><option value="">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
    </div>
    {error && <div className="ac-alert ac-alert--danger ac-mb-8">{error}</div>}

    <div className="ac-card ac-card--pad ac-mb-16"><h3 className="ac-section-title">Décisions financières à vérifier</h3><p className="ac-text-sm ac-mb-8">La décision est réservée à un administrateur. Les frais de paiement FeexPay sont saisis séparément et ne sont pas imputés à Alliance Colis.</p>{loading ? <div className="ac-skeleton" style={{ height: 140 }} /> : claims.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucune réclamation financière en attente</div></div> : <div className="ac-list">{claims.map((claim) => <article className="ac-card ac-card--muted ac-card--pad" key={claim.id}><div className="ac-flex ac-justify-between" style={{ gap: 12 }}><div><strong>Réclamation #{claim.id.slice(0, 8).toUpperCase()}</strong><p className="ac-text-sm">Commande : {claim.order_id ? `#${claim.order_id.slice(0, 8).toUpperCase()}` : "non liée"} · {formatDateShort(claim.created_at)}</p></div><span className="ac-badge ac-badge--warning">{CLAIM_STATUS_LABELS[claim.status]}</span></div><p className="ac-text-sm ac-mt-8">Réserve boutiques : <strong>{formatFCFA(claim.reserve_amount)}</strong> · Demande : <strong>{formatFCFA(claim.requested_amount)}</strong></p><div className="ac-grid-2 ac-mt-8"><input className="ac-input" type="number" min="0" step="1" placeholder="Montant accordé" value={amounts[claim.id] ?? ""} onChange={(event) => setAmounts((current) => ({ ...current, [claim.id]: event.target.value }))} /><input className="ac-input" type="number" min="0" step="1" placeholder="Frais FeexPay non imputés à Alliance" value={fees[claim.id] ?? ""} onChange={(event) => setFees((current) => ({ ...current, [claim.id]: event.target.value }))} /></div><textarea className="ac-input ac-mt-8" rows={2} placeholder="Motif et décision auditables (obligatoire)" value={notes[claim.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [claim.id]: event.target.value }))} /><div className="ac-flex ac-gap-8 ac-mt-8"><button className="ac-btn ac-btn--primary ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "approve")}>Approuver</button><button className="ac-btn ac-btn--outline ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "partial")}>Accord partiel</button><button className="ac-btn ac-btn--danger ac-btn--sm" disabled={busyId === claim.id} onClick={() => void decide(claim, "reject")}>Refuser et libérer les dus</button></div></article>)}</div>}</div>

    <div className="ac-grid-2">
      <div className="ac-list">{loading ? <div className="ac-skeleton" style={{ height: 220 }} /> : tickets.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucune demande dans cette file</div></div> : tickets.map((ticket) => <article className={`ac-card ac-card--pad ${selected?.id === ticket.id ? "is-selected" : ""}`} key={ticket.id}><button type="button" className="ac-btn ac-btn--ghost" style={{ width: "100%", textAlign: "left", padding: 0 }} onClick={() => void openConversation(ticket)}><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 16 }}><div><h3 className="ac-section-title">{ticket.subject}</h3><p className="ac-text-sm">#{ticket.id.slice(0, 8).toUpperCase()} · utilisateur {ticket.user_id.slice(0, 8)} · {formatDateShort(ticket.created_at)}</p></div><span className={`ac-badge ${ticket.priority === "urgent" ? "ac-badge--warning" : "ac-badge--neutral"}`}>{ticket.priority}</span></div><p className="ac-text-sm ac-mt-8">{ticket.description}</p><span className="ac-badge ac-badge--brand ac-mt-8">{ticket.category}</span></button><div className="ac-flex ac-justify-between ac-items-center ac-mt-16" style={{ gap: 12, flexWrap: "wrap" }}><span className="ac-text-xs">Cliquez pour répondre</span><select className="ac-select" value={ticket.status} disabled={busyId === ticket.id} onChange={(event) => void changeStatus(ticket, event.target.value as SupportTicketStatus)}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></article>)}</div>

      <div className="ac-card ac-card--pad"><h2 className="ac-section-title">Conversation administrateur</h2>{!selected ? <p className="ac-text-sm">Sélectionnez une réclamation pour lire les messages et répondre à l’utilisateur.</p> : <><div className="ac-card ac-card--muted ac-mb-8"><strong>{selected.subject}</strong><p className="ac-text-sm">Demande #{selected.id.slice(0, 8).toUpperCase()} · {STATUS_LABELS[selected.status]}</p></div>{conversationLoading ? <div className="ac-skeleton" style={{ height: 140 }} /> : <div className="ac-list ac-mb-8">{messages.length === 0 && <p className="ac-text-sm">Aucun message dans cette conversation.</p>}{messages.map((message) => <div className="ac-row" key={message.id}><div className="ac-row__main"><span className="ac-row__title">{message.message}</span><span className="ac-row__meta">{message.sender_id === selected.user_id ? "Utilisateur" : message.is_internal ? "Note interne" : "Administration"} · {formatDateShort(message.created_at)}</span></div></div>)}</div>}<form onSubmit={submitReply}><textarea className="ac-input ac-mb-8" rows={4} required placeholder="Répondre à l’utilisateur ou ajouter une note" value={reply} onChange={(event) => setReply(event.target.value)} /><label className="ac-flex ac-items-center ac-gap-8 ac-text-sm ac-mb-8"><input type="checkbox" checked={internal} onChange={(event) => setInternal(event.target.checked)} /> Note interne uniquement (non visible par l’utilisateur)</label><div className="ac-flex ac-gap-8"><button className="ac-btn ac-btn--primary" disabled={busyId === selected.id || conversationLoading}>{internal ? "Enregistrer la note" : "Répondre à l’utilisateur"}</button><button type="button" className="ac-btn ac-btn--outline" onClick={() => void openConversation(selected)} disabled={conversationLoading}>Actualiser la conversation</button></div></form></>}</div>
    </div>
  </section>;
}
