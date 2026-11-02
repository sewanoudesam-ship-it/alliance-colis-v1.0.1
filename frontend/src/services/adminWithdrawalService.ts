import { supabase } from "../lib/supabase";

export type AdminWithdrawal = {
  id: string;
  request_id?: string;
  wallet_id: string;
  amount: number;
  status: "pending" | "processing" | "paid" | "rejected" | "failed";
  network: string;
  phone: string;
  owner_name: string | null;
  owner_email: string | null;
  owner_phone: string | null;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
  provider_reference: string | null;
  rejection_reason: string | null;
  payout_attempt_id?: string | null;
  payout_status?: string | null;
  payout_reference?: string | null;
  payout_last_error?: string | null;
  payout_created_at?: string | null;
  audit_events?: Array<{
    from_status?: string | null;
    to_status: string;
    actor_type?: string | null;
    reason?: string | null;
    provider_reference?: string | null;
    created_at: string;
  }>;
};

export async function listAdminWithdrawals(status = "all"): Promise<AdminWithdrawal[]> {
  const { data, error } = await supabase.rpc("list_admin_wallet_withdrawal_history", { p_status: status });
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    ...row,
    id: row.request_id,
    amount: Number(row.amount ?? 0),
    audit_events: Array.isArray(row.audit_events) ? row.audit_events : [],
  })) as AdminWithdrawal[];
}

export async function reviewAdminWithdrawal(
  id: string,
  status: "processing" | "rejected",
  reason?: string,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await supabase.rpc("review_wallet_withdrawal", {
    p_request_id: id,
    p_to_status: status,
    p_reason: reason || null,
    p_provider_reference: null,
  });
  return error ? { ok: false, error: error.message } : { ok: true };
}

async function edgeErrorMessage(error: unknown): Promise<string> {
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const payload: unknown = await context.clone().json();
      if (payload && typeof payload === "object" && "error" in payload) {
        const message = (payload as { error?: unknown }).error;
        if (typeof message === "string") return message;
      }
    } catch {
      // Fall through to the Supabase Functions error message.
    }
  }
  return error instanceof Error ? error.message : "payout_request_failed";
}

export async function launchFeexPayPayout(
  requestId: string,
): Promise<{ ok: boolean; error?: string; status?: string }> {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (sessionError || !accessToken) {
    return { ok: false, error: "admin_session_required" };
  }

  const { data, error } = await supabase.functions.invoke("feexpay-create-payout", {
    body: { request_id: requestId },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (error) return { ok: false, error: await edgeErrorMessage(error) };
  const status = typeof data?.status === "string"
    ? data.status
    : typeof data?.result?.status === "string"
    ? data.result.status
    : undefined;
  return { ok: true, status };
}
