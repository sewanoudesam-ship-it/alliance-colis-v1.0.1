import { useCallback, useEffect, useState } from "react";
import { listNotifications, markAllNotificationsRead, markNotificationRead, type NotificationSurface } from "../../services/notificationService";
import type { AppNotification } from "../../services/notificationService";
import { supabase } from "../../lib/supabase";
import { CANONICAL_APP_ORIGIN, enableWebPush, isOfficialPushOrigin, isWebPushSupported } from "../../services/webPushService";
import { disableMobileUpdatePush, enableMobileUpdatePush, isMobileUpdatePushAvailable, isMobileUpdatePushEnabled, NATIVE_NOTIFICATION_REFRESH_EVENT, refreshMobileUpdatePushSubscription } from "../../services/mobileUpdatePushService";

type Props = { userId: string; surface: NotificationSurface; adminMode?: boolean };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export default function NotificationBell({ userId, surface, adminMode = false }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pushState, setPushState] = useState<"idle" | "enabling" | "enabled">("idle");
  const nativePush = !adminMode && isMobileUpdatePushAvailable();
  const mobileUpdateEnabled = nativePush && isMobileUpdatePushEnabled(userId);
  const officialPushOrigin = !adminMode && isOfficialPushOrigin();

  useEffect(() => {
    if (adminMode) return undefined;
    const active = nativePush && isMobileUpdatePushEnabled(userId);
    if (active) void refreshMobileUpdatePushSubscription(userId).catch((cause) => {
      setError(cause instanceof Error ? cause.message : "Impossible d’actualiser les notifications de cet appareil.");
    });
  }, [adminMode, nativePush, userId]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await listNotifications(userId, surface));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Les notifications sont indisponibles.");
    } finally {
      setLoading(false);
    }
  }, [surface, userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    const channel = supabase
      .channel(`notifications-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` }, (payload) => {
        const notification = payload.new as AppNotification;
        if (notification.target_surface !== surface) return;
        if (notification.type === "delivery" && typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
          new Notification(notification.title, { body: notification.message, icon: "/icon-192.png", tag: `alliance-colis-${notification.reference_id ?? notification.id}` });
        }
        void load();
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [load, surface, userId]);

  useEffect(() => {
    const refreshFromNativePush = () => { void load(); };
    window.addEventListener(NATIVE_NOTIFICATION_REFRESH_EVENT, refreshFromNativePush);
    return () => window.removeEventListener(NATIVE_NOTIFICATION_REFRESH_EVENT, refreshFromNativePush);
  }, [load]);

  async function handleEnablePush() {
    setPushState("enabling");
    setError(null);
    try {
      await enableWebPush(userId, surface);
      setPushState("enabled");
    } catch (cause) {
      setPushState("idle");
      setError(cause instanceof Error ? cause.message : "Impossible d'activer les notifications natives.");
    }
  }

  async function handleMobileUpdatePush() {
    setPushState("enabling");
    setError(null);
    try {
      if (mobileUpdateEnabled) {
        await disableMobileUpdatePush(userId);
      } else {
        await enableMobileUpdatePush(userId);
      }
      setPushState("idle");
    } catch (cause) {
      setPushState("idle");
      setError(cause instanceof Error ? cause.message : "Impossible de modifier les alertes de mise à jour.");
    }
  }

  async function handleRead(notificationId: string) {
    try {
      await markNotificationRead(notificationId, userId, surface);
      setItems((current) => current.map((item) => item.id === notificationId ? { ...item, is_read: true, read_at: new Date().toISOString() } : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de marquer la notification.");
    }
  }

  async function handleReadAll() {
    try {
      await markAllNotificationsRead(userId, surface);
      setItems((current) => current.map((item) => ({ ...item, is_read: true, read_at: new Date().toISOString() })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de marquer les notifications.");
    }
  }

  const unreadCount = items.filter((item) => !item.is_read).length;

  return (
    <div className="ac-notification">
      <button className="ac-notification__button" onClick={() => setOpen((value) => !value)} aria-label={`Notifications${unreadCount ? `, ${unreadCount} non lue${unreadCount > 1 ? "s" : ""}` : ""}`} aria-expanded={open}>
        <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
        {unreadCount > 0 && <b>{unreadCount > 9 ? "9+" : unreadCount}</b>}
      </button>
      {open && <>
        <button className="ac-notification__backdrop" aria-label="Fermer les notifications" onClick={() => setOpen(false)} />
        <section className="ac-notification__panel" aria-label="Notifications">
          <header><div><span className="ac-home__eyebrow">Alliance Colis</span><h2>Notifications</h2></div><button onClick={() => setOpen(false)} aria-label="Fermer">×</button></header>
          {error && <p className="ac-notification__error">{error}</p>}
          {!adminMode && nativePush && (
            <>
              <button className="ac-notification__read-all" disabled={pushState === "enabling"} onClick={() => void handleMobileUpdatePush()}>
                {pushState === "enabling" ? "Activation…" : mobileUpdateEnabled ? "Désactiver les notifications natives" : "Activer les notifications natives"}
              </button>
              <p className="ac-notification__empty">{mobileUpdateEnabled ? "Paiements, courses, portefeuille et mises à jour seront signalés sur cet appareil." : "Recevez les notifications de paiement, de course et de portefeuille de votre espace, ainsi que les mises à jour."}</p>
            </>
          )}
          {!adminMode && !nativePush && isWebPushSupported() && pushState !== "enabled" && (
            officialPushOrigin ? (
              <>
                <button className="ac-notification__read-all" disabled={pushState === "enabling"} onClick={() => void handleEnablePush()}>
                  {pushState === "enabling" ? "Réactivation…" : "Réactiver les notifications sur ce téléphone"}
                </button>
                <p className="ac-notification__empty">Votre ancien abonnement est conservé jusqu’à la confirmation du nouveau.</p>
              </>
            ) : (
              <a className="ac-notification__read-all" href={`${CANONICAL_APP_ORIGIN}/?notifications=1`}>
                Ouvrir le domaine officiel Alliance Colis
              </a>
            )
          )}
          {adminMode && <p className="ac-notification__empty">Les notifications administratives sont surveillées automatiquement depuis la base réelle. Aucune activation manuelle n’est requise.</p>}
          {!adminMode && !nativePush && pushState === "enabled" && <p className="ac-notification__empty">Notifications activées sur ce téléphone.</p>}
          {loading && <p className="ac-notification__empty">Chargement…</p>}
          {!loading && !error && items.length === 0 && <p className="ac-notification__empty">Aucune notification pour le moment.</p>}
          {!loading && items.length > 0 && <>
            {unreadCount > 0 && <button className="ac-notification__read-all" onClick={() => void handleReadAll()}>Tout marquer comme lu</button>}
            <div className="ac-notification__list">{items.map((item) => <button key={item.id} className={`ac-notification__item ${item.is_read ? "is-read" : ""}`} onClick={() => void handleRead(item.id)}><span className="ac-notification__dot" aria-hidden="true" /><span><strong>{item.title}</strong><small>{item.message}</small><time>{formatDate(item.created_at)}</time></span></button>)}</div>
          </>}
        </section>
      </>}
    </div>
  );
}
