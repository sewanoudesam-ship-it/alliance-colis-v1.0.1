import {
  fetchVerifiedProviderStatus,
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeProviderStatus,
} from "./feexpay.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("normalise et classe les statuts sans élargir la liste des succès", () => {
  assert(
    normalizeProviderStatus(" successful ") === "SUCCESSFUL",
    "status must be normalized",
  );
  assert(
    normalizeProviderStatus(null) === "UNKNOWN",
    "missing status must be unknown",
  );
  for (const status of ["SUCCESSFUL", "SUCCESS", "PAID"]) {
    assert(isProviderSuccess(status), `${status} should succeed`);
  }
  for (const status of ["FAILED", "FAILURE"]) {
    assert(isProviderFailure(status), `${status} should fail`);
  }
  for (const status of ["CANCELLED", "CANCELED"]) {
    assert(isProviderCancellation(status), `${status} should cancel`);
  }
  assert(
    !isProviderSuccess("PENDING") && !isProviderSuccess("UNKNOWN"),
    "pending/unknown must never confirm payment",
  );
});

Deno.test(
  "FeexPay status lookup accepts only the exact reference, integer amount and callback",
  async () => {
    const originalFetch = globalThis.fetch;
    const expectedUrl =
      "https://sandbox-api.feexpay.me/api/transactions/public/single/status/ref%2F123";
    const cases: Array<{
      name: string;
      response: () => Response;
      expectedReason?: string;
      expectedValid?: boolean;
    }> = [
      {
        name: "valid pending snapshot",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 2500,
              callback_info: "order-1",
              status: "pending",
            }),
            { status: 200 },
          ),
        expectedValid: true,
      },
      {
        name: "reference mismatch",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "other",
              amount: 2500,
              callback_info: "order-1",
              status: "SUCCESS",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_reference_mismatch",
      },
      {
        name: "fractional amount",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 2500.5,
              callback_info: "order-1",
              status: "SUCCESS",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_amount_mismatch",
      },
      {
        name: "wrong callback",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 2500,
              callback_info: "other-order",
              status: "SUCCESS",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_callback_mismatch",
      },
      {
        name: "provider unavailable",
        response: () => new Response("unavailable", { status: 503 }),
        expectedReason: "provider_status_unavailable",
      },
      {
        name: "malformed provider body",
        response: () => new Response("not-json", { status: 200 }),
        expectedReason: "provider_status_invalid",
      },
    ];

    try {
      for (const testCase of cases) {
        let requestUrl = "";
        let authorization = "";
        globalThis.fetch = (input, init) => {
          requestUrl = String(input);
          authorization = new Headers(init?.headers).get("Authorization") ?? "";
          return Promise.resolve(testCase.response());
        };
        const result = await fetchVerifiedProviderStatus(
          "unit-test-key",
          "https://sandbox-api.feexpay.me",
          "ref/123",
          2500,
          "order-1",
        );
        assert(
          requestUrl === expectedUrl,
          `${testCase.name}: unexpected status endpoint`,
        );
        assert(
          authorization === "Bearer unit-test-key",
          `${testCase.name}: missing bearer auth`,
        );
        if (testCase.expectedValid) {
          assert(result.valid, `${testCase.name}: expected valid response`);
          assert(
            result.status === "PENDING",
            "provider state must be normalized",
          );
        } else {
          assert(!result.valid, `${testCase.name}: expected rejection`);
          assert(
            result.reason === testCase.expectedReason,
            `${testCase.name}: wrong rejection reason: ${result.reason}`,
          );
        }
      }

      globalThis.fetch = () => Promise.reject(new Error("network timeout"));
      const unavailable = await fetchVerifiedProviderStatus(
        "unit-test-key",
        "https://sandbox-api.feexpay.me",
        "ref/123",
        2500,
        "order-1",
      );
      assert(
        !unavailable.valid &&
          unavailable.reason === "provider_status_unavailable",
        "network errors must be unavailable, never success",
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  },
);
