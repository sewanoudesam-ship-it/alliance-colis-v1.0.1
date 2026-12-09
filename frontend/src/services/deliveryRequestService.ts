import { supabase } from "../lib/supabase";
import type { GeocodeMetadata } from "./orderService";
import { edgeFunctionErrorMessage } from "./edgeFunctionErrors";

export type DeliveryRequestMode = "L2" | "L3";

export type DeliveryRequestDraftInput = {
  deliveryMode: DeliveryRequestMode;
  pickupAddress: string;
  pickupLatitude: number;
  pickupLongitude: number;
  deliveryAddress: string;
  deliveryLatitude: number;
  deliveryLongitude: number;
  pickupContactPhone?: string;
  recipientPhone?: string;
  instructions?: string;
  originShopId?: string;
};

export async function createDeliveryRequestDraft(input: DeliveryRequestDraftInput): Promise<{ success: boolean; requestId?: string; error?: string }> {
  const { data, error } = await supabase.rpc("create_delivery_request_draft", {
    p_delivery_mode: input.deliveryMode,
    p_pickup_address: input.pickupAddress,
    p_pickup_latitude: input.pickupLatitude,
    p_pickup_longitude: input.pickupLongitude,
    p_delivery_address: input.deliveryAddress,
    p_delivery_latitude: input.deliveryLatitude,
    p_delivery_longitude: input.deliveryLongitude,
    p_pickup_contact_phone: input.pickupContactPhone?.trim() || null,
    p_recipient_phone: input.recipientPhone?.trim() || null,
    p_instructions: input.instructions?.trim() || null,
    p_origin_shop_id: input.originShopId ?? null,
    p_order_id: null,
  });
  if (error) {
    if (error.message.includes("pickup_contact_phone_required_or_invalid")) return { success: false, error: "Le numéro du lieu de collecte est obligatoire et doit être un numéro ivoirien valide." };
    if (error.message.includes("recipient_phone_required_or_invalid")) return { success: false, error: "Le numéro du lieu de livraison est obligatoire et doit être un numéro ivoirien valide." };
    return { success: false, error: error.message };
  }
  return typeof data === "string" ? { success: true, requestId: data } : { success: false, error: "La demande n’a pas pu être créée." };
}

export async function setDeliveryRequestPayerPhone(requestId: string, payerPhone: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.rpc("set_delivery_request_payer_phone", {
    p_request_id: requestId,
    p_payer_phone: payerPhone.trim(),
  });
  if (error) return { success: false, error: error.message };
  return { success: true };
}

export async function quoteDeliveryRequest(requestId: string, metadata?: { pickupResolutionId?: string | null; deliveryResolutionId?: string | null; pickupLocationSource?: "gps" | "manual_confirmation" | "geocoded_address"; pickupAccuracyM?: number | null; pickupGeocode?: GeocodeMetadata | null; deliveryLocationSource?: "gps" | "manual_confirmation" | "geocoded_address"; deliveryAccuracyM?: number | null; deliveryGeocode?: GeocodeMetadata | null }): Promise<{ success: boolean; distanceKm?: number; durationSeconds?: number; deliveryFee?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke("quote-delivery-request", { body: {
    delivery_request_id: requestId,
    pickup_resolution_id: metadata?.pickupResolutionId ?? null,
    delivery_resolution_id: metadata?.deliveryResolutionId ?? null,
    pickup_location_source: metadata?.pickupLocationSource,
    pickup_accuracy_m: Number.isFinite(metadata?.pickupAccuracyM) ? metadata?.pickupAccuracyM : null,
    pickup_geocode: metadata?.pickupGeocode ?? null,
    delivery_location_source: metadata?.deliveryLocationSource,
    delivery_accuracy_m: Number.isFinite(metadata?.deliveryAccuracyM) ? metadata?.deliveryAccuracyM : null,
    delivery_geocode: metadata?.deliveryGeocode ?? null,
  } });
  if (error) return { success: false, error: await edgeFunctionErrorMessage(error, "Le devis serveur n’a pas pu être calculé. Vos informations sont conservées; réessayez.") };
  if (!data?.success) return { success: false, error: data?.error ?? "Le devis de course est indisponible." };
  return {
    success: true,
    distanceKm: typeof data.distance_km === "number" ? data.distance_km : undefined,
    durationSeconds: typeof data.duration_seconds === "number" ? data.duration_seconds : undefined,
    deliveryFee: typeof data.delivery_fee === "number" ? data.delivery_fee : undefined,
  };
}
