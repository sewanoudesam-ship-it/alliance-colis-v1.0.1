type EdgeErrorPayload = {
  error?: unknown;
  message?: unknown;
  provider_code?: unknown;
  provider_status?: unknown;
};

const EDGE_ERROR_MESSAGES: Record<string, string> = {
  method_not_allowed: "Cette action n’est pas disponible dans ce contexte. Rechargez la page puis réessayez.",
  invalid_json: "Les informations envoyées n’ont pas pu être lues. Vérifiez les champs puis réessayez.",
  backend_not_configured: "Le service de devis est momentanément indisponible. Réessayez plus tard.",
  unauthorized: "Votre session a expiré. Reconnectez-vous puis réessayez.",
  delivery_request_id_required: "La demande de course est incomplète. Recommencez le devis.",
  delivery_request_not_found: "La demande de course n’est plus disponible. Recommencez le parcours.",
  delivery_request_not_accessible: "Cette demande n’est pas accessible avec votre compte.",
  delivery_request_lookup_failed: "La demande de course n’a pas pu être vérifiée. Réessayez dans un instant.",
  delivery_request_not_quoteable: "Cette demande ne peut plus être tarifée. Recommencez le parcours.",
  invalid_delivery_mode: "Le type de course est invalide. Recommencez le parcours.",
  l3_origin_shop_unavailable: "La boutique d’origine n’est plus disponible. Choisissez une autre boutique.",
  l3_origin_shop_lookup_failed: "La boutique sélectionnée ne peut pas être vérifiée actuellement. Réessayez.",
  pickup_location_resolution_required: "Le point de collecte n’a pas été confirmé par le serveur. Revenez à l’étape de collecte et confirmez le repère.",
  delivery_location_resolution_required: "Le point de livraison n’a pas été confirmé par le serveur. Revenez à l’étape de livraison et confirmez le repère.",
  pickup_location_resolution_not_found: "La confirmation du point de collecte a expiré ou est introuvable. Confirmez-le à nouveau.",
  delivery_location_resolution_not_found: "La confirmation du point de livraison a expiré ou est introuvable. Confirmez-le à nouveau.",
  pickup_location_resolution_lookup_failed: "La confirmation du point de collecte n’a pas pu être vérifiée. Confirmez-le à nouveau.",
  delivery_location_resolution_lookup_failed: "La confirmation du point de livraison n’a pas pu être vérifiée. Confirmez-le à nouveau.",
  pickup_location_resolution_not_confirmed: "Confirmez le point de collecte sur la carte avant de demander le devis.",
  delivery_location_resolution_not_confirmed: "Confirmez le point de livraison sur la carte avant de demander le devis.",
  location_gps_accuracy_insufficient: "La précision fournie par le GPS est insuffisante. Autorisez la position précise dans Android/Chrome et réessayez; le point n’a pas été confirmé.",
  delivery_gps_accuracy_insufficient: "La précision GPS est insuffisante. Autorisez la position précise dans Android/Chrome, réessayez à ciel ouvert ou corrigez le repère sur la carte.",
  delivery_location_manual_confirmation_required: "Cette adresse est trop générale. Ajustez le repère sur la carte et confirmez le lieu exact.",
  invalid_delivery_location_source: "La source de localisation n’a pas pu être vérifiée. Confirmez à nouveau le point sur la carte.",
  invalid_delivery_accuracy: "La précision de localisation est invalide. Confirmez à nouveau le point sur la carte.",
  invalid_delivery_request_coordinates: "Un des points de course est invalide. Vérifiez et confirmez les deux repères sur la carte.",
  routing_not_configured: "Le calcul d’itinéraire est momentanément indisponible. Réessayez plus tard.",
  routing_provider_unreachable: "Le service d’itinéraire ne répond pas actuellement. Vos informations sont conservées; réessayez dans un instant.",
  route_not_found: "Aucun itinéraire routier n’a été trouvé entre ces deux points. Ajustez un repère sur la carte puis relancez le devis.",
  delivery_fee_calculation_failed: "Le tarif de la course n’a pas pu être calculé. Réessayez dans un instant.",
  delivery_rate_configuration_invalid: "Le tarif de livraison configuré dans la base n’a pas pu être chargé. Aucune commande ni aucun paiement n’a été créé; réessayez dans un instant.",
  active_warehouse_coordinates_missing: "Le point de départ du trajet n’est pas configuré. Aucune commande ni aucun paiement n’a été créé.",
  active_warehouse_coordinates_invalid: "Le point de départ du trajet est invalide. Aucune commande ni aucun paiement n’a été créé.",
  delivery_quote_persist_failed: "Le devis de livraison n’a pas pu être enregistré. Aucune commande ni aucun paiement n’a été créé; réessayez.",
  delivery_location_resolution_consumption_failed: "La confirmation d’un point a déjà été utilisée. Recommencez la confirmation du point concerné.",
  delivery_request_quote_persist_failed: "Le devis n’a pas pu être enregistré. Vos points restent disponibles; réessayez.",
  address_not_found: "Aucune adresse lisible n’a été trouvée près de ce repère. Complétez l’adresse ou ajustez le point sur la carte.",
  geocoding_not_configured: "Le service de recherche d’adresse est momentanément indisponible.",
  geocoding_provider_unreachable: "Le service d’adresse ne répond pas actuellement. Réessayez dans un instant.",
  geocoding_provider_failed: "L’adresse n’a pas pu être déterminée par le service cartographique. Vérifiez l’adresse ou déplacez le repère.",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Récupère et traduit le JSON renvoyé par une Edge Function non-2xx. */
export async function edgeFunctionErrorMessage(error: unknown, fallback: string): Promise<string> {
  const errorRecord = asRecord(error);
  const context = errorRecord?.context;
  if (context !== null && typeof context === "object" && "clone" in context && typeof context.clone === "function") {
    try {
      const response = context as Response;
      const payload = asRecord(await response.clone().json()) as EdgeErrorPayload | null;
      const code = typeof payload?.error === "string" ? payload.error : null;
      if (code === "route_not_found" && typeof payload?.provider_code === "string") {
        return `Aucun itinéraire routier n’a été trouvé (${payload.provider_code}). Ajustez un repère sur la carte puis relancez le devis.`;
      }
      if (code && EDGE_ERROR_MESSAGES[code]) return EDGE_ERROR_MESSAGES[code];
      if (code && /^[a-z0-9_]{2,80}$/i.test(code)) {
        return `${fallback} (code : ${code}). Vos informations sont conservées; réessayez ou contactez le support si le problème persiste.`;
      }
      if (typeof payload?.message === "string" && payload.message.trim()) return payload.message.trim().slice(0, 240);
    } catch {
      // La réponse peut ne pas être du JSON; utiliser le message de repli ci-dessous.
    }
  }
  return fallback;
}
