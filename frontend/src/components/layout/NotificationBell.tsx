import { useCallback, useEffect, useState } from "react";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "../../services/notificationService";
import type { AppNotification } from "../../services/notificationService";

type Props = { userId: string };

function formatDate(value: string) {
  return new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export default function NotificationBell({ userId }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setItems(await listNotifications(userId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Les notifications sont indisponibles.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function handleRead(notificationId: string) {
    try {
      await markNotificationRead(notificationId, userId);
      setItems((current) => current.map((item) => item.id === notificationId ? { ...item, is_read: true, read_at: new Date().toISOString() } : item));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de marquer la notification.");
    }
  }

  async function handleReadAll() {
    try {
      await markAllNotificationsRead(userId);
      setItems((current) => current.map((item) => ({ ...item, is_read: true, read_at: new Date().toISOString() })));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Impossible de marquer les notifications.");
    }
  }

  const unreadCount = items.filter((item) => !item.is_read).length;

  return (
    <div className="ac-notification">
      <button className="ac-notification__button" onClick={() => setOpen((value) => !value)} aria-label={`Notifications${unreadCount ? `, ${unreadCount} non lue${unreadCount > 1 ? "s" : ""}` : ""}`} aria-expanded={open}>
        <span aria-hidden="true">🔔</span>
        {unreadCount > 0 && <b>{unreadCount > 9 ? "9+" : unreadCount}</b>}
      </button>
      {open && <>
        <button className="ac-notification__backdrop" aria-label="Fermer les notifications" onClick={() => setOpen(false)} />
        <section className="ac-notification__panel" aria-label="Notifications">
          <header><div><span className="ac-home__eyebrow">Alliance Colis</span><h2>Notifications</h2></div><button onClick={() => setOpen(false)} aria-label="Fermer">×</button></header>
          {error && <p className="ac-notification__error">{error}</p>}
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
