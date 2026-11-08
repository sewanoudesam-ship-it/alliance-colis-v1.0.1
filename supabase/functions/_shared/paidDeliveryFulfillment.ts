export type PaidDeliveryFulfillmentResult =
  | { ok: true; deliveryId: string }
  | { ok: false };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function ensurePaidDeliveryFulfillment(
  call: () => PromiseLike<{ data: unknown; error: unknown | null }>,
): Promise<PaidDeliveryFulfillmentResult> {
  try {
    const result = await call();
    if (
      result.error || typeof result.data !== "string" ||
      !UUID_PATTERN.test(result.data)
    ) {
      return { ok: false };
    }
    return { ok: true, deliveryId: result.data };
  } catch {
    return { ok: false };
  }
}
