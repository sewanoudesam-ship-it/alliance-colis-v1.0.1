import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { User } from "@supabase/supabase-js";
import { setCourierOffline } from "../services/courierPresenceService";
import { stopNativeCourierLocation } from "../services/nativeCourierLocation";

export default function useAuth() {
  const [user, setUser] = useState<User | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
    let mounted = true;

    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setUser(data.session?.user ?? null);
      setInitializing(false);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  async function logout() {
    // Le nettoyage coursier est best-effort : une erreur de rôle, de réseau ou
    // du plugin Android ne doit jamais empêcher la fermeture de la session.
    const cleanup = Promise.allSettled([setCourierOffline(), stopNativeCourierLocation()]);
    let cleanupTimeout: number | undefined;
    await Promise.race([
      cleanup,
      new Promise<void>((resolve) => { cleanupTimeout = window.setTimeout(resolve, 800); }),
    ]);
    if (cleanupTimeout !== undefined) window.clearTimeout(cleanupTimeout);

    try {
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) console.warn("Déconnexion locale Supabase :", error.message);
    } catch (error) {
      console.error("Déconnexion locale Supabase :", error);
    } finally {
      setUser(null);
    }
  }

  return { user, initializing, logout };
}
