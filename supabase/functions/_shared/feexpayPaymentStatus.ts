import {
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
} from "./feexpay.ts";

export type FeexPayPaymentTransition =
  | "paid"
  | "failed"
  | "cancelled"
  | "pending"
  | "unknown";

export function resolveFeexPayPaymentTransition(
  value: unknown,
): FeexPayPaymentTransition {
  const status = normalizeProviderStatus(value);
  if (isProviderSuccess(status)) return "paid";
  if (isProviderFailure(status)) return "failed";
  if (isProviderCancellation(status)) return "cancelled";
  if (status === "PENDING") return "pending";
  return "unknown";
}
