import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { getDigitalDownloadUrl, listDigitalPurchaseHistory, type DigitalPurchaseHistoryItem } from "../../services/digitalProductService";

type Props = { userId: string };
type DownloadFile = { file_id: string; file_name: string; mime_type: string; size_bytes: number; signed_url: string; expires_in_seconds: number };

const statusLabels: Record<string, string> = {
  pending_payment: "Paiement à confirmer",
  payment_processing: "Confirmation en cours",
  paid: "Paiement confirmé",
  completed: "Disponible",
  delivered: "Disponible",
  payment_failed: "Paiement échoué",
  failed: "Paiement échoué",
  cancelled: "Paiement annulé",
  refunded: "Remboursé",
  active: "Achat actif",
};

function statusLabel(item: DigitalPurchaseHistoryItem) {
  if (item.purchase_status === "active" || item.order_status === "completed") return "Disponible";
  return statusLabels[item.payment_status ?? item.order_status] ?? "En traitement";
}

function isAvailable(item: DigitalPurchaseHistoryItem) {
  return item.purchase_status === "active" || item.order_status === "completed" || item.order_status === "paid";
}

export default function DigitalPurchaseHistory({ userId }: Props) {
  const [items, setItems] = useState<DigitalPurchaseHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filesByOrder, setFilesByOrder] = useState<Record<string, DownloadFile[]>>({});
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const history = await listDigitalPurchaseHistory(userId);
    setItems(history);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    let active = true;
    const initialLoad = window.setTimeout(() => {
      void refresh().catch(() => { if (active) { setError("L’historique Digital est momentanément indisponible."); setLoading(false); } });
    }, 0);
    const channel = supabase
      .channel(`digital-history-${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "digital_orders" }, () => { void refresh(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "digital_purchases" }, () => { void refresh(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "payments" }, () => { void refresh(); })
      .subscribe();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(); }, 5000);
    return () => { active = false; window.clearTimeout(initialLoad); window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [refresh, userId]);

  async function download(item: DigitalPurchaseHistoryItem) {
    if (busyOrder || !isAvailable(item)) return;
    setBusyOrder(item.order_id);
    setDownloadErrors((current) => ({ ...current, [item.order_id]: "" }));
    const result = await getDigitalDownloadUrl(item.product_id, item.purchase_id);
    setBusyOrder(null);
    if (!result.files?.length) {
      setDownloadErrors((current) => ({ ...current, [item.order_id]: result.error ?? "Le téléchargement n’est pas disponible." }));
      return;
    }
    setFilesByOrder((current) => ({ ...current, [item.order_id]: result.files ?? [] }));
  }

  return (
    <section className="ac-card ac-card--pad ac-mb-8" aria-labelledby="digital-history-title">
      <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12 }}>
        <div><span className="ac-eyebrow">Contenus numériques</span><h2 id="digital-history-title" className="ac-section-title">Mes achats Digital</h2></div>
        <span className="ac-badge ac-badge--neutral">{items.length} achat{items.length > 1 ? "s" : ""}</span>
      </div>
      <p className="ac-text-sm">Vos achats et leurs confirmations restent disponibles ici après fermeture ou actualisation de la page.</p>
      {loading && <div className="ac-skeleton" style={{ height: 80 }} />}
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {!loading && !items.length && <p className="ac-text-sm">Aucun achat Digital pour le moment.</p>}
      <div className="ac-list">
        {items.map((item) => {
          const files = filesByOrder[item.order_id] ?? [];
          const available = isAvailable(item);
          return <article className="ac-row" key={item.order_id}>
            <div className="ac-row__main">
              <span className="ac-row__title">{item.product_name}</span>
              <span className="ac-row__meta">Achat #{item.order_id.slice(0, 8).toUpperCase()} · {formatDateShort(item.order_created_at)} · {formatFCFA(item.order_amount)}</span>
              <span className="ac-row__meta">Statut : {statusLabel(item)}{item.transaction_reference ? ` · Réf. ${item.transaction_reference.slice(0, 12)}…` : ""}</span>
              {item.payment_id && <span className="ac-row__meta">Identifiant paiement : {item.payment_id.slice(0, 8).toUpperCase()}</span>}
              {files.length > 0 && <div className="ac-list ac-mt-8">{files.map((file) => <a className="ac-btn ac-btn--outline ac-btn--block" key={file.file_id} href={file.signed_url} target="_blank" rel="noopener noreferrer" download>{file.file_name}</a>)}</div>}
              {downloadErrors[item.order_id] && <span className="ac-text-sm ac-text-danger" role="alert">{downloadErrors[item.order_id]}</span>}
            </div>
            <div className="ac-flex ac-items-center" style={{ gap: 8 }}>
              <span className={`ac-badge ${available ? "ac-badge--brand" : "ac-badge--neutral"}`}>{statusLabel(item)}</span>
              {available && files.length === 0 && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void download(item)} disabled={busyOrder !== null}>{busyOrder === item.order_id ? "Préparation…" : "Télécharger"}</button>}
            </div>
          </article>;
        })}
      </div>
    </section>
  );
}
