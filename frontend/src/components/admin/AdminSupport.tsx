import { useEffect, useState } from "react";
import { listAdminSupportTickets, updateAdminSupportTicket } from "../../services/supportService";
import type { SupportTicket, SupportTicketStatus } from "../../types";
import { formatDateShort } from "../../utils/format";

const STATUS_LABELS: Record<SupportTicketStatus, string> = { open: "Ouverte", processing: "En traitement", resolved: "Résolue", closed: "Clôturée" };

export default function AdminSupport() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [status, setStatus] = useState<SupportTicketStatus | "">("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function load() {
    setLoading(true); setError(null);
    try { setTickets(await listAdminSupportTickets(status || undefined)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la file Support."); }
    finally { setLoading(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { const timer = window.setTimeout(() => { void load(); }, 0); return () => window.clearTimeout(timer); }, [status]);
  async function changeStatus(ticket: SupportTicket, nextStatus: SupportTicketStatus) {
    setBusyId(ticket.id); setError(null);
    try { await updateAdminSupportTicket(ticket.id, nextStatus, ticket.assigned_admin, `Statut changé par l’administration : ${STATUS_LABELS[nextStatus]}.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de mettre à jour la demande."); }
    finally { setBusyId(null); }
  }

  return <section><div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ flexWrap: "wrap", gap: 12 }}><div><p className="ac-eyebrow">Service client</p><h2 className="ac-section-title">Réclamations et demandes</h2><p className="ac-text-sm">File serveur, historique et statuts contrôlés. Aucun remboursement automatique.</p></div><div className="ac-flex ac-gap-8"><select className="ac-select" value={status} onChange={(event) => setStatus(event.target.value as SupportTicketStatus | "")}><option value="">Tous les statuts</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div></div>{error && <div className="ac-alert ac-alert--danger">{error}</div>}{loading ? <div className="ac-skeleton" style={{ height: 220 }} /> : <div className="ac-list">{tickets.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">?</div><div className="ac-empty__title">Aucune demande dans cette file</div></div>}{tickets.map((ticket) => <article className="ac-card ac-card--pad" key={ticket.id}><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 16 }}><div><h3 className="ac-section-title">{ticket.subject}</h3><p className="ac-text-sm">#{ticket.id.slice(0, 8).toUpperCase()} · utilisateur {ticket.user_id.slice(0, 8)} · {formatDateShort(ticket.created_at)}</p></div><span className={`ac-badge ${ticket.priority === "urgent" ? "ac-badge--warning" : "ac-badge--neutral"}`}>{ticket.priority}</span></div><p className="ac-text-sm ac-mt-8">{ticket.description}</p><div className="ac-flex ac-justify-between ac-items-center ac-mt-16" style={{ gap: 12, flexWrap: "wrap" }}><span className="ac-badge ac-badge--brand">{ticket.category}</span><select className="ac-select" value={ticket.status} disabled={busyId === ticket.id} onChange={(event) => void changeStatus(ticket, event.target.value as SupportTicketStatus)}>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></article>)}</div>}</section>;
}
