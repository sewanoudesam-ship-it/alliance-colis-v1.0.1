import { verifyFeexPayHmac } from "./feexpayWebhookSignature.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const TEST_SECRET = "fxp_whsec_test_9vQ2kXr7LmN4pT8wZ1yB6cD3fH5jK0sA";
const TIMESTAMP = "1762790400";
const DELIVERY_ID = "9b2f6c1e-4d7a-4b8e-a1c3-5e6f7a8b9c0d";
const BODY =
  '{"reference":"1e636dff-6b81-499e-bf8b-64b4a07a02a8","status":"SUCCESSFUL","amount":250}';
const SIGNATURE =
  "eea4da5dab69a92b2daf07af713c0a474b7bcc1fdaf5b4bea38ff22b63300664";

function validHeaders(overrides: Record<string, string> = {}): Headers {
  return new Headers({
    "x-feexpay-timestamp": TIMESTAMP,
    "x-feexpay-delivery-id": DELIVERY_ID,
    "x-feexpay-signature": `v1=${SIGNATURE}`,
    ...overrides,
  });
}

Deno.test("valide le vecteur HMAC-SHA256 officiel FeexPay v1", async () => {
  const result = await verifyFeexPayHmac(
    validHeaders(),
    BODY,
    TEST_SECRET,
    (Number(TIMESTAMP) + 30) * 1000,
  );
  assert(
    result.valid,
    "the official FeexPay signature vector must be accepted",
  );
});

Deno.test("classifie les rejets HMAC sans exposer le secret", async () => {
  const nowMs = (Number(TIMESTAMP) + 30) * 1000;
  const cases: Array<{
    headers: Headers;
    secret: string;
    nowMs?: number;
    expected: string;
  }> = [
    { headers: validHeaders(), secret: "", expected: "secret_missing" },
    {
      headers: validHeaders({ "x-feexpay-timestamp": "" }),
      secret: TEST_SECRET,
      expected: "timestamp_missing",
    },
    {
      headers: validHeaders({ "x-feexpay-timestamp": "not-a-time" }),
      secret: TEST_SECRET,
      expected: "timestamp_invalid",
    },
    {
      headers: validHeaders({ "x-feexpay-delivery-id": "" }),
      secret: TEST_SECRET,
      expected: "delivery_id_missing",
    },
    {
      headers: validHeaders({ "x-feexpay-signature": "" }),
      secret: TEST_SECRET,
      expected: "signature_missing",
    },
    {
      headers: validHeaders(),
      secret: TEST_SECRET,
      nowMs: (Number(TIMESTAMP) + 301) * 1000,
      expected: "timestamp_outside_tolerance",
    },
    {
      headers: validHeaders({ "x-feexpay-signature": "v1=00" }),
      secret: TEST_SECRET,
      expected: "signature_invalid",
    },
  ];

  for (const testCase of cases) {
    const result = await verifyFeexPayHmac(
      testCase.headers,
      BODY,
      testCase.secret,
      testCase.nowMs ?? nowMs,
    );
    assert(!result.valid, `expected ${testCase.expected} rejection`);
    if (!result.valid) {
      assert(
        result.reason === testCase.expected,
        `unexpected reason: ${result.reason}`,
      );
      assert(
        !JSON.stringify(result).includes(TEST_SECRET),
        "secret must never appear in diagnostics",
      );
    }
  }
});
