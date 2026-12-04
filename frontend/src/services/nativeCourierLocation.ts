import { Capacitor, registerPlugin } from "@capacitor/core";
import { supabase } from "../lib/supabase";

interface NativeSessionTokens {
  accessToken: string | null;
  refreshToken: string | null;
}
interface NativeCourierLocationPlugin {
  start(options: {
    supabaseUrl: string;
    anonKey: string;
    accessToken: string;
    refreshToken: string;
    isAvailable: boolean;
    deliveryId: string | null;
  }): Promise<void>;
  update(options: {
    isAvailable?: boolean;
    deliveryId?: string | null;
    accessToken?: string;
    refreshToken?: string;
  }): Promise<void>;
  getSessionTokens(): Promise<NativeSessionTokens>;
  stop(): Promise<void>;
}

const NativeLocation = registerPlugin<NativeCourierLocationPlugin>("CourierLocation");
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function startNativeCourierLocation(isAvailable: boolean, deliveryId: string | null): Promise<void> {
  if (!isNativeAndroid()) return;
  if (!supabaseUrl || !anonKey) throw new Error("La configuration du suivi GPS sécurisé est manquante.");
  await restoreNativeCourierSession();
  const { data, error } = await supabase.auth.getSession();
  if (error || !data.session?.access_token || !data.session.refresh_token) {
    throw new Error("Reconnectez-vous pour activer le suivi GPS en arrière-plan.");
  }
  await NativeLocation.start({
    supabaseUrl,
    anonKey,
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    isAvailable,
    deliveryId,
  });
}

export async function updateNativeCourierLocation(isAvailable: boolean, deliveryId: string | null): Promise<void> {
  if (!isNativeAndroid()) return;
  const { data } = await supabase.auth.getSession();
  await NativeLocation.update({
    isAvailable,
    deliveryId,
    accessToken: data.session?.access_token,
    refreshToken: data.session?.refresh_token,
  });
}

export async function restoreNativeCourierSession(): Promise<void> {
  if (!isNativeAndroid()) return;
  const nativeSession = await NativeLocation.getSessionTokens();
  if (!nativeSession.accessToken || !nativeSession.refreshToken) return;
  const { data } = await supabase.auth.getSession();
  if (data.session?.access_token === nativeSession.accessToken && data.session.refresh_token === nativeSession.refreshToken) return;
  const { error } = await supabase.auth.setSession({
    access_token: nativeSession.accessToken,
    refresh_token: nativeSession.refreshToken,
  });
  if (error) throw error;
}

export async function stopNativeCourierLocation(): Promise<void> {
  if (!isNativeAndroid()) return;
  await NativeLocation.stop();
}
