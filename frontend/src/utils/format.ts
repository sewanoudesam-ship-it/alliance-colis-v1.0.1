/** Formatte un montant en Francs CFA, ex : formatFCFA(1200) -> "1 200 FCFA". */
export function formatFCFA(amount: number): string {
  return `${Math.round(amount).toLocaleString("fr-FR")} FCFA`;
}

/** Formatte une date courte en français, ex : "17 juil. 2026". */
export function formatDateShort(iso: string): string {
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** Référence publique stable d’une commande, ex : AC-7F2A1. */
export function formatOrderReference(order: { id: string; public_reference?: string | null } | string): string {
  if (typeof order === "string") return `#${order.slice(0, 8).toUpperCase()}`;
  return `#${order.public_reference ?? order.id.slice(0, 8).toUpperCase()}`;
}
