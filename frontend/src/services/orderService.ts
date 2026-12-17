import { supabase } from "../lib/supabase";
import { edgeFunctionErrorMessage } from "./edgeFunctionErrors";
import type { Order, OrderItemFulfillment, OrderItemFulfillmentStatus, OrderStatus, Payment, ShopPreparation } from "../types";

export type CheckoutOrder = Pick<Order, "id" | "status" | "subtotal" | "delivery_fee" | "total_amount">;

export type CheckoutResult = {
  success: boolean;
  order?: CheckoutOrder;
  error?: string;
};

export type GeocodedAddress = {
  id: string | null;
  provider?: "here" | "mapbox" | "alliance_local_poi";
	resolution_id?: string | null;
  provider_title?: string;
  place_name: string;
  latitude: number;
  longitude: number;
  distance_meters?: number | null;
  relevance: number | null;
  feature_type: string | null;
  category?: string | null;
  matched_query?: string;
  match_confidence?: "high" | "medium" | "low";
  match_reason?: string;
};

export type GeocodeMetadata = {
  provider: "here" | "mapbox" | "alliance_local_poi";
  result_id?: string | null;
  feature_type?: string | null;
  relevance?: number | null;
  query?: string | null;
  match_confidence?: "high" | "medium" | "low" | null;
  match_reason?: string | null;
};

export type GeocodeSearchMethod = "here_autocomplete" | "here_discover" | "here_discover_multi_query" | "gemini_first_multi_query" | "mapbox" | "gemini_query_expansion_mapbox" | "mapbox_no_match" | "mapbox_fallback_after_gemini_error" | "alliance_local_poi";

type GeocodeErrorBody = { error?: unknown; message?: unknown; retryable?: unknown; provider_status?: unknown };
type GeocodeCandidatePayload = {
	id?: unknown;
	provider?: unknown;
	resolution_id?: unknown;
  provider_title?: unknown;
  place_name?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  distance_meters?: unknown;
  relevance?: unknown;
  feature_type?: unknown;
  category?: unknown;
  matched_query?: unknown;
  match_confidence?: unknown;
  match_reason?: unknown;
};

function isValidGeocodeCoordinate(latitude: unknown, longitude: unknown): latitude is number {
  return typeof latitude === "number" && Number.isFinite(latitude) && latitude >= -90 && latitude <= 90
    && typeof longitude === "number" && Number.isFinite(longitude) && longitude >= -180 && longitude <= 180
    && !(latitude === 0 && longitude === 0);
}

function parseGeocodeResults(value: unknown): GeocodedAddress[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((candidate: GeocodeCandidatePayload) => {
    if (typeof candidate?.place_name !== "string" || !candidate.place_name.trim()
      || !isValidGeocodeCoordinate(candidate.latitude, candidate.longitude)) return [];
		return [{
		  id: typeof candidate.id === "string" ? candidate.id : null,
      provider: candidate.provider === "here" || candidate.provider === "mapbox" || candidate.provider === "alliance_local_poi" ? candidate.provider : undefined,
		  resolution_id: typeof candidate.resolution_id === "string" ? candidate.resolution_id : null,
      provider_title: typeof candidate.provider_title === "string" ? candidate.provider_title : undefined,
      place_name: candidate.place_name,
      latitude: candidate.latitude,
      longitude: candidate.longitude as number,
      distance_meters: typeof candidate.distance_meters === "number" && Number.isFinite(candidate.distance_meters) ? candidate.distance_meters : null,
      relevance: typeof candidate.relevance === "number" && Number.isFinite(candidate.relevance) ? candidate.relevance : null,
      feature_type: typeof candidate.feature_type === "string" ? candidate.feature_type : null,
      category: typeof candidate.category === "string" ? candidate.category : null,
      matched_query: typeof candidate.matched_query === "string" ? candidate.matched_query : undefined,
      match_confidence: candidate.match_confidence === "high" || candidate.match_confidence === "medium" || candidate.match_confidence === "low" ? candidate.match_confidence : undefined,
      match_reason: typeof candidate.match_reason === "string" ? candidate.match_reason : undefined,
    }];
  });
}

async function readGeocodeError(error: unknown): Promise<GeocodeErrorBody> {
  const response = (error as { context?: Response } | null)?.context;
  if (!(response instanceof Response)) return {};
  try {
    const body = await response.clone().json();
    return body && typeof body === "object" ? body as GeocodeErrorBody : {};
  } catch {
    return {};
  }
}

function geocodeErrorMessage(code: unknown, fallback: string): string {
  const messages: Record<string, string> = {
    unauthorized: "Votre session a expiré. Reconnectez-vous avant de rechercher une adresse.",
    here_not_configured: "La recherche HERE n’est pas encore configurée sur le serveur. Contactez l’administration.",
    mapbox_not_configured: "Le service cartographique Mapbox n’est pas configuré dans cet environnement.",
    mapbox_search_unavailable: "La recherche d’adresse Mapbox est temporairement indisponible. Réessayez.",
    here_search_unavailable: "La recherche d’adresse est temporairement indisponible. Vérifiez votre connexion puis réessayez.",
    service_not_configured: "Le service de recherche d’adresse n’est pas configuré.",
    gemini_timeout: "La recherche prend trop de temps. Réessayez dans quelques secondes.",
    gemini_search_unavailable: "La recherche d’adresse est momentanément indisponible. Réessayez.",
    gemini_not_configured: "Le service de recherche d’adresse n’est pas configuré.",
    geocoding_not_configured: "La recherche d’adresse est momentanément indisponible.",
    address_query_invalid: "Saisissez au moins 3 caractères pour rechercher un lieu.",
  };
  return typeof code === "string" && messages[code] ? messages[code] : fallback;
}

export async function geocodeDeliveryAddress(query: string, proximity?: { latitude: number; longitude: number }, purpose: "customer_delivery" | "pickup" | "dropoff" = "customer_delivery"): Promise<{ success: boolean; results: GeocodedAddress[]; query?: string; interpretedQuery?: string; intent?: string; locality?: string | null; neighborhood?: string | null; landmark?: string | null; searchMethod?: GeocodeSearchMethod; hereUsed?: boolean; mapboxUsed?: boolean; geminiInterpretationUsed?: boolean; googleMapsGroundingUsed?: boolean; geminiRankingUsed?: boolean; candidatesCount?: number; attemptedQueries?: string[]; noConfidentMatch?: boolean; retryable?: boolean; error?: string }> {
  const validProximity = proximity && isValidGeocodeCoordinate(proximity.latitude, proximity.longitude)
    ? { latitude: proximity.latitude, longitude: proximity.longitude }
    : undefined;
  const invoke = () => supabase.functions.invoke("geocode-delivery-address", {
    body: { query: query.trim(), purpose, ...(validProximity ? { proximity: validProximity } : {}) },
  });
  let response = await invoke();
  const firstStatus = (response.error as { context?: Response } | null)?.context?.status;
  if (response.error && firstStatus === 401) {
    const refreshed = await supabase.auth.refreshSession();
    if (refreshed.data.session?.access_token) response = await invoke();
  }
  const { data, error } = response;
  if (error) {
    console.error("geocodeDeliveryAddress:", error.message);
    const details = await readGeocodeError(error);
    const status = (error as { context?: Response } | null)?.context?.status;
    return {
      success: false,
      results: [],
      retryable: details.retryable === true,
      error: details.error === "here_search_unavailable" && typeof details.provider_status === "number"
        ? "La recherche d’adresse est momentanément indisponible. Réessayez."
        : geocodeErrorMessage(details.error, status === 401
        ? "Votre session a expiré. Reconnectez-vous avant de rechercher une adresse."
        : status === 502 || status === 503 || status === 504
          ? "La recherche d’adresse est temporairement indisponible. Vérifiez votre connexion puis réessayez."
          : "La recherche d’adresse est momentanément indisponible. Réessayez."),
    };
  }
  if (!data?.success) {
    return { success: false, results: [], error: geocodeErrorMessage(data?.error, "Aucun lieu trouvé pour cette recherche.") };
  }
		return {
    success: true,
    results: parseGeocodeResults(data.results),
    interpretedQuery: typeof data.interpreted_query === "string" ? data.interpreted_query : undefined,
    intent: typeof data.intent === "string" ? data.intent : undefined,
    locality: typeof data.locality === "string" ? data.locality : null,
    neighborhood: typeof data.neighborhood === "string" ? data.neighborhood : null,
    landmark: typeof data.landmark === "string" ? data.landmark : null,
    searchMethod: data.search_method === "here_autocomplete" || data.search_method === "here_discover" || data.search_method === "here_discover_multi_query" || data.search_method === "gemini_first_multi_query"
      || data.search_method === "mapbox" || data.search_method === "gemini_query_expansion_mapbox"
      || data.search_method === "mapbox_no_match" || data.search_method === "mapbox_fallback_after_gemini_error" || data.search_method === "alliance_local_poi"
      ? data.search_method
      : undefined,
    hereUsed: data.here_used === true,
    mapboxUsed: data.mapbox_used === true,
    query: typeof data.query === "string" ? data.query : query.trim(),
    googleMapsGroundingUsed: data.google_maps_grounding_used === true,
    geminiInterpretationUsed: data.gemini_interpretation_used === true,
    geminiRankingUsed: data.gemini_ranking_used === true,
    candidatesCount: typeof data.candidates_count === "number" ? data.candidates_count : undefined,
    attemptedQueries: Array.isArray(data.attempted_queries) ? data.attempted_queries.filter((value: unknown): value is string => typeof value === "string") : undefined,
    noConfidentMatch: data.no_confident_match === true,
  };
}

export type ConfirmedLocation = {
  resolutionId: string;
  purpose: string;
  source: "gps" | "geocoded_address" | "manual_pin";
  provider: string;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  confidence: "high" | "medium" | "low" | null;
  confirmationMethod: "exact_match" | "manual_pin";
  confirmedAt: string;
  expiresAt: string;
};

export async function resolveLocation(input: {
  purpose: "customer_delivery" | "pickup" | "dropoff" | "courier_navigation";
  source: "gps" | "manual_pin";
  latitude: number;
  longitude: number;
  accuracyM?: number | null;
  addressLabel?: string | null;
  query?: string | null;
}): Promise<{ success: boolean; resolutionId?: string; expiresAt?: string; error?: string }> {
  const { data, error } = await supabase.functions.invoke("resolve-location", {
    body: {
      purpose: input.purpose,
      source: input.source,
      latitude: input.latitude,
      longitude: input.longitude,
      accuracy_m: input.accuracyM ?? null,
      address_label: input.addressLabel ?? null,
      query: input.query ?? null,
    },
  });
  if (error) return { success: false, error: await edgeFunctionErrorMessage(error, "Le point n’a pas pu être préparé par le serveur. Vérifiez l’adresse ou le repère puis réessayez.") };
  if (!data?.success || typeof data.resolution_id !== "string") {
    return { success: false, error: data?.error ?? "La résolution serveur du point GPS a échoué." };
  }
  return { success: true, resolutionId: data.resolution_id, expiresAt: data.expires_at };
}

export async function confirmLocation(input: {
  resolutionId: string;
  latitude?: number;
  longitude?: number;
  method: "exact_match" | "manual_pin";
}): Promise<{ success: boolean; location?: ConfirmedLocation; error?: string }> {
  const { data, error } = await supabase.functions.invoke("confirm-location", {
    body: {
      resolution_id: input.resolutionId,
      confirmation_latitude: input.latitude,
      confirmation_longitude: input.longitude,
      confirmation_method: input.method,
    },
  });
  if (error) {
    console.error("confirmLocation:", error.message);
    return { success: false, error: await edgeFunctionErrorMessage(error, "Le serveur n’a pas pu confirmer ce point. Vérifiez le repère puis réessayez.") };
  }
  if (!data?.success || typeof data.resolution_id !== "string") {
    return { success: false, error: data?.error ?? "La confirmation du point GPS a échoué." };
  }
  return {
    success: true,
    location: {
      resolutionId: data.resolution_id,
      purpose: String(data.purpose),
      source: data.source,
      provider: String(data.provider),
      latitude: Number(data.latitude),
      longitude: Number(data.longitude),
      accuracyM: data.accuracy_m === null ? null : Number(data.accuracy_m),
      confidence: data.confidence ?? null,
      confirmationMethod: data.confirmation_method,
      confirmedAt: String(data.confirmed_at),
      expiresAt: String(data.expires_at),
    },
  };
}

/** Transforme une position GPS confirmée en adresse lisible sans exposer la clé Mapbox. */
export async function reverseGeocodeDeliveryLocation(latitude: number, longitude: number): Promise<{
	success: boolean;
	address?: string;
	error?: string;
}> {
	const { data, error } = await supabase.functions.invoke("reverse-geocode-delivery-location", {
		body: { latitude, longitude },
	});
	if (error) {
		console.error("reverseGeocodeDeliveryLocation:", error.message);
		return { success: false, error: await edgeFunctionErrorMessage(error, "Le nom de l’adresse n’a pas pu être déterminé. Vous pouvez compléter l’adresse manuellement.") };
	}
	if (!data?.success || typeof data.address !== "string") {
		return { success: false, error: data?.error ?? "Impossible de déterminer le nom de ce lieu." };
	}
	return { success: true, address: data.address };
}

export async function quoteDeliveryRoute(deliveryResolutionId: string): Promise<{
  success: boolean;
  quoteId?: string;
  distanceKm?: number;
  durationSeconds?: number;
  deliveryFee?: number;
  error?: string;
}> {
  const { data, error } = await supabase.functions.invoke("quote-delivery", {
    body: { delivery_resolution_id: deliveryResolutionId },
  });
  if (error) {
    console.error("quoteDeliveryRoute:", error.message);
    return {
      success: false,
      error: await edgeFunctionErrorMessage(
        error,
        "Le devis de livraison n’a pas pu être calculé. Aucun paiement n’a été lancé; réessayez.",
      ),
    };
  }
  if (!data?.success) {
    return { success: false, error: data?.error ?? "Le devis de livraison est indisponible." };
  }
  const quoteId = typeof data.quote_id === "string" ? data.quote_id : "";
  const distanceKm = Number(data.distance_km);
  const durationSeconds = Number(data.duration_seconds);
  const deliveryFee = Number(data.delivery_fee);
  if (
    !quoteId || !Number.isFinite(distanceKm) || distanceKm < 0 ||
    !Number.isSafeInteger(durationSeconds) || durationSeconds < 0 ||
    !Number.isSafeInteger(deliveryFee) || deliveryFee < 0
  ) {
    return {
      success: false,
      error: "Le devis reçu du serveur est incomplet ou invalide. Aucun paiement n’a été lancé; recommencez le devis.",
    };
  }
  return { success: true, quoteId, distanceKm, durationSeconds, deliveryFee };
}

export type CancelOrderResult = {
  success: boolean;
  error?: string;
};

/**
 * Seul point d'entrée frontend pour transformer le panier en commande.
 * Le RPC vérifie le stock, calcule les montants côté serveur, réserve le stock
 * et vide cart_items dans une transaction.
 */
export async function checkoutCart(
  deliveryAddress: string,
  payerPhone?: string,
  notes?: string,
  deliveryLatitude?: number,
  deliveryLongitude?: number,
  deliveryAccuracyM?: number,
  deliveryLocationSource: "gps" | "manual_confirmation" | "geocoded_address" = "gps",
  deliveryQuoteId?: string,
  pickupContactPhone?: string,
  recipientPhone?: string,
): Promise<CheckoutResult> {
  if (!deliveryAddress.trim()) return { success: false, error: "Adresse de livraison requise." };
  if (!pickupContactPhone?.trim()) return { success: false, error: "Le numéro du lieu de collecte est obligatoire." };
  if (!recipientPhone?.trim()) return { success: false, error: "Le numéro du lieu de livraison est obligatoire." };
  if (!Number.isFinite(deliveryLatitude) || !Number.isFinite(deliveryLongitude)) {
    return { success: false, error: "Confirmez le point GPS de livraison avant de continuer." };
  }
  if (deliveryLatitude! < -90 || deliveryLatitude! > 90 || deliveryLongitude! < -180 || deliveryLongitude! > 180 || (deliveryLatitude === 0 && deliveryLongitude === 0)) {
    return { success: false, error: "Les coordonnées GPS de livraison sont invalides." };
  }

  if (!deliveryQuoteId) return { success: false, error: "Le devis routier est requis avant la commande." };

  const { data, error } = await supabase.rpc("checkout_cart_with_quote", {
    p_delivery_address: deliveryAddress.trim(),
    p_customer_phone: payerPhone?.trim() || null,
    p_notes: notes?.trim() || null,
    p_delivery_latitude: deliveryLatitude,
    p_delivery_longitude: deliveryLongitude,
    p_delivery_accuracy_m: Number.isFinite(deliveryAccuracyM) ? deliveryAccuracyM : null,
    p_delivery_location_source: deliveryLocationSource,
    p_delivery_quote_id: deliveryQuoteId,
    p_pickup_contact_phone: pickupContactPhone.trim(),
    p_recipient_phone: recipientPhone.trim(),
  });

  if (error) {
    console.error("checkoutCart:", error.message);
    if (error.message.includes("pickup_contact_phone_required_or_invalid")) return { success: false, error: "Le numéro du lieu de collecte est obligatoire et doit être un numéro ivoirien valide." };
    if (error.message.includes("recipient_phone_required_or_invalid")) return { success: false, error: "Le numéro du lieu de livraison est obligatoire et doit être un numéro ivoirien valide." };
    return { success: false, error: error.message };
  }

  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.order_id) return { success: false, error: "La commande n'a pas été retournée par le serveur." };

  return {
    success: true,
    order: {
      id: row.order_id,
      status: row.status,
      subtotal: Number(row.subtotal),
      delivery_fee: Number(row.delivery_fee),
      total_amount: Number(row.total_amount),
    },
  };
}

/**
 * L'annulation est entièrement décidée par le backend : le RPC vérifie la
 * propriété, le statut, l'absence de paiement et restitue stock + panier.
 */
export async function cancelUnpaidOrder(orderId: string): Promise<CancelOrderResult> {
  const { data, error } = await supabase.rpc("cancel_unpaid_order", { p_order_id: orderId });
  if (error) {
    console.error("cancelUnpaidOrder:", error.message);
    const messages: Record<string, string> = {
      authentication_required: "Votre session a expiré. Reconnectez-vous avant d'annuler la commande.",
      order_not_found: "Cette commande n'est pas accessible avec votre compte client.",
      order_not_cancellable: "Cette commande n'est plus annulable dans son état actuel.",
      payment_already_started: "Cette commande ne peut plus être annulée car une tentative de paiement existe déjà.",
      order_fulfillment_started: "Cette commande ne peut plus être annulée car sa préparation a commencé.",
    };
    const code = Object.keys(messages).find((key) => error.message.toLowerCase().includes(key));
    return { success: false, error: code ? messages[code] : "Le serveur a refusé l'annulation. Actualisez la commande avant de réessayer." };
  }
  return { success: data === true || (Array.isArray(data) && data[0] === true) };
}

export async function listCustomerOrders(userId: string): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), deliveries(*)")
    .eq("customer_id", userId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listCustomerOrders:", error.message);
    return [];
  }
  return (data ?? []) as Order[];
}

export async function getCustomerOrder(userId: string, orderId: string): Promise<Order | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), deliveries(*)")
    .eq("id", orderId)
    .eq("customer_id", userId)
    .maybeSingle();
  if (error) {
    console.error("getCustomerOrder:", error.message);
    return null;
  }
  return data as Order | null;
}

export type CustomerOrderLookupResult =
  | { order: Order; error?: never }
  | { order?: never; error: "invalid_reference" | "not_found" | "ambiguous" | "unavailable" };

export async function findCustomerOrderByReference(userId: string, reference: string): Promise<CustomerOrderLookupResult> {
  const compact = reference.trim().toUpperCase().replace(/[\s]/g, "");
  const publicReference = compact.replace(/^#/, "");
  const isPublicReference = /^AC-[0-9A-Z]{5}$/.test(publicReference);
  const normalized = isPublicReference
    ? publicReference
    : publicReference.replace(/^#/, "").replace(/[-]/g, "").toLowerCase();
  if (!isPublicReference && !/^(?:[0-9a-f]{8}|[0-9a-f]{32})$/.test(normalized)) return { error: "invalid_reference" };

  const { data, error } = await supabase.rpc("find_my_order_ids_by_reference", { p_reference: normalized });
  if (error) {
    console.error("findCustomerOrderByReference:", error.message);
    return { error: "unavailable" };
  }
  const matches = (Array.isArray(data) ? data : []) as Array<{ order_id: string }>;
  if (matches.length === 0) return { error: "not_found" };
  if (matches.length > 1) return { error: "ambiguous" };

  const order = await getCustomerOrder(userId, matches[0].order_id);
  return order ? { order } : { error: "unavailable" };
}

/** Vue vendeur : les lignes de commande filtrées par boutique. */
export async function listShopOrders(shopId: string): Promise<Order[]> {
  const { data, error } = await supabase.rpc("seller_list_shop_orders", { p_shop_id: shopId });
  if (error) {
    console.error("listShopOrders:", error.message);
    return [];
  }
  const grouped = new Map<string, Order>();
  for (const row of (data ?? []) as Array<{
    order_id: string;
    order_status: OrderStatus;
    order_created_at: string;
    item_id: string;
    item_shop_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    item_subtotal: number;
  }>) {
    const item = {
      id: row.item_id,
      order_id: row.order_id,
      shop_id: row.item_shop_id,
      product_name: row.product_name,
      quantity: row.quantity,
      unit_price: Number(row.unit_price),
      subtotal: Number(row.item_subtotal),
      created_at: row.order_created_at,
    };
    const existing = grouped.get(row.order_id);
    if (existing) {
      existing.order_items = [...(existing.order_items ?? []), item];
      continue;
    }
    grouped.set(row.order_id, {
      id: row.order_id,
      customer_id: "",
      status: row.order_status,
      subtotal: 0,
      delivery_fee: 0,
      total_amount: 0,
      delivery_address: "",
      created_at: row.order_created_at,
      updated_at: row.order_created_at,
      order_items: [item],
    });
  }
  return [...grouped.values()];
}

/** Le vendeur passe uniquement le statut autorisé via un RPC serveur restreint. */
export async function updateOrderStatus(orderId: string, status: OrderStatus): Promise<boolean> {
  if (!["preparing", "cancelled"].includes(status)) return false;
  const { data, error } = await supabase.rpc("seller_update_order_status", {
    p_order_id: orderId,
    p_status: status,
  });
  if (error) {
    console.error("updateOrderStatus:", error.message);
    return false;
  }
  return data === true;
}

export async function listShopPreparations(shopId: string): Promise<ShopPreparation[]> {
  const { data, error } = await supabase
    .from("shop_preparations")
    .select("*")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listShopPreparations:", error.message);
    return [];
  }
  return (data ?? []) as ShopPreparation[];
}

export async function markPreparationReady(preparationId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("seller_mark_preparation_ready", {
    p_preparation_id: preparationId,
  });
  if (error) {
    console.error("markPreparationReady:", error.message);
    return false;
  }
  return data === true;
}

export async function listShopItemFulfillments(shopId: string): Promise<OrderItemFulfillment[]> {
  // La RLS `order_item_fulfillment_select_paid_related` limite déjà cette
  // lecture aux articles payés de la boutique du vendeur. La lecture directe
  // évite de perdre les lignes lorsque la RPC et le bundle frontend ne sont
  // pas déployés exactement au même moment. La RPC reste un repli sécurisé.
  const { data, error } = await supabase
    .from("order_item_fulfillment")
    .select("*")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false })
    .limit(500);
  if (!error) return (data ?? []) as OrderItemFulfillment[];

  console.warn("listShopItemFulfillments direct read failed; falling back to RPC:", error.message);
  const { data: rpcData, error: rpcError } = await supabase.rpc("seller_list_shop_item_fulfillments", {
    p_shop_id: shopId,
  });
  if (rpcError) {
    console.error("listShopItemFulfillments:", rpcError.message);
    return [];
  }
  return (rpcData ?? []) as OrderItemFulfillment[];
}

/**
 * Relecture ciblée utilisée lorsqu’une commande apparaît avant sa ligne dans
 * la réponse globale (cas possible avec une commande historique ou après une
 * propagation PostgREST). La RLS vérifie toujours boutique + paiement.
 */
export async function getShopItemFulfillment(shopId: string, orderItemId: string): Promise<OrderItemFulfillment | null> {
  const { data, error } = await supabase
    .from("order_item_fulfillment")
    .select("*")
    .eq("order_item_id", orderItemId)
    .maybeSingle();
  if (!error) return (data as OrderItemFulfillment | null) ?? null;

  const { data: rpcData, error: rpcError } = await supabase.rpc("seller_list_shop_item_fulfillments", { p_shop_id: shopId });
  if (rpcError) {
    console.error("getShopItemFulfillment:", error.message);
    return null;
  }
  return ((rpcData ?? []) as OrderItemFulfillment[]).find((item) => item.order_item_id === orderItemId) ?? null;
}

export async function updateOrderItemFulfillment(
  fulfillmentId: string,
  status: OrderItemFulfillmentStatus,
  quantityServed: number,
  unavailableReason?: string,
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("seller_update_order_item_fulfillment", {
    p_fulfillment_id: fulfillmentId,
    p_status: status,
    p_quantity_served: quantityServed,
    p_unavailable_reason: unavailableReason?.trim() || null,
  });
  if (error) {
    console.error("updateOrderItemFulfillment:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true };
}

export async function validateOrderForDelivery(orderId: string): Promise<{ success: boolean; deliveryId?: string; error?: string }> {
  const { data, error } = await supabase.rpc("admin_validate_order_for_delivery", { p_order_id: orderId });
  if (error) {
    console.error("validateOrderForDelivery:", error.message);
    return { success: false, error: error.message };
  }
  return { success: true, deliveryId: typeof data === "string" ? data : undefined };
}

/** Vue admin en lecture seule des commandes réelles. */
export async function listAllOrders(): Promise<Order[]> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), order_item_fulfillment(*), shop_preparations(*), deliveries(*)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("listAllOrders:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Order[];
}

/** Lecture admin ciblée : permet d’ouvrir un lien profond hors de la liste paginée. */
export async function getAdminOrderById(orderId: string): Promise<Order | null> {
  const { data, error } = await supabase
    .from("orders")
    .select("*, order_items(*), order_item_fulfillment(*), shop_preparations(*), deliveries(*)")
    .eq("id", orderId)
    .maybeSingle();
  if (error) {
    console.error("getAdminOrderById:", error.message);
    return null;
  }
  return (data as Order | null) ?? null;
}

/** Paiements liés à une commande, lus par sa FK sans supposer une relation imbriquée PostgREST. */
export async function getAdminOrderPayments(orderId: string): Promise<Payment[]> {
  const { data, error } = await supabase
    .from("payments")
    .select("id,order_id,user_id,provider,transaction_reference,amount,status,payment_method,paid_at,created_at,updated_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) {
    console.error("getAdminOrderPayments:", error.message);
    return [];
  }
  return (data ?? []) as Payment[];
}
