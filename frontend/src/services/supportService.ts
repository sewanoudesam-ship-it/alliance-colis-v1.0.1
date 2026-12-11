import { supabase } from "../lib/supabase";
import type { ClaimEligibleOrder, ClaimFinancialCase, Review, ReviewType, SupportMessage, SupportTicket, SupportTicketCategory, SupportTicketPriority, SupportTicketStatus } from "../types";

const CLAIM_ERROR_MESSAGES: Record<string, string> = {
  authentication_required: "Votre session a expiré. Reconnectez-vous avant de créer une réclamation.",
  physical_order_and_delivery_required: "Sélectionnez une commande Marketplace physique livrée.",
  order_not_accessible: "Cette commande n’est pas accessible depuis votre compte.",
  physical_marketplace_purchase_required: "Une réclamation est réservée aux achats physiques du Marketplace.",
  delivered_marketplace_order_required: "La commande doit être effectivement livrée et confirmée.",
  claim_window_expired: "Le délai de réclamation de 24 heures après réception est dépassé.",
};

function supportErrorMessage(message: string): string {
  const code = Object.keys(CLAIM_ERROR_MESSAGES).find((key) => message.toLowerCase().includes(key));
  return code ? CLAIM_ERROR_MESSAGES[code] : message;
}

export async function listMyClaimEligibleOrders(): Promise<ClaimEligibleOrder[]> {
  const { data, error } = await supabase.rpc("list_my_claim_eligible_orders");
  if (error) throw new Error(supportErrorMessage(error.message));
  return (data ?? []) as ClaimEligibleOrder[];
}

function supportErrorMessage(message: string): string {
  if (message.includes("claim_window_expired")) return "Cette réclamation est hors délai : elle doit être créée dans les 24 heures suivant la remise du colis.";
  if (message.includes("claim_delivery_timestamp_unavailable")) return "La réclamation ne peut pas être ouverte tant que la remise du colis n’est pas enregistrée par le système.";
  if (message.includes("order_not_accessible") || message.includes("delivery_not_accessible")) return "Cette commande ou cette course n’est pas accessible avec votre compte.";
  return message;
}

export async function listAdminClaimFinancialCases(status?: ClaimFinancialCase["status"]): Promise<ClaimFinancialCase[]> {
  const { data, error } = await supabase.rpc("admin_list_claim_financial_cases", { p_status: status ?? null });
  if (error) throw new Error(error.message);
  return (data ?? []) as ClaimFinancialCase[];
}

export async function decideClaimFinancialCase(input: { claimId: string; decision: "approve" | "partial" | "reject"; approvedAmount: number; providerFeeAmount: number; note: string }): Promise<void> {
  const { error } = await supabase.rpc("admin_decide_claim", {
    p_claim_id: input.claimId,
    p_decision: input.decision,
    p_approved_amount: input.approvedAmount,
    p_provider_fee_amount: input.providerFeeAmount,
    p_note: input.note.trim() || null,
  });
  if (error) throw new Error(error.message);
}

export async function listMySupportTickets(): Promise<SupportTicket[]> {
  const { data, error } = await supabase.from("support_tickets").select("id,user_id,order_id,delivery_id,category,priority,status,subject,description,assigned_admin,resolved_at,created_at,updated_at").order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error(error.message);
  return (data ?? []) as SupportTicket[];
}

export async function listSupportMessages(ticketId: string): Promise<SupportMessage[]> {
  const { data, error } = await supabase.from("support_messages").select("id,ticket_id,sender_id,message,attachment_url,is_internal,created_at").eq("ticket_id", ticketId).order("created_at", { ascending: true }).limit(200);
  if (error) throw new Error(error.message);
  return (data ?? []) as SupportMessage[];
}

export async function createSupportTicket(input: { category: SupportTicketCategory; priority: SupportTicketPriority; subject: string; description: string; orderId: string; deliveryId: string }): Promise<string> {
  const { data, error } = await supabase.rpc("create_support_ticket", {
    p_category: input.category,
    p_priority: input.priority,
    p_subject: input.subject,
    p_description: input.description,
    p_order_id: input.orderId,
    p_delivery_id: input.deliveryId,
  });
  if (error) throw new Error(supportErrorMessage(error.message));
  return data as string;
}

export async function sendSupportMessage(ticketId: string, message: string, isInternal = false): Promise<string> {
  const { data, error } = await supabase.rpc("send_support_message", { p_ticket_id: ticketId, p_message: message, p_is_internal: isInternal });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function listAdminSupportTickets(status?: SupportTicketStatus): Promise<SupportTicket[]> {
  let query = supabase.from("support_tickets").select("id,user_id,order_id,delivery_id,category,priority,status,subject,description,assigned_admin,resolved_at,created_at,updated_at").order("created_at", { ascending: false }).limit(200);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as SupportTicket[];
}

export async function updateAdminSupportTicket(ticketId: string, status: SupportTicketStatus, assignedAdmin?: string | null, note?: string): Promise<void> {
  const { error } = await supabase.rpc("admin_update_support_ticket", { p_ticket_id: ticketId, p_status: status, p_assigned_admin: assignedAdmin ?? null, p_note: note ?? null });
  if (error) throw new Error(error.message);
}

export async function createCustomerReview(input: { orderId: string; deliveryId?: string; reviewType: ReviewType; reviewedUserId?: string; shopId?: string; rating: number; comment?: string }): Promise<string> {
  const { data, error } = await supabase.rpc("create_customer_review", {
    p_order_id: input.orderId,
    p_delivery_id: input.deliveryId ?? null,
    p_review_type: input.reviewType,
    p_reviewed_user_id: input.reviewedUserId ?? null,
    p_shop_id: input.shopId ?? null,
    p_rating: input.rating,
    p_comment: input.comment?.trim() || null,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function listVisibleReviews(shopId?: string): Promise<Review[]> {
  let query = supabase.from("reviews").select("id,reviewer_id,reviewed_user_id,shop_id,order_id,delivery_id,review_type,rating,comment,is_visible,created_at,updated_at").eq("is_visible", true).order("created_at", { ascending: false }).limit(100);
  if (shopId) query = query.eq("shop_id", shopId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as Review[];
}

export async function setReviewVisibility(reviewId: string, visible: boolean): Promise<void> {
  const { error } = await supabase.rpc("admin_set_review_visibility", { p_review_id: reviewId, p_is_visible: visible });
  if (error) throw new Error(error.message);
}
