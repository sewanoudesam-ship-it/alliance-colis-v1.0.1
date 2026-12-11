import { useCallback, useEffect, useState } from "react";
import { formatDateShort, formatFCFA } from "../../utils/format";
import { getDigitalPreviewUrl } from "../../services/digitalProductService";
import { listAdminDigitalProducts, restoreAdminDigitalProduct, transitionAdminDigitalProduct, type AdminDigitalProduct } from "../../services/adminDigitalService";
import Toast from "../shared/Toast";

const STATUS_LABELS: Record<AdminDigitalProduct["status"], string> = { draft: "Brouillon", pending_review: "À valider", published: "Publié", hidden: "Masqué", rejected: "Refusé", suspended: "Suspendu", archived: "Archivé" };
const STATUS_BADGES: Record<AdminDigitalProduct["status"], string> = { draft: "ac-badge--neutral", pending_review: "ac-badge--warning", published: "ac-badge--success", hidden: "ac-badge--warning", rejected: "ac-badge--danger", suspended: "ac-badge--danger", archived: "ac-badge--neutral" };
function fileSize(bytes: number) { return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`; }
function availableActions(status: AdminDigitalProduct["status"]) {
  if (status === "pending_review") return ["published", "rejected"] as const;
  if (status === "published") return ["suspended", "archived"] as const;
  if (status === "suspended") return ["published", "archived"] as const;
  if (status === "draft" || status === "rejected") return ["archived"] as const;
  if (status === "archived") return ["restore"] as const;
  return [] as const;
}

export default function AdminDigitalProducts() {
  const [products, setProducts] = useState<AdminDigitalProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [toast, setToast] = useState<{ type: "success" | "danger"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try { setProducts(await listAdminDigitalProducts()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible de charger la file Digital."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { const timer = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(timer); }, [load]);

  async function openPreview(product: AdminDigitalProduct) {
    setPreviewLoadingId(product.id); setError(null);
    try {
      const url = await getDigitalPreviewUrl(product.id);
      if (!url) throw new Error("L’aperçu sécurisé n’est pas disponible pour ce produit.");
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Impossible d’ouvrir l’aperçu."); }
    finally { setPreviewLoadingId(null); }
  }

  async function decide(product: AdminDigitalProduct, nextStatus: "published" | "rejected" | "suspended" | "archived" | "restore") {
    const reason = reasons[product.id]?.trim() ?? "";
    if (reason.length < 5) { setError("Un motif d’au moins 5 caractères est obligatoire pour cette décision."); return; }
    setBusyId(product.id); setError(null);
    try {
      const result = nextStatus === "restore"
        ? await restoreAdminDigitalProduct({ product_id: product.id, reason })
        : await transitionAdminDigitalProduct({ product_id: product.id, next_status: nextStatus, reason });
      setToast({ type: "success", text: `Produit ${STATUS_LABELS[result.status].toLowerCase()}. Notification vendeur : ${result.notification === "sent" ? "envoyée" : "non confirmée"}.` });
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "La décision n’a pas pu être enregistrée."); }
    finally { setBusyId(null); }
  }

  return <section>
    <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ flexWrap: "wrap", gap: 12 }}><div><p className="ac-eyebrow">Validation · produits numériques</p><h2 className="ac-section-title">Modération Digital</h2><p className="ac-text-sm">Consultez le contenu, les visuels et les métadonnées avant chaque décision. Les motifs et décisions sont conservés dans l’historique serveur.</p></div><button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => void load()} disabled={loading}>↻ Actualiser</button></div>
    <Toast toast={toast} />
    {error && <div className="ac-alert ac-alert--danger ac-mb-8" role="alert">{error}</div>}
    {loading ? <div className="ac-skeleton" style={{ height: 220 }} /> : products.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucun produit numérique</div><div className="ac-empty__text">Les nouveaux brouillons et produits soumis apparaîtront ici.</div></div> : <div className="ac-list">{products.map((product) => {
      const file = product.digital_product_files?.find((item) => item.is_current);
      const preview = product.digital_previews?.find((item) => item.is_current);
      const actions = availableActions(product.status);
      return <article className="ac-card ac-card--pad" key={product.id}>
        <div className="ac-flex ac-justify-between" style={{ gap: 16, flexWrap: "wrap" }}><div><h3 className="ac-section-title">{product.name}</h3><p className="ac-text-sm">#{product.id.slice(0, 8).toUpperCase()} · vendeur {product.owner_id.slice(0, 8)} · {formatDateShort(product.created_at)} · {formatFCFA(product.price)}</p><div className="ac-flex ac-gap-8 ac-mt-8"><span className={`ac-badge ${STATUS_BADGES[product.status]}`}>{STATUS_LABELS[product.status]}</span><span className="ac-badge ac-badge--neutral">{file ? `${file.original_file_name} · ${fileSize(file.file_size_bytes)}` : "Fichier absent"}</span>{preview && <span className="ac-badge ac-badge--brand">Aperçu {preview.page_count} pages</span>}</div></div><div className="ac-flex ac-gap-8 ac-items-center"><button className="ac-btn ac-btn--primary ac-btn--sm" type="button" onClick={() => void openPreview(product)} disabled={!preview || previewLoadingId === product.id}>{previewLoadingId === product.id ? "Ouverture…" : "Voir l’aperçu"}</button><button className="ac-btn ac-btn--ghost ac-btn--sm" type="button" onClick={() => document.getElementById(`digital-details-${product.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" })}>Détails</button></div></div>
        <details id={`digital-details-${product.id}`} className="ac-mt-16"><summary className="ac-text-sm">Détails complets, visuels et fichier</summary><div className="ac-flex ac-gap-16 ac-mt-16" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
          {product.cover_image_url ? <img src={product.cover_image_url} alt={`Visuel de couverture : ${product.name}`} style={{ width: 180, height: 180, objectFit: "cover", borderRadius: 12, border: "1px solid var(--ac-border, #ddd)" }} /> : <div className="ac-empty" style={{ width: 180, minHeight: 180, display: "grid", placeItems: "center" }}><span className="ac-text-sm">Aucun visuel</span></div>}
          <div style={{ flex: "1 1 280px" }}><p className="ac-text-sm"><strong>Description</strong><br />{product.description?.trim() || "Aucune description fournie."}</p><p className="ac-text-sm"><strong>Type</strong> : {product.file_kind.toUpperCase()} · <strong>Catégorie</strong> : {product.category_id || "Non renseignée"}</p><p className="ac-text-sm"><strong>Fichier source</strong> : {file ? `${file.original_file_name} · ${file.mime_type} · ${fileSize(file.file_size_bytes)}` : "Absent"}<br />{file?.sha256 ? <><strong>Empreinte SHA-256</strong> : <code>{file.sha256}</code></> : "Empreinte non fournie"}</p><p className="ac-text-sm"><strong>Dernière mise à jour</strong> : {formatDateShort(product.updated_at)}</p></div>
        </div></details>
        {actions.length > 0 && <div className="ac-mt-16"><textarea className="ac-input" rows={2} placeholder={product.status === "archived" ? "Motif obligatoire pour restaurer le produit" : product.status === "pending_review" ? "Motif obligatoire en cas de refus" : "Motif obligatoire pour suspension ou archivage"} value={reasons[product.id] ?? ""} onChange={(event) => setReasons((current) => ({ ...current, [product.id]: event.target.value }))} /><div className="ac-flex ac-gap-8 ac-mt-8" style={{ flexWrap: "wrap" }}>{actions.map((action) => <button key={action} className={`ac-btn ${action === "published" || action === "restore" ? "ac-btn--primary" : action === "rejected" || action === "suspended" ? "ac-btn--danger" : "ac-btn--outline"}`} disabled={busyId === product.id} onClick={() => void decide(product, action)}>{action === "published" ? "Publier" : action === "rejected" ? "Refuser" : action === "suspended" ? "Suspendre" : action === "restore" ? "Restaurer pour revue" : "Archiver"}</button>)}</div></div>}
        <details id={`digital-audit-${product.id}`} className="ac-mt-16"><summary className="ac-text-sm">Historique des décisions ({product.audit.length})</summary>{product.audit.length === 0 ? <p className="ac-text-sm ac-mt-8">Aucune décision administrateur enregistrée.</p> : <div className="ac-list ac-mt-8">{product.audit.map((entry) => <div className="ac-row" key={entry.id}><div className="ac-row__main"><span className="ac-row__title">{STATUS_LABELS[entry.previous_status]} → {STATUS_LABELS[entry.new_status]}</span><span className="ac-row__meta">{formatDateShort(entry.created_at)} · admin {entry.actor_id.slice(0, 8)}{entry.reason ? ` · ${entry.reason}` : ""}</span></div></div>)}</div>}</details>
      </article>;
    })}</div>}
  </section>;
}
