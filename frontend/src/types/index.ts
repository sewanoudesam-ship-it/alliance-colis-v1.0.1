/**
 * Types partagés alignés sur le contrat Supabase V1 réel.
 * Les composants doivent consommer ces types plutôt que recréer des contrats locaux.
 */

export type UserRole =
  | "customer"
  | "seller_pending"
  | "seller"
  | "courier_pending"
  | "courier"
  | "admin";

export type Profile = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  avatar_url?: string | null;
  roles: UserRole[];
  verified: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type AdminUser = {
  id: string;
  full_name: string;
  email: string;
  phone: string;
  roles: UserRole[];
  is_active: boolean;
  email_confirmed: boolean;
  email_confirmed_at?: string | null;
  address?: string | null;
  created_at: string;
};

export type TabType = "home" | "market" | "digital_market" | "cart" | "tracking" | "delivery";

export type KycTarget = "seller" | "courier";
export type KycCaseStatus = "draft" | "submitted" | "under_review" | "needs_correction" | "approved" | "rejected";
export type KycDocumentStatus = "submitted" | "under_review" | "approved" | "needs_correction" | "rejected";

export type KycCaseDocument = {
  id: string;
  case_id: string;
  document_type: string;
  storage_bucket: string;
  file_path: string;
  status: KycDocumentStatus;
  correction_reason?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  version: number;
  created_at: string;
  updated_at: string;
};

export type KycCase = {
  id: string;
  user_id: string;
  requested_role: KycTarget;
  status: KycCaseStatus;
  signup_phone?: string | null;
  vehicle_type?: string | null;
  residence_area?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_relation?: string | null;
  emergency_contact_phone?: string | null;
  emergency_contact_review_status?: "pending" | "approved" | "needs_correction" | "rejected" | null;
  emergency_contact_reviewed_by?: string | null;
  emergency_contact_reviewed_at?: string | null;
  emergency_contact_review_reason?: string | null;
  shop_commune?: string | null;
  shop_neighborhood?: string | null;
  shop_address?: string | null;
  shop_employee_count?: number | null;
  revision: number;
  submitted_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  decision_reason?: string | null;
  created_at: string;
  updated_at: string;
  documents?: KycCaseDocument[];
  applicant?: { full_name?: string | null; email?: string | null; phone?: string | null } | null;
};

export type ShopStatus = "pending" | "approved" | "rejected" | "suspended";

export type Shop = {
  id: string;
  owner_id: string;
  name: string;
  description?: string | null;
  logo_url?: string | null;
  banner_url?: string | null;
  phone?: string | null;
  address?: string | null;
  status: ShopStatus;
  total_sales?: number | null;
  commission_rate?: number | null;
  shop_lat?: number | null;
  shop_lng?: number | null;
  created_at: string;
  updated_at: string;
};

export type ShopPublicLink = {
  shop_id: string;
  slug: string | null;
};

export type PublicShopProduct = {
  id: string;
  shop_id: string;
  name: string;
  description?: string | null;
  image_url?: string | null;
  price: number;
  stock_quantity: number;
  reserved_quantity: number;
  category_id?: string | null;
  attributes?: Record<string, unknown> | null;
  rating_average?: number | null;
  rating_count?: number | null;
};

export type PublicShop = {
  id: string;
  slug: string;
  name: string;
  description?: string | null;
  logo_url?: string | null;
  banner_url?: string | null;
  phone?: string | null;
  address?: string | null;
  status: "approved";
};

export type PublicShopPage = {
  found: boolean;
  shop?: PublicShop;
  products?: PublicShopProduct[];
  is_canonical?: boolean;
  canonical_slug?: string;
  reason?: string;
};

export type ProductStatus = "draft" | "pending" | "approved" | "rejected" | "hidden" | "deleted";

export type ProductCategory = {
  id: string;
  name: string;
  slug: string;
  icon?: string | null;
  active: boolean;
  sort_order: number;
};

export type Product = {
  id: string;
  public_share_id?: string;
  shop_id: string;
  name: string;
  description?: string | null;
  price: number;
  stock_quantity: number;
  reserved_quantity: number;
  status: ProductStatus;
  rejection_reason?: string | null;
  category?: string | null;
  category_id?: string | null;
  image_url?: string | null;
  attributes?: Record<string, unknown> | null;
  views_count?: number | null;
  sales_count?: number | null;
  rating_average?: number | null;
  rating_count?: number | null;
  created_at: string;
  updated_at: string;
  shops?: { name: string } | null;
  categories?: ProductCategory | null;
};

export type CartItem = {
  id: string;
  cart_id: string;
  product_id: string;
  quantity: number;
  unit_price: number;
  created_at: string;
  updated_at: string;
  products?: Product | null;
};

export type OrderStatus =
  | "pending"
  | "payment_pending"
  | "paid"
  | "preparing"
  | "waiting_courier"
  | "courier_assigned"
  | "picked_up"
  | "in_delivery"
  | "delivered"
  | "completed"
  | "cancelled"
  | "refunded";

export type Order = {
  id: string;
  public_reference?: string | null;
  customer_id: string;
  status: OrderStatus;
  subtotal: number;
  delivery_fee: number;
  total_amount: number;
  delivery_address: string;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  delivery_accuracy_m?: number | null;
  delivery_location_source?: "gps" | "manual_confirmation" | "geocoded_address" | null;
  delivery_location_confirmed_at?: string | null;
  customer_phone?: string | null;
  notes?: string | null;
  delivery_distance_km?: number | null;
  created_at: string;
  updated_at: string;
  order_items?: OrderItem[];
  order_item_fulfillment?: OrderItemFulfillment[];
  shop_preparations?: ShopPreparation[];
  deliveries?: Delivery[];
};

export type OrderItem = {
  id: string;
  order_id: string;
  product_id?: string | null;
  shop_id?: string | null;
  product_name: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  created_at: string;
};

export type OrderItemFulfillmentStatus = "preparing" | "served" | "unavailable" | "cancelled";

export type OrderItemFulfillment = {
  id: string;
  order_item_id: string;
  order_id: string;
  shop_id: string;
  status: OrderItemFulfillmentStatus;
  quantity_ordered: number;
  quantity_served: number;
  unavailable_reason?: string | null;
  served_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type PreparationStatus = "pending" | "preparing" | "ready" | "cancelled";

export type ShopPreparation = {
  id: string;
  order_id: string;
  shop_id: string;
  warehouse_id: string;
  status: PreparationStatus;
  prepared_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type NotificationType = "system" | "order" | "payment" | "delivery" | "wallet" | "withdrawal" | "kyc" | "shop" | "product";

export type PaymentProvider = "feexpay";
export type PaymentStatus = "pending" | "processing" | "reconciliation_pending" | "paid" | "failed" | "cancelled" | "refunded";

export type Payment = {
  id: string;
  order_id: string | null;
  delivery_request_id?: string | null;
  digital_order_id?: string | null;
  user_id: string;
  provider: PaymentProvider;
  transaction_reference?: string | null;
  amount: number;
  status: PaymentStatus;
  payment_method?: string | null;
  provider_response?: Record<string, unknown> | null;
  paid_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type DeliveryStatus =
  | "waiting"
  | "assigned"
  | "accepted"
  | "picked_up"
  | "in_progress"
  | "delivered"
  | "failed"
  | "cancelled";

export type Delivery = {
  id: string;
  order_id: string | null;
  delivery_request_id?: string | null;
  package_id?: string | null;
  courier_id?: string | null;
  delivery_mode?: "L1" | "L2" | "L3" | null;
  origin_warehouse_id?: string | null;
  origin_shop_id?: string | null;
  pickup_latitude?: number | null;
  pickup_longitude?: number | null;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  status: DeliveryStatus;
  pickup_address: string;
  delivery_address: string;
  delivery_fee: number;
  courier_amount?: number | null;
  alliance_amount?: number | null;
  route_distance_km?: number | null;
  route_duration_seconds?: number | null;
  route_geometry?: GeoJSON.Geometry | null;
  route_provider?: string | null;
  route_calculated_at?: string | null;
  route_status?: "not_calculated" | "calculated" | "unavailable" | "stale" | null;
  remaining_route_distance_m?: number | null;
  remaining_route_duration_seconds?: number | null;
  remaining_route_geometry?: GeoJSON.Geometry | null;
  remaining_route_calculated_at?: string | null;
  remaining_route_status?: "not_calculated" | "calculated" | "unavailable" | "stale" | null;
  courier_lat?: number | null;
  courier_lng?: number | null;
  accepted_at?: string | null;
  picked_up_at?: string | null;
  delivered_at?: string | null;
  created_at: string;
  updated_at: string;
  orders?: Order | null;
  delivery_requests?: DeliveryRequest | null;
};

export type CustomerServiceHistoryItem = {
  service_type: "order" | "delivery_request";
  service_id: string;
  order_id?: string | null;
  delivery_id?: string | null;
  delivery_mode: "L1" | "L2" | "L3" | null;
  status: string;
  amount: number;
  pickup_address?: string | null;
  delivery_address: string;
  created_at: string;
  updated_at: string;
  payment_status?: string | null;
};

export type AdminDeliveryRequest = {
  request_id: string;
  customer_id: string;
  order_id?: string | null;
  delivery_id?: string | null;
  delivery_mode: "L2" | "L3";
  status: string;
  amount: number;
  route_distance_km?: number | null;
  route_duration_seconds?: number | null;
  pickup_address: string;
  delivery_address: string;
  recipient_phone?: string | null;
  payer_phone?: string | null;
  payment_status?: string | null;
  courier_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type DeliveryRequest = {
  id: string;
  customer_id: string;
  delivery_mode: "L2" | "L3";
  order_id?: string | null;
  origin_shop_id?: string | null;
  pickup_address: string;
  pickup_latitude: number;
  pickup_longitude: number;
  delivery_address: string;
  delivery_latitude: number;
  delivery_longitude: number;
  pickup_contact_phone?: string | null;
  recipient_phone?: string | null;
  payer_phone?: string | null;
  instructions?: string | null;
  route_distance_km?: number | null;
  route_duration_seconds?: number | null;
  route_geometry?: GeoJSON.Geometry | null;
  delivery_fee?: number | null;
  status: string;
  delivery_id?: string | null;
  paid_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type DeliveryConfirmationQr = {
  delivery_id: string;
  order_id: string;
  token: string;
  status: DeliveryStatus;
};

export type DeliveryTransferReason =
  | "motorcycle_breakdown" | "car_breakdown" | "accident" | "health_issue"
  | "flat_tire" | "mechanical_issue" | "dead_battery" | "out_of_fuel"
  | "urgent_unavailability" | "major_delay" | "courier_unreachable"
  | "inaccessible_area" | "security_issue" | "unsuitable_vehicle"
  | "administrative_intervention" | "other";

export type DeliveryTransferStatus =
  | "pending_review" | "refused" | "approved_searching" | "awaiting_acceptance"
  | "designated_waiting_handoff" | "confirmed" | "cancelled" | "expired" | "completed";

export type DeliveryTransfer = {
  id: string;
  delivery_id: string;
  status: DeliveryTransferStatus;
  reason_code: DeliveryTransferReason;
  description?: string | null;
  package_picked_up: boolean;
  requested_by: string;
  current_courier_id: string;
  replacement_courier_id?: string | null;
  created_at: string;
  decided_at?: string | null;
  confirmed_at?: string | null;
  completed_at?: string | null;
  acceptance_expires_at?: string | null;
  current_courier_name?: string | null;
  current_courier_phone?: string | null;
  replacement_courier_name?: string | null;
  delivery_mode?: string | null;
  delivery_status?: string | null;
  pickup_address?: string | null;
  delivery_address?: string | null;
  pickup_latitude?: number | null;
  pickup_longitude?: number | null;
  delivery_latitude?: number | null;
  delivery_longitude?: number | null;
  route_distance_km?: number | null;
  route_duration_seconds?: number | null;
  delivery_fee?: number | null;
  courier_amount?: number | null;
  pickup_contact_phone?: string | null;
  recipient_phone?: string | null;
  instructions?: string | null;
  requested_latitude?: number | null;
  requested_longitude?: number | null;
  handoff_location?: string | null;
  distance_to_outgoing_km?: number | null;
  distance_to_client_km?: number | null;
};

export type DeliveryTransferQr = {
  transfer_id: string;
  delivery_id: string;
  token: string;
  replacement_courier_id: string;
};

export type CourierPresence = {
  courier_id: string;
  is_online: boolean;
  is_available: boolean;
  latitude?: number | null;
  longitude?: number | null;
  accuracy_m?: number | null;
  last_seen_at?: string | null;
  updated_at: string;
};

export type DispatchOffer = {
  id: string;
  delivery_id: string;
  offer_source: "automatic" | "manual" | "transfer";
  distance_km?: number | null;
  offered_at: string;
  expires_at: string;
  server_now: string;
  pickup_address: string;
  delivery_address: string;
  delivery_mode?: string | null;
  route_distance_km?: number | null;
  route_duration_seconds?: number | null;
  courier_amount?: number | null;
  package_description?: string | null;
  customer_instructions?: string | null;
  customer_rating?: number | null;
  customer_rating_count: number;
  transfer_id?: string | null;
  transfer_reason_code?: DeliveryTransferReason | null;
  transfer_description?: string | null;
  transfer_remaining_distance_km?: number | null;
  transfer_remaining_duration_seconds?: number | null;
};

export type LogisticsQueueItem = {
  order_id: string;
  order_status: OrderStatus;
  created_at: string;
  total_amount: number;
  preparation_count: number;
  ready_preparation_count: number;
  package_status?: string | null;
  delivery_id?: string | null;
  delivery_status?: DeliveryStatus | null;
  courier_id?: string | null;
  stage: string;
  blocker_code?: string | null;
};

export type DeliveryIncidentCode =
  | "missing_delivery_mode"
  | "missing_origin_coordinates"
  | "missing_destination_coordinates"
  | "invalid_origin_coordinates"
  | "invalid_destination_coordinates"
  | "courier_position_invalid"
  | "courier_position_stale"
  | "route_provider_unavailable"
  | "suspected_package";

export type DeliveryIncident = {
  id: string;
  delivery_id: string;
  code: DeliveryIncidentCode;
  severity: "warning" | "blocking" | "critical";
  status: "open" | "resolved" | "ignored_with_reason";
  details: Record<string, unknown>;
  created_at: string;
  resolved_at?: string | null;
  resolved_by?: string | null;
  resolution_note?: string | null;
  deliveries?: Pick<Delivery, "order_id" | "status" | "delivery_address" | "delivery_mode"> | null;
};

export type SupportTicketCategory = "order_problem" | "delivery_problem" | "payment_problem" | "product_problem" | "refund_request" | "account_problem" | "other";
export type SupportTicketPriority = "low" | "normal" | "high" | "urgent";
export type ClaimEligibleOrder = {
  order_id: string;
  delivery_id: string;
  public_reference?: string | null;
  confirmed_at: string;
  expires_at: string;
};
export type SupportTicketStatus = "open" | "processing" | "resolved" | "closed";
export type SupportTicket = {
  id: string;
  user_id: string;
  order_id?: string | null;
  delivery_id?: string | null;
  category: SupportTicketCategory;
  priority: SupportTicketPriority;
  status: SupportTicketStatus;
  subject: string;
  description: string;
  assigned_admin?: string | null;
  resolved_at?: string | null;
  created_at: string;
  updated_at: string;
};
export type ClaimFinancialCase = {
  id: string;
  ticket_id: string;
  customer_id: string;
  order_id?: string | null;
  delivery_id?: string | null;
  requested_amount: number;
  approved_amount: number;
  provider_fee_amount: number;
  alliance_refund_amount: number;
  status: "under_review" | "approved_pending_refund" | "partially_approved_pending_refund" | "rejected" | "refunded" | "closed";
  decision_note?: string | null;
  decided_at?: string | null;
  created_at: string;
  reserve_amount: number;
};
export type SupportMessage = {
  id: string;
  ticket_id: string;
  sender_id: string;
  message: string;
  attachment_url?: string | null;
  is_internal: boolean;
  created_at: string;
};
export type ReviewType = "seller" | "courier" | "shop";
export type Review = {
  id: string;
  reviewer_id: string;
  reviewed_user_id?: string | null;
  shop_id?: string | null;
  order_id?: string | null;
  delivery_id?: string | null;
  review_type: ReviewType;
  rating: number;
  comment?: string | null;
  is_visible: boolean;
  created_at: string;
  updated_at: string;
};

export type Warehouse = {
  id: string;
  name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  active: boolean;
  created_at: string;
};

export type LocationSource = "gps" | "address" | "manual_confirmation";

export type Wallet = {
  id: string;
  user_id: string;
  wallet_type?: "seller" | "courier" | "admin";
  balance: number;
  total_sales_count: number;
  updated_at: string;
};

export type PayoutType = "seller" | "courier";
export type PayoutStatus = "pending" | "paid" | "failed";

export type ScheduledPayout = {
  id: string;
  order_id?: string | null;
  payout_type: PayoutType;
  run_at: string;
  status: PayoutStatus;
  paid_at?: string | null;
  orders?: { subtotal: number } | null;
};

export type PlatformAccount = {
  id: string;
  balance: number;
  total_commission_earned: number;
  updated_at: string;
};

/** Priorité d'affichage/routage lorsque Supabase retourne plusieurs rôles. */
export function getPrimaryRole(profile: Pick<Profile, "roles">): UserRole {
  const priority: UserRole[] = ["admin", "seller", "courier", "seller_pending", "courier_pending", "customer"];
  return priority.find((role) => profile.roles.includes(role)) ?? "customer";
}

export function hasRole(profile: Pick<Profile, "roles">, role: UserRole): boolean {
  return profile.roles.includes(role);
}

export type Country = {
  code: string;
  name: string;
  flag: string;
  prefix: string;
};
