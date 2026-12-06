import { useEffect, useState } from "react";
import { isReferralProgramActive } from "../services/referralProgramService";

const REFERRAL_STATUS_REFRESH_MS = 60_000;

export default function useReferralProgramStatus(): boolean {
  const [isActive, setIsActive] = useState(false);

  useEffect(() => {
    let disposed = false;
    let requestInFlight = false;

    const refresh = async () => {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const active = await isReferralProgramActive();
        if (!disposed) setIsActive(active);
      } catch {
        if (!disposed) setIsActive(false);
      } finally {
        requestInFlight = false;
      }
    };

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };

    void refresh();
    const intervalId = window.setInterval(() => void refresh(), REFERRAL_STATUS_REFRESH_MS);
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      disposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

  return isActive;
}
