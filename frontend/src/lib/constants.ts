import type { Country } from "../types";

/** Pays supportés CEDEAO/UEMOA — liste unique utilisée partout dans l'app. */
export const COUNTRIES: Country[] = [
  { code: "BJ", name: "Bénin", flag: "🇧🇯", prefix: "+229" },
  { code: "BF", name: "Burkina Faso", flag: "🇧🇫", prefix: "+226" },
  { code: "CV", name: "Cap-Vert", flag: "🇨🇻", prefix: "+238" },
  { code: "CI", name: "Côte d'Ivoire", flag: "🇨🇮", prefix: "+225" },
  { code: "GM", name: "Gambie", flag: "🇬🇲", prefix: "+220" },
  { code: "GH", name: "Ghana", flag: "🇬🇭", prefix: "+233" },
  { code: "GN", name: "Guinée", flag: "🇬🇳", prefix: "+224" },
  { code: "GW", name: "Guinée-Bissau", flag: "🇬🇼", prefix: "+245" },
  { code: "LR", name: "Liberia", flag: "🇱🇷", prefix: "+231" },
  { code: "ML", name: "Mali", flag: "🇲🇱", prefix: "+223" },
  { code: "MR", name: "Mauritanie", flag: "🇲🇷", prefix: "+222" },
  { code: "NE", name: "Niger", flag: "🇳🇪", prefix: "+227" },
  { code: "NG", name: "Nigeria", flag: "🇳🇬", prefix: "+234" },
  { code: "SN", name: "Sénégal", flag: "🇸🇳", prefix: "+221" },
  { code: "SL", name: "Sierra Leone", flag: "🇸🇱", prefix: "+232" },
  { code: "TG", name: "Togo", flag: "🇹🇬", prefix: "+228" },
];

export const ORDER_STATUS_LABELS: Record<string, string> = {
  pending: "En attente",
  payment_pending: "Paiement en attente",
  paid: "Payée",
  preparing: "En préparation",
  waiting_courier: "En attente de coursier",
  courier_assigned: "Coursier assigné",
  picked_up: "Colis récupéré",
  in_delivery: "En livraison",
  delivered: "Livrée",
  completed: "Terminée",
  cancelled: "Annulée",
  refunded: "Remboursée",
};

export const DELIVERY_STATUS_LABELS: Record<string, string> = {
  waiting: "En attente d'assignation",
  assigned: "Attribuée",
  accepted: "Acceptée",
  picked_up: "Colis récupéré",
  in_progress: "En cours de livraison",
  delivered: "Livrée",
  failed: "Échec de livraison",
  cancelled: "Annulée",
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  pending: "En attente",
  processing: "En cours",
  reconciliation_pending: "Vérification nécessaire — ne pas repayer",
  paid: "Payé",
  failed: "Échec du paiement",
  cancelled: "Annulé",
  refunded: "Remboursé",
  expired: "Expiré",
};

/** Le paiement mobile money est initié côté serveur via FeexPay. */
export const PAYMENT_PROVIDER_LABEL = "FeexPay";
