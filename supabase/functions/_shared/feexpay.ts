export type ProviderSnapshot = {
  reference?: unknown;
  status?: unknown;
  amount?: unknown;
  callback_info?: unknown;
  phoneNumber?: unknown;
  phone_number?: unknown;
  phone?: unknown;
  reason?: unknown;
  responsemsg?: unknown;
  payment_url?: unknown;
};

export type ProviderStatusCheck =
  | {
    valid: true;
    status: string;
    amount: number;
    reference: string;
    callbackInfo: string;
    paymentUrl?: string;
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

export type ProviderPayoutStatusCheck =
  | {
    valid: true;
    status: string;
    amount: number;
    reference: string;
    phone: string;
    snapshot: ProviderSnapshot;
  }
  | {
    valid: false;
    reason:
      | "provider_status_unavailable"
      | "provider_status_invalid"
      | "provider_reference_mismatch"
      | "provider_amount_mismatch"
      | "provider_phone_mismatch"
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
    paymentUrl:
      typeof snapshot.payment_url === "string" &&
          /^https:\/\//i.test(snapshot.payment_url)
        ? snapshot.payment_url
        : undefined,
  };
}

export function normalizeCIPayoutPhone(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const digits = String(value).replace(/\D/g, "");
  if (/^22501[0-9]{8}$/.test(digits)) return digits;
  if (/^01[0-9]{8}$/.test(digits)) return `225${digits}`;
  return null;
}

export function toFeexPayCIPayoutPhone(value: unknown): string | null {
  return normalizeCIPayoutPhone(value);
}

export function toFeexPayPayoutPhone(
  network: string,
  value: unknown,
): string | null {
  if (!["mtn", "moov", "wave"].includes(network)) return null;
  if (network === "wave") {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const digits = String(value).replace(/\D/g, "");
    if (/^22507[0-9]{8}$/.test(digits)) return digits;
    if (/^07[0-9]{8}$/.test(digits)) return `225${digits}`;
    return null;
  }
  return normalizeCIPayoutPhone(value);
}

export function feexPayPayoutPath(network: string): string | null {
  const paths: Record<string, string> = {
    mtn: "/api/payouts/public/mtn_ci",
    moov: "/api/payouts/public/moov_ci",
    wave: "/api/payouts/public/wave_ci",
  };
  return paths[network] ?? null;
}

export async function fetchVerifiedPayoutStatus(
  apiKey: string,
  baseUrl: string,
  reference: string,
  expectedAmount: number,
  expectedPhone: string,
  expectedCallbackInfo: string,
  network = "moov",
): Promise<ProviderPayoutStatusCheck> {
  let response: Response;
  try {
    response = await fetch(
      `${baseUrl}/api/payouts/status/public/${encodeURIComponent(reference)}`,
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

  const providerPhone = toFeexPayPayoutPhone(
    network,
    snapshot.phoneNumber ?? snapshot.phone_number ?? snapshot.phone,
  );
  const normalizedExpectedPhone = toFeexPayPayoutPhone(network, expectedPhone);
  if (
    !providerPhone || !normalizedExpectedPhone ||
    providerPhone !== normalizedExpectedPhone
  ) {
    return { valid: false, reason: "provider_phone_mismatch" };
  }
  if (
    !expectedCallbackInfo ||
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
    phone: providerPhone,
    snapshot,
  };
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

export function providerBaseUrl(): string {
  return resolveProviderBaseUrl(
    Deno.env.get("FEEXPAY_ENVIRONMENT"),
    Deno.env.get("FEEXPAY_BASE_URL"),
  );
}

export const FEEXPAY_NETWORKS = [
  "mtn_ci",
  "moov_ci",
  "orange_ci",
  "wave_ci",
] as const;

export function configuredFeexPayNetworks(
  value: string | undefined,
): Set<string> {
  const values = value?.split(",").map((item) => item.trim()).filter(Boolean) ??
    [];
  const unique = new Set(values);
  if (
    values.length !== FEEXPAY_NETWORKS.length ||
    unique.size !== FEEXPAY_NETWORKS.length ||
    FEEXPAY_NETWORKS.some((network) => !unique.has(network))
  ) {
    throw new Error("feexpay_networks_required");
  }
  return unique;
}

export function validateFeexPayApiKey(
  environmentValue: string | undefined,
  apiKeyValue: string | undefined,
): string {
  const environment = environmentValue?.trim().toLowerCase();
  const apiKey = apiKeyValue?.trim();
  if (!apiKey) throw new Error("feexpay_api_key_required");
  if (environment === "sandbox" && !apiKey.startsWith("test_key_")) {
    throw new Error("feexpay_api_key_environment_mismatch");
  }
  if (environment === "production" && apiKey.startsWith("test_key_")) {
    throw new Error("feexpay_api_key_environment_mismatch");
  }
  if (environment !== "sandbox" && environment !== "production") {
    throw new Error("feexpay_environment_required");
  }
  return apiKey;
}
