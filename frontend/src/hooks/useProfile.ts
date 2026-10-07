import { useEffect, useState, useCallback } from "react";
import { getProfile } from "../services/profileService";
import { getPrimaryRole } from "../types";
import type { Profile } from "../types";

export default function useProfile(userId?: string) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setProfile(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await getProfile(userId);
      setProfile(data);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Impossible de charger le profil.";
      console.error("useProfile:", message);
      setProfile(null);
      setError(message);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  return { profile, role: profile ? getPrimaryRole(profile) : null, loading, error, refresh };
}
