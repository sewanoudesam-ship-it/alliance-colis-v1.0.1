import { resolveFeexPayPaymentTransition } from "./feexpayPaymentStatus.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("classifie uniquement les statuts FeexPay explicitement pris en charge", () => {
  const cases: Array<[unknown, string]> = [
    ["SUCCESSFUL", "paid"],
    [" success ", "paid"],
    ["PAID", "paid"],
    ["FAILED", "failed"],
    ["FAILURE", "failed"],
    ["CANCELLED", "cancelled"],
    ["CANCELED", "cancelled"],
    ["PENDING", "pending"],
    ["unknown-provider-state", "unknown"],
    [null, "unknown"],
  ];

  for (const [providerStatus, expected] of cases) {
    assert(
      resolveFeexPayPaymentTransition(providerStatus) === expected,
      `unexpected transition for ${String(providerStatus)}`,
    );
  }
});
