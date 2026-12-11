import { useCallback, useEffect, useState } from "react";
import { createSupportTicket, listMyClaimEligibleOrders, listMySupportTickets, listSupportMessages, sendSupportMessage } from "../../services/supportService";
import type { ClaimEligibleOrder, SupportMessage, SupportTicket, SupportTicketCategory, SupportTicketPriority } from "../../types";
import { formatDateShort, formatOrderReference } from "../../utils/format";

const CATEGORY_LABELS: Record<SupportTicketCategory, string> = {
  order_problem: "Problème de commande",
  delivery_problem: "Problème de livraison",
  payment_problem: "Problème de paiement",
  product_problem: "Problème de produit",
  refund_request: "Demande de remboursement",
  account_problem: "Problème de compte",
  other: "Autre demande",
};

export default function CustomerSupport() {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [eligibleOrders, setEligibleOrders] = useState<ClaimEligibleOrder[]>([]);
  const [selected, setSelected] = useState<SupportTicket | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<SupportTicketCategory>("other");
  const [priority, setPriority] = useState<SupportTicketPriority>("normal");
  const [reply, setReply] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const [nextTickets, nextEligibleOrders] = await Promise.all([listMySupportTickets(), listMyClaimEligibleOrders()]);
      setTickets(nextTickets);
      setEligibleOrders(nextEligibleOrders);
      if (!nextEligibleOrders.some((order) => order.order_id === selectedOrderId)) setSelectedOrderId(nextEligibleOrders[0]?.order_id ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de charger vos demandes.");
    } finally { setLoading(false); }
  }, [selectedOrderId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function openTicket(ticket: SupportTicket) {
    setSelected(ticket);
    try { setMessages(await listSupportMessages(ticket.id)); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la conversation."); }
  }

  async function submitTicket(event: React.FormEvent) {
    event.preventDefault();
    const eligible = eligibleOrders.find((order) => order.order_id === selectedOrderId);
    if (!eligible) { setError("Sélectionnez une commande Marketplace physique livrée depuis moins de 24 heures."); return; }
    setBusy(true); setError(null);
    try {
      const id = await createSupportTicket({ category, priority, subject, description, orderId: eligible.order_id, deliveryId: eligible.delivery_id });
      setSubject(""); setDescription("");
      await load();
      const next = (await listMySupportTickets()).find((ticket) => ticket.id === id);
      if (next) await openTicket(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de créer la demande.");
    } finally { setBusy(false); }
  }

  async function submitReply(event: React.FormEvent) {
    event.preventDefault(); if (!selected || !reply.trim()) return; setBusy(true); setError(null);
    try { await sendSupportMessage(selected.id, reply); setReply(""); await openTicket(selected); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible d’envoyer le message."); }
    finally { setBusy(false); }
  }

  return <section className="ac-grid-2">
    <div>
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8"><div><p className="ac-eyebrow">Assistance Alliance Colis</p><h1 className="ac-page-title">Mes demandes</h1></div><button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => void load()} disabled={loading}>Actualiser</button></div>
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {loading ? <div className="ac-skeleton" style={{ height: 180 }} /> : <div className="ac-list">{tickets.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">?</div><div className="ac-empty__title">Aucune demande ouverte</div><div className="ac-empty__text">Décrivez votre problème et notre équipe vous répondra ici.</div></div>}{tickets.map((ticket) => <button type="button" className={`ac-row ac-row--button ${selected?.id === ticket.id ? "is-selected" : ""}`} key={ticket.id} onClick={() => void openTicket(ticket)}><span className="ac-row__main"><span className="ac-row__title">{ticket.subject}</span><span className="ac-row__meta">{CATEGORY_LABELS[ticket.category]} · {formatDateShort(ticket.created_at)}</span></span><span className="ac-badge ac-badge--neutral">{ticket.status}</span></button>)}</div>}
      <form className="ac-card ac-card--pad ac-mt-16" onSubmit={submitTicket}><h2 className="ac-section-title">Nouvelle demande</h2><p className="ac-text-sm ac-mb-8">Une réclamation concerne uniquement un achat physique Marketplace effectivement livré. Elle doit être ouverte dans les 24 heures suivant la confirmation de réception. Les courses simples, produits digitaux et livraisons externes ne sont pas éligibles.</p><select className="ac-select ac-mb-8" aria-label="Commande concernée" value={selectedOrderId} onChange={(event) => setSelectedOrderId(event.target.value)} required><option value="">Sélectionner une commande éligible</option>{eligibleOrders.map((order) => <option key={`${order.order_id}-${order.delivery_id}`} value={order.order_id}>{formatOrderReference(order.public_reference ?? order.order_id)} · reçue le {formatDateShort(order.confirmed_at)}</option>)}</select>{eligibleOrders.length === 0 && <p className="ac-text-sm ac-mb-8">Aucune commande physique n’est actuellement dans la fenêtre de réclamation de 24 heures.</p>}<select className="ac-select ac-mb-8" value={category} onChange={(event) => setCategory(event.target.value as SupportTicketCategory)}>{Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select className="ac-select ac-mb-8" value={priority} onChange={(event) => setPriority(event.target.value as SupportTicketPriority)}><option value="low">Priorité basse</option><option value="normal">Priorité normale</option><option value="high">Priorité haute</option><option value="urgent">Urgent</option></select><input className="ac-input ac-mb-8" required minLength={5} placeholder="Objet" value={subject} onChange={(event) => setSubject(event.target.value)} /><textarea className="ac-input ac-mb-8" required minLength={10} rows={5} placeholder="Expliquez la situation avec les informations utiles" value={description} onChange={(event) => setDescription(event.target.value)} /><button className="ac-btn ac-btn--primary" disabled={busy || eligibleOrders.length === 0}>Créer la demande</button></form>
    </div>
    <div className="ac-card ac-card--pad"><h2 className="ac-section-title">Conversation</h2>{!selected ? <p className="ac-text-sm">Sélectionnez une demande pour voir les échanges.</p> : <><div className="ac-card ac-card--muted ac-mb-8"><strong>{selected.subject}</strong><p className="ac-text-sm">{selected.description}</p></div><div className="ac-list ac-mb-8">{messages.length === 0 && <p className="ac-text-sm">Aucun message pour le moment.</p>}{messages.map((message) => <div className="ac-row" key={message.id}><div className="ac-row__main"><span className="ac-row__title">{message.message}</span><span className="ac-row__meta">{formatDateShort(message.created_at)}</span></div></div>)}</div><form onSubmit={submitReply}><textarea className="ac-input ac-mb-8" rows={4} required placeholder="Votre réponse" value={reply} onChange={(event) => setReply(event.target.value)} /><button className="ac-btn ac-btn--outline" disabled={busy}>Envoyer le message</button></form></>}</div>
  </section>;
}
