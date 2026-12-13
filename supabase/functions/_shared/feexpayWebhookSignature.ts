export type FeexPaySignatureFailureReason =
  | "secret_missing"
  | "secret_configuration_conflict"
  | "timestamp_missing"
  | "timestamp_invalid"
  | "delivery_id_missing"
  | "signature_missing"
  | "timestamp_outside_tolerance"
  | "signature_invalid";

export type FeexPaySignatureCheck =
  | { valid: true }
  | { valid: false; reason: FeexPaySignatureFailureReason };

const hexToBytes = (value: string): Uint8Array | null => {
  if (!/^[0-9a-f]{64}$/i.test(value)) return null;
  const bytes = new Uint8Array(32);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
};

const constantTimeEqual = (
  expected: Uint8Array,
  actual: Uint8Array,
): boolean => {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected[index] ^ actual[index];
  }
  return difference === 0;
};

/**
 * Verify FeexPay's documented v1 HMAC-SHA256 signature over
 * `${timestamp}.${deliveryId}.${rawBody}`. Only the reason code is returned;
 * callers must never log the secret, signature, or raw body.
 */
export async function verifyFeexPayHmac(
  headers: Headers,
  rawBody: string,
  secret: string,
  nowMs = Date.now(),
): Promise<FeexPaySignatureCheck> {
  if (!secret.trim()) return { valid: false, reason: "secret_missing" };

  const timestamp = headers.get("x-feexpay-timestamp")?.trim() ?? "";
  const deliveryId = headers.get("x-feexpay-delivery-id")?.trim() ?? "";
  const signatureHeader = headers.get("x-feexpay-signature")?.trim() ?? "";

  if (!timestamp) return { valid: false, reason: "timestamp_missing" };
  if (!/^\d+$/.test(timestamp)) {
    return { valid: false, reason: "timestamp_invalid" };
  }
  if (!deliveryId) return { valid: false, reason: "delivery_id_missing" };
  if (!signatureHeader) {
    return { valid: false, reason: "signature_missing" };
  }

  const timestampSeconds = Number(timestamp);
  const age = Math.abs(Math.floor(nowMs / 1000) - timestampSeconds);
  if (!Number.isSafeInteger(timestampSeconds) || !Number.isSafeInteger(age)) {
    return { valid: false, reason: "timestamp_invalid" };
  }
  if (age > 300) {
    return { valid: false, reason: "timestamp_outside_tolerance" };
  }

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      key,
      new TextEncoder().encode(`${timestamp}.${deliveryId}.${rawBody}`),
    ),
  );

  for (const part of signatureHeader.split(",")) {
    const [version, value] = part.trim().split("=", 2);
    const candidate = version === "v1" && value ? hexToBytes(value) : null;
    if (candidate && constantTimeEqual(digest, candidate)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: "signature_invalid" };
}
