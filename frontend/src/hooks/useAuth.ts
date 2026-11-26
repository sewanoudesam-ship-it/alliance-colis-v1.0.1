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
    // Publier l’état hors ligne tant que la session Supabase est encore valide.
    await setCourierOffline();
    await stopNativeCourierLocation();
    await supabase.auth.signOut();
    setUser(null);
  }

  return { user, initializing, logout };
}
