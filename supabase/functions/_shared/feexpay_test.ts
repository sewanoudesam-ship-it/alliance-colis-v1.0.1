import {
  configuredFeexPayNetworks,
  fetchVerifiedPayoutStatus,
  fetchVerifiedProviderStatus,
  isProviderCancellation,
  isProviderFailure,
  isProviderSuccess,
  normalizeCIPayoutPhone,
  normalizeProviderStatus,
  resolveProviderBaseUrl,
  toFeexPayCIPayoutPhone,
  toFeexPayPayoutPhone,
  validateFeexPayApiKey,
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
  "FeexPay Payin status lookup accepts only the exact reference, integer amount and callback",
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

Deno.test("normalise les numéros de bénéficiaire Moov CI au format FeexPay", () => {
  assert(
    toFeexPayCIPayoutPhone("0140317901") === "2250140317901",
    "local Moov CI number must gain the 225 country code",
  );
  assert(
    normalizeCIPayoutPhone("+225 01 40317901") === "2250140317901",
    "international phone formats must normalize consistently",
  );
  assert(
    toFeexPayCIPayoutPhone("0212345678") === null,
    "unsupported prefixes must never be sent to FeexPay",
  );
  assert(
    toFeexPayCIPayoutPhone("0500000000") === null,
    "an MTN-prefixed number must never be sent as a Moov payout",
  );
  assert(
    normalizeCIPayoutPhone("+225 07 00000000") === null,
    "an Orange-prefixed number must never be verified as a Moov beneficiary",
  );
  assert(
    toFeexPayPayoutPhone("wave", "0140317901") === "2250140317901",
    "a Live Wave payout may use the standard 01 Côte d’Ivoire prefix",
  );
  assert(
    toFeexPayPayoutPhone("wave", "+225 01 40317901") === "2250140317901",
    "Live Wave payout numbers must normalize consistently",
  );
  assert(
    toFeexPayPayoutPhone("wave", "0212345678") === null,
    "invalid Côte d’Ivoire prefixes must never be sent to FeexPay",
  );
});

Deno.test("isole les bases d’API Sandbox et Production FeexPay", () => {
  assert(
    resolveProviderBaseUrl("sandbox", "https://sandbox-api.feexpay.me/") ===
      "https://sandbox-api.feexpay.me",
    "sandbox must resolve only to the sandbox host",
  );
  assert(
    resolveProviderBaseUrl("production", "https://api-v2.feexpay.me") ===
      "https://api-v2.feexpay.me",
    "production must resolve only to the production host",
  );

  for (
    const [environment, url] of [
      ["sandbox", "https://api-v2.feexpay.me"],
      ["production", "https://sandbox-api.feexpay.me"],
      ["sandbox", "http://sandbox-api.feexpay.me"],
    ]
  ) {
    let rejected = false;
    try {
      resolveProviderBaseUrl(environment, url);
    } catch {
      rejected = true;
    }
    assert(rejected, `${environment} must reject ${url}`);
  }
});

Deno.test("exige les cinq réseaux explicites sans repli implicite", () => {
  const networks = configuredFeexPayNetworks(
    "wave_ci,orange_ci,mtn_ci,djamo_ci,moov_ci",
  );
  assert(networks.size === 5, "all five networks must be enabled");

  for (
    const value of [
      undefined,
      "mtn_ci",
      "wave_ci,orange_ci,mtn_ci,djamo_ci,moov_ci,moov_ci",
      "wave_ci,orange_ci,mtn_ci,moov_ci,unknown",
    ]
  ) {
    let rejected = false;
    try {
      configuredFeexPayNetworks(value);
    } catch {
      rejected = true;
    }
    assert(
      rejected,
      `invalid network configuration must be rejected: ${value}`,
    );
  }
});

Deno.test("refuse de déduire l’environnement depuis la clé FeexPay", () => {
  assert(
    validateFeexPayApiKey("sandbox", "test_key_example") === "test_key_example",
    "sandbox test keys must be accepted",
  );
  assert(
    validateFeexPayApiKey("production", "live_key_example") ===
      "live_key_example",
    "production keys must be accepted when not test keys",
  );
  for (
    const [environment, key] of [
      ["sandbox", "live_key_example"],
      ["production", "test_key_example"],
    ]
  ) {
    let rejected = false;
    try {
      validateFeexPayApiKey(environment, key);
    } catch {
      rejected = true;
    }
    assert(rejected, `${environment} must reject an incompatible key`);
  }
});

Deno.test(
  "FeexPay Payout status lookup verifies reference, integer amount and beneficiary",
  async () => {
    const originalFetch = globalThis.fetch;
    const expectedUrl =
      "https://sandbox-api.feexpay.me/api/payouts/status/public/ref%2F123";
    const cases: Array<{
      name: string;
      response: () => Response;
      expectedReason?: string;
      expectedValid?: boolean;
    }> = [
      {
        name: "valid successful Moov CI payout",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 20000,
              phoneNumber: "2250140317901",
              callback_info: "attempt-1",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedValid: true,
      },
      {
        name: "callback mismatch",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 20000,
              phoneNumber: "2250140317901",
              callback_info: "another-attempt",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_callback_mismatch",
      },
      {
        name: "missing callback identity",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 20000,
              phoneNumber: "2250140317901",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_callback_mismatch",
      },
      {
        name: "reference mismatch",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "other",
              amount: 20000,
              phoneNumber: "2250140317901",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_reference_mismatch",
      },
      {
        name: "amount mismatch",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 19999,
              phoneNumber: "2250140317901",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_amount_mismatch",
      },
      {
        name: "wrong beneficiary",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 20000,
              phoneNumber: "2250500000000",
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_phone_mismatch",
      },
      {
        name: "missing beneficiary",
        response: () =>
          new Response(
            JSON.stringify({
              reference: "ref/123",
              amount: 20000,
              status: "SUCCESSFUL",
            }),
            { status: 200 },
          ),
        expectedReason: "provider_phone_mismatch",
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
        const result = await fetchVerifiedPayoutStatus(
          "unit-test-key",
          "https://sandbox-api.feexpay.me",
          "ref/123",
          20000,
          "0140317901",
          "attempt-1",
        );
        assert(
          requestUrl === expectedUrl,
          `${testCase.name}: unexpected Payout status endpoint`,
        );
        assert(
          authorization === "Bearer unit-test-key",
          `${testCase.name}: missing bearer auth`,
        );
        if (testCase.expectedValid) {
          assert(result.valid, `${testCase.name}: expected valid response`);
          assert(result.status === "SUCCESSFUL", "status must be normalized");
          assert(
            result.phone === "2250140317901",
            "beneficiary must be normalized",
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
      const unavailable = await fetchVerifiedPayoutStatus(
        "unit-test-key",
        "https://sandbox-api.feexpay.me",
        "ref/123",
        20000,
        "0140317901",
        "attempt-1",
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
