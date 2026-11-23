import { supabase } from "../lib/supabase";
import type { NotificationType } from "../types";

export type AppNotification = {
  id: string;
  user_id: string;
  title: string;
  message: string;
  type: NotificationType;
  is_read: boolean;
  reference_type?: string | null;
  reference_id?: string | null;
  created_at: string;
  read_at?: string | null;
  target_surface: "customer" | "professional";
};

export type NotificationSurface = "customer" | "professional";

export async function listNotifications(userId: string, surface: NotificationSurface): Promise<AppNotification[]> {
  const { data, error } = await supabase
    .from("notifications")
    .select("id,user_id,title,message,type,is_read,reference_type,reference_id,created_at,read_at,target_surface")
    .eq("user_id", userId)
    .eq("target_surface", surface)
    .order("created_at", { ascending: false })
    .limit(30);

  if (error) throw new Error(error.message);
  return (data ?? []) as AppNotification[];
}

export async function markNotificationRead(notificationId: string, userId: string, surface: NotificationSurface): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("id", notificationId)
    .eq("user_id", userId)
    .eq("target_surface", surface);

  if (error) throw new Error(error.message);
}

export async function markAllNotificationsRead(userId: string, surface: NotificationSurface): Promise<void> {
  const { error } = await supabase
    .from("notifications")
    .update({ is_read: true, read_at: new Date().toISOString() })
    .eq("user_id", userId)
    .eq("target_surface", surface)
    .eq("is_read", false);

  if (error) throw new Error(error.message);
}
