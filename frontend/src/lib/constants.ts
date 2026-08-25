import type { Country } from "../types";

/** Pays supportés CEDEAO/UEMOA — liste unique utilisée partout dans l'app. */
export const COUNTRIES: Country[] = [
  { code: "BJ", name: "Bénin", prefix: "+229" },
  { code: "BF", name: "Burkina Faso", prefix: "+226" },
  { code: "CV", name: "Cap-Vert", prefix: "+238" },
  { code: "CI", name: "Côte d'Ivoire", prefix: "+225" },
  { code: "GM", name: "Gambie", prefix: "+220" },
  { code: "GH", name: "Ghana", prefix: "+233" },
  { code: "GN", name: "Guinée", prefix: "+224" },
  { code: "GW", name: "Guinée-Bissau", prefix: "+245" },
  { code: "LR", name: "Liberia", prefix: "+231" },
  { code: "ML", name: "Mali", prefix: "+223" },
  { code: "MR", name: "Mauritanie", prefix: "+222" },
  { code: "NE", name: "Niger", prefix: "+227" },
  { code: "NG", name: "Nigeria", prefix: "+234" },
  { code: "SN", name: "Sénégal", prefix: "+221" },
  { code: "SL", name: "Sierra Leone", prefix: "+232" },
  { code: "TG", name: "Togo", prefix: "+228" },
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

/** Le choix du moyen de paiement est présenté par la page PayDunya hébergée. */
export const PAYMENT_PROVIDER_LABEL = "PayDunya";
