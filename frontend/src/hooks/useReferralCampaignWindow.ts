import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { getReferralCampaignWindow, type ReferralCampaignWindow } from "../services/referralService";

type ReferralCampaignWindowState = {
  requestKey: string;
  campaignWindow: ReferralCampaignWindow | null;
  resolved: boolean;
};

const REFRESH_FALLBACK_MS = 30_000;
const MAX_TIMEOUT_MS = 2_147_000_000;

export default function useReferralCampaignWindow(userId: string | undefined, eligible: boolean) {
  const requestKey = `${userId ?? ""}:${eligible ? "eligible" : "ineligible"}`;
  const [state, setState] = useState<ReferralCampaignWindowState>({ requestKey: "", campaignWindow: null, resolved: false });

  useEffect(() => {
    if (!userId || !eligible) return;

    let disposed = false;
    let requestSequence = 0;
    let deadlineTimer: number | undefined;
    let refreshTimer: number | undefined;

    const clearTimers = () => {
      if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer);
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      deadlineTimer = undefined;
      refreshTimer = undefined;
    };

    const scheduleFallback = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => { void refresh(); }, REFRESH_FALLBACK_MS);
    };

    async function refresh() {
      const sequence = ++requestSequence;
      const requestStartedAt = performance.now();
      try {
        const campaignWindow = await getReferralCampaignWindow();
        if (disposed || sequence !== requestSequence) return;
        setState({ requestKey, campaignWindow, resolved: true });

        if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer);
        deadlineTimer = undefined;

        if (campaignWindow) {
          const target = campaignWindow.is_open
            ? Date.parse(campaignWindow.closes_at)
            : Date.parse(campaignWindow.starts_at);
          const serverNow = Date.parse(campaignWindow.server_now);
          if (Number.isFinite(target) && Number.isFinite(serverNow)) {
            const roundTripMs = performance.now() - requestStartedAt;
            const delay = Math.max(100, Math.min(MAX_TIMEOUT_MS, target - serverNow - roundTripMs / 2));
            const closesAtBoundary = campaignWindow.is_open;
            deadlineTimer = window.setTimeout(() => {
              if (disposed) return;
              if (closesAtBoundary) setState({ requestKey, campaignWindow: null, resolved: true });
              void refresh();
            }, delay);
          }
        }
        scheduleFallback();
      } catch (error) {
        if (disposed || sequence !== requestSequence) return;
        console.error("getReferralCampaignWindow:", error);
        setState({ requestKey, campaignWindow: null, resolved: true });
        if (deadlineTimer !== undefined) window.clearTimeout(deadlineTimer);
        deadlineTimer = undefined;
        scheduleFallback();
      }
    }

    void refresh();

    const channel = supabase
      .channel(`referral-campaign-window-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        const notification = payload.new as { reference_type?: unknown };
        if (notification.reference_type === "referral_campaign") void refresh();
      })
      .subscribe();

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      disposed = true;
      requestSequence += 1;
      clearTimers();
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      void supabase.removeChannel(channel);
    };
  }, [eligible, requestKey, userId]);

  const stateMatchesRequest = state.requestKey === requestKey;
  return {
    campaignWindow: eligible && stateMatchesRequest ? state.campaignWindow : null,
    resolved: !userId || !eligible || (stateMatchesRequest && state.resolved),
    available: eligible && stateMatchesRequest && state.campaignWindow?.is_open === true,
  };
}
