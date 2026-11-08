import { paymentReferenceDecision } from "./paymentReferenceGuard.ts";

Deno.test("permits linking a provider reference only when no reference exists", () => {
  if (paymentReferenceDecision(null, "sandbox-ref-1") !== "link") {
    throw new Error("an unlinked payment should accept a verified reference");
  }
});

Deno.test("treats the same existing provider reference as idempotent", () => {
  if (
    paymentReferenceDecision("sandbox-ref-1", "sandbox-ref-1") !==
      "already_linked"
  ) {
    throw new Error("the same provider reference should be idempotent");
  }
});

Deno.test("rejects a different reference for an already-linked payment", () => {
  if (
    paymentReferenceDecision("sandbox-ref-1", "sandbox-ref-2") !==
      "reference_conflict"
  ) {
    throw new Error(
      "a conflicting provider reference must not replace the original",
    );
  }
});

Deno.test("rejects empty provider references", () => {
  if (paymentReferenceDecision(null, "   ") !== "invalid_reference") {
    throw new Error("an empty provider reference must be rejected");
  }
});
