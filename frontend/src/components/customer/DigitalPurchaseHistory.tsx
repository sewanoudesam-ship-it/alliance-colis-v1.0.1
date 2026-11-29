import { useCallback, useEffect, useState } from "react";
import { supabase } from "../../lib/supabase";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { downloadDigitalPurchaseFile, listDigitalPurchaseFiles, listDigitalPurchaseHistory, type DigitalPurchaseFile, type DigitalPurchaseHistoryItem } from "../../services/digitalProductService";

type Props = { userId: string };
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
  const [filesByOrder, setFilesByOrder] = useState<Record<string, DigitalPurchaseFile[]>>({});
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    const history = await listDigitalPurchaseHistory();
    setItems(history);
    setLoading(false);
  }, []);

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

  async function listFiles(item: DigitalPurchaseHistoryItem) {
    if (busyOrder || !isAvailable(item)) return;
    setBusyOrder(item.order_id);
    setDownloadErrors((current) => ({ ...current, [item.order_id]: "" }));
    const result = await listDigitalPurchaseFiles(item.product_id, item.purchase_id);
    setBusyOrder(null);
    if ("error" in result) {
      setDownloadErrors((current) => ({ ...current, [item.order_id]: result.error }));
      return;
    }
    if (!result.files.length) {
      setDownloadErrors((current) => ({ ...current, [item.order_id]: "Aucun fichier livrable n’est disponible." }));
      return;
    }
    setItems((current) => current.map((entry) => entry.order_id === item.order_id ? { ...entry, downloads_used: result.downloads_used, download_limit: result.download_limit } : entry));
    setFilesByOrder((current) => ({ ...current, [item.order_id]: result.files }));
  }

  async function download(item: DigitalPurchaseHistoryItem, file: DigitalPurchaseFile) {
    if (busyFile || !isAvailable(item)) return;
    setBusyFile(file.file_id);
    setDownloadErrors((current) => ({ ...current, [item.order_id]: "" }));
    const result = await downloadDigitalPurchaseFile(item.product_id, file.file_id, item.purchase_id);
    setBusyFile(null);
    if (!result.success) {
      if (typeof result.downloads_used === "number" && typeof result.download_limit === "number") {
        setItems((current) => current.map((entry) => entry.order_id === item.order_id ? { ...entry, downloads_used: result.downloads_used, download_limit: result.download_limit } : entry));
      }
      setDownloadErrors((current) => ({ ...current, [item.order_id]: result.error }));
      return;
    }
    setItems((current) => current.map((entry) => entry.order_id === item.order_id ? { ...entry, downloads_used: result.downloads_used, download_limit: result.download_limit } : entry));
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
              {available && item.download_limit != null && <span className="ac-row__meta">Téléchargements : {item.downloads_used ?? 0} / {item.download_limit} · restant : {Math.max(item.download_limit - (item.downloads_used ?? 0), 0)}</span>}
              {files.length > 0 && <div className="ac-list ac-mt-8">{files.map((file) => { const exhausted = item.download_limit != null && (item.downloads_used ?? 0) >= item.download_limit; return <button className="ac-btn ac-btn--outline ac-btn--block" type="button" key={file.file_id} onClick={() => void download(item, file)} disabled={busyFile !== null || exhausted}>{busyFile === file.file_id ? "Téléchargement…" : file.file_name}</button>; })}</div>}
              {downloadErrors[item.order_id] && <span className="ac-text-sm ac-text-danger" role="alert">{downloadErrors[item.order_id]}</span>}
            </div>
            <div className="ac-flex ac-items-center" style={{ gap: 8 }}>
              <span className={`ac-badge ${available ? "ac-badge--brand" : "ac-badge--neutral"}`}>{statusLabel(item)}</span>
              {available && files.length === 0 && <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => void listFiles(item)} disabled={busyOrder !== null}>{busyOrder === item.order_id ? "Préparation…" : "Afficher les fichiers"}</button>}
            </div>
          </article>;
        })}
      </div>
    </section>
  );
}
