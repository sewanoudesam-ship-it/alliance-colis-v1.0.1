export type PaymentReferenceDecision =
  | "link"
  | "already_linked"
  | "invalid_reference"
  | "reference_conflict";

export function paymentReferenceDecision(
  currentReference: unknown,
  candidateReference: unknown,
): PaymentReferenceDecision {
  if (
    typeof candidateReference !== "string" ||
    candidateReference.trim().length === 0
  ) {
    return "invalid_reference";
  }

  if (currentReference === null || currentReference === undefined) {
    return "link";
  }

  return currentReference === candidateReference
    ? "already_linked"
    : "reference_conflict";
}
