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

export function resolveProviderBaseUrl(
  environmentValue: string | undefined,
  configuredValue: string | undefined,
): string {
  const environment = environmentValue?.trim().toLowerCase();
  const configured = configuredValue?.trim();
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("feexpay_environment_required");
  }
  if (!configured) throw new Error("feexpay_base_url_required");

  let parsed: URL;
  try {
    parsed = new URL(configured);
  } catch {
    throw new Error("feexpay_base_url_invalid");
  }
  if (
    parsed.protocol !== "https:" || parsed.username || parsed.password ||
    parsed.search || parsed.hash || !["", "/"].includes(parsed.pathname)
  ) {
    throw new Error("feexpay_base_url_invalid");
  }

  const expectedHost = environment === "sandbox"
    ? "sandbox-api.feexpay.me"
    : "api-v2.feexpay.me";
  if (parsed.hostname.toLowerCase() !== expectedHost) {
    throw new Error("feexpay_environment_mismatch");
  }
  return parsed.origin;
}

export function resolveProviderBaseUrlFromApiKey(
  apiKey: string,
  configuredValue: string | undefined,
  environmentValue?: string,
): string {
  if (!apiKey.trim()) throw new Error("feexpay_api_key_required");

  const inferredEnvironment = apiKey.startsWith("test_key_")
    ? "sandbox"
    : "production";
  const configuredEnvironment = environmentValue?.trim().toLowerCase();
  if (
    configuredEnvironment &&
    configuredEnvironment !== inferredEnvironment
  ) {
    throw new Error("feexpay_key_environment_mismatch");
  }

  const environment = configuredEnvironment ?? inferredEnvironment;
  const defaultUrl = environment === "sandbox"
    ? "https://sandbox-api.feexpay.me"
    : "https://api-v2.feexpay.me";
  return resolveProviderBaseUrl(
    environment,
    configuredValue?.trim() || defaultUrl,
  );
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
