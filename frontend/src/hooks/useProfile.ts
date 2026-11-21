import { useEffect, useState, useCallback } from "react";
import { getProfile } from "../services/profileService";
import { getPrimaryRole } from "../types";
import type { Profile } from "../types";

export default function useProfile(userId?: string) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorKind, setErrorKind] = useState<"missing" | "network" | "unknown" | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      setErrorKind(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setErrorKind(null);
    try {
      const data = await getProfile(userId);
      if (!data) throw new Error("profile_not_found");
      setProfile(data);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Impossible de charger le profil.";
      console.error("useProfile:", message);
      setProfile(null);
      setError(message);
      const normalized = message.toLowerCase();
      setErrorKind(message === "profile_not_found" ? "missing" : /network|fetch|timeout|offline|session|auth|jwt/.test(normalized) ? "network" : "unknown");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  return { profile, role: profile ? getPrimaryRole(profile) : null, loading, error, errorKind, refresh };
}
