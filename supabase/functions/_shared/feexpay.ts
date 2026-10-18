export type ProviderSnapshot = {
  reference?: unknown;
  status?: unknown;
  amount?: unknown;
  callback_info?: unknown;
};

export type ProviderStatusCheck =
  | {
    valid: true;
    status: string;
    amount: number;
    reference: string;
    callbackInfo: string;
  }
  | {
    valid: false;
    reason:
      | "provider_status_unavailable"
      | "provider_status_invalid"
      | "provider_reference_mismatch"
      | "provider_amount_mismatch"
      | "provider_callback_mismatch";
  };

export function normalizeProviderStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "UNKNOWN";
}

export function isProviderSuccess(status: string): boolean {
  return ["SUCCESSFUL", "SUCCESS", "PAID"].includes(status);
}

export function isProviderFailure(status: string): boolean {
  return ["FAILED", "FAILURE"].includes(status);
}

export function isProviderCancellation(status: string): boolean {
  return ["CANCELLED", "CANCELED"].includes(status);
}

export async function fetchVerifiedProviderStatus(
  apiKey: string,
  baseUrl: string,
  reference: string,
  expectedAmount: number,
  expectedCallbackInfo: string,
): Promise<ProviderStatusCheck> {
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/api/transactions/public/single/status/${
        encodeURIComponent(reference)
      }`,
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(12000),
      },
    );
  } catch {
    return { valid: false, reason: "provider_status_unavailable" };
  }
  if (!response.ok) {
    return { valid: false, reason: "provider_status_unavailable" };
  }

  let snapshot: ProviderSnapshot;
  try {
    snapshot = await response.json() as ProviderSnapshot;
  } catch {
    return { valid: false, reason: "provider_status_invalid" };
  }

  if (
    typeof snapshot.reference !== "string" || snapshot.reference !== reference
  ) {
    return { valid: false, reason: "provider_reference_mismatch" };
  }
  const amount = Number(snapshot.amount);
  if (!Number.isSafeInteger(amount) || amount !== expectedAmount) {
    return { valid: false, reason: "provider_amount_mismatch" };
  }
  if (
    typeof snapshot.callback_info !== "string" ||
    snapshot.callback_info !== expectedCallbackInfo
  ) {
    return { valid: false, reason: "provider_callback_mismatch" };
  }

  return {
    valid: true,
    status: normalizeProviderStatus(snapshot.status),
    amount,
    reference,
    callbackInfo: snapshot.callback_info,
  };
}
