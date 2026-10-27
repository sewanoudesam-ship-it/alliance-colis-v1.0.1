import { supabase } from "../lib/supabase";
import type { Order, OrderItemFulfillment, OrderItemFulfillmentStatus, OrderStatus, ShopPreparation } from "../types";

export type CheckoutOrder = Pick<Order, "id" | "status" | "subtotal" | "delivery_fee" | "total_amount">;

export type CheckoutResult = {
  success: boolean;
  order?: CheckoutOrder;
  error?: string;
};

export type GeocodedAddress = {
  id: string | null;
  place_name: string;
  latitude: number;
  longitude: number;
  relevance: number | null;
  feature_type: string | null;
  matched_query?: string;
};

export type GeocodeSearchMethod = "mapbox" | "gemini_query_expansion_mapbox" | "mapbox_no_match";

export async function geocodeDeliveryAddress(query: string, proximity?: { latitude: number; longitude: number }): Promise<{ success: boolean; results: GeocodedAddress[]; searchMethod?: GeocodeSearchMethod; geminiExpansionUsed?: boolean; error?: string }> {
  const { data, error } = await supabase.functions.invoke("geocode-delivery-address", {
    body: { query: query.trim(), proximity },
  });
  if (error) {
    console.error("geocodeDeliveryAddress:", error.message);
    return { success: false, results: [], error: error.message };
  }
  if (!data?.success) {
    if (data?.error === "geocoding_provider_failed") {
      return {
        success: false,
        results: [],
        error: `Mapbox a refusé la recherche (HTTP ${data.provider_status ?? "inconnu"}${data.provider_code ? `, ${data.provider_code}` : ""}). Vérifiez le token serveur et ses permissions Geocoding.`,
      };
    }
    return { success: false, results: [], error: data?.error ?? "Adresse introuvable." };
  }
	return {
    success: true,
    results: Array.isArray(data.results) ? data.results : [],
    searchMethod: typeof data.search_method === "string" ? data.search_method as GeocodeSearchMethod : undefined,
    geminiExpansionUsed: data.gemini_expansion_used === true,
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
		return { success: false, error: error.message };
	}
	if (!data?.success || typeof data.address !== "string") {
		return { success: false, error: data?.error ?? "Impossible de déterminer le nom de ce lieu." };
	}
	return { success: true, address: data.address };
}

export async function quoteDeliveryRoute(deliveryLatitude: number, deliveryLongitude: number): Promise<{
  success: boolean;
  quoteId?: string;
  distanceKm?: number;
  durationSeconds?: number;
  deliveryFee?: number;
  error?: string;
}> {
  const { data, error } = await supabase.functions.invoke("quote-delivery", {
    body: { delivery_latitude: deliveryLatitude, delivery_longitude: deliveryLongitude },
  });
  if (error) {
    console.error("quoteDeliveryRoute:", error.message);
    return { success: false, error: error.message };
  }
  if (!data?.success) return { success: false, error: data?.error ?? "Le devis de livraison est indisponible." };
  return { success: true, quoteId: data.quote_id, distanceKm: Number(data.distance_km), durationSeconds: Number(data.duration_seconds), deliveryFee: Number(data.delivery_fee) };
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
  customerPhone?: string,
  notes?: string,
  deliveryLatitude?: number,
  deliveryLongitude?: number,
  deliveryAccuracyM?: number,
  deliveryLocationSource: "gps" | "manual_confirmation" | "geocoded_address" = "gps",
  deliveryQuoteId?: string,
): Promise<CheckoutResult> {
  if (!deliveryAddress.trim()) return { success: false, error: "Adresse de livraison requise." };
  if (!Number.isFinite(deliveryLatitude) || !Number.isFinite(deliveryLongitude)) {
    return { success: false, error: "Confirmez le point GPS de livraison avant de continuer." };
  }
  if (deliveryLatitude! < -90 || deliveryLatitude! > 90 || deliveryLongitude! < -180 || deliveryLongitude! > 180 || (deliveryLatitude === 0 && deliveryLongitude === 0)) {
    return { success: false, error: "Les coordonnées GPS de livraison sont invalides." };
  }

  if (!deliveryQuoteId) return { success: false, error: "Le devis routier est requis avant la commande." };

  const { data, error } = await supabase.rpc("checkout_cart_with_quote", {
    p_delivery_address: deliveryAddress.trim(),
    p_customer_phone: customerPhone?.trim() || null,
    p_notes: notes?.trim() || null,
    p_delivery_latitude: deliveryLatitude,
    p_delivery_longitude: deliveryLongitude,
    p_delivery_accuracy_m: Number.isFinite(deliveryAccuracyM) ? deliveryAccuracyM : null,
    p_delivery_location_source: deliveryLocationSource,
    p_delivery_quote_id: deliveryQuoteId,
  });

  if (error) {
    console.error("checkoutCart:", error.message);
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
  const { data, error } = await supabase
    .from("order_item_fulfillment")
    .select("*")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false });
  if (error) {
    console.error("listShopItemFulfillments:", error.message);
    return [];
  }
  return (data ?? []) as OrderItemFulfillment[];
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
    .select("*, order_items(*), order_item_fulfillment(*), deliveries(*)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) {
    console.error("listAllOrders:", error.message);
    throw new Error(error.message);
  }
  return (data ?? []) as Order[];
}
