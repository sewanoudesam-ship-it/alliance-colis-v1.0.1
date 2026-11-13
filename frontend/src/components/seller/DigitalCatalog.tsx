import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  DIGITAL_MAX_FILE_SIZE,
  createDigitalProduct,
  finalizeDigitalUpload,
  getDigitalPreviewUrl,
  listDigitalProducts,
  requestDigitalUpload,
  sha256File,
  submitDigitalProductForReview,
  updateDigitalCover,
  uploadDigitalFile,
  type DigitalFileKind,
  type DigitalProduct,
} from "../../services/digitalProductService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import FileUploader from "../shared/FileUploader";
import Toast from "../shared/Toast";

type Props = { shopId: string; userId: string };
type ToastState = { type: "success" | "danger"; text: string } | null;
const MIME_BY_KIND: Record<DigitalFileKind, string[]> = {
  pdf: ["application/pdf"],
  epub: ["application/epub+zip"],
  zip: ["application/zip"],
  document: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  image: ["image/jpeg", "image/png", "image/webp"],
  archive: ["application/zip"],
  other: [],
};
const KIND_LABELS: Record<DigitalFileKind, string> = { pdf: "PDF", epub: "EPUB", zip: "ZIP", document: "Document", image: "Image", archive: "Archive", other: "Autre" };
const STATUS_LABELS: Record<DigitalProduct["status"], string> = {
  draft: "Brouillon",
  pending_review: "En validation humaine",
  published: "Publié sur la marketplace",
  rejected: "À corriger",
  suspended: "Suspendu",
  archived: "Archivé",
};

function bytesLabel(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`;
}
function statusClass(status: DigitalProduct["status"]) {
  if (status === "published") return "ac-badge--success";
  if (status === "rejected" || status === "suspended") return "ac-badge--danger";
  if (status === "pending_review") return "ac-badge--brand";
  return "ac-badge--warning";
}

export default function DigitalCatalog({ shopId, userId }: Props) {
  const [products, setProducts] = useState<DigitalProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [fileKind, setFileKind] = useState<DigitalFileKind>("pdf");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedProduct = useMemo(() => products.find((product) => product.id === selectedId) ?? null, [products, selectedId]);
  const selectedFile = selectedProduct?.digital_product_files?.find((file) => file.is_current) ?? null;
  const selectedPreview = selectedProduct?.digital_previews?.find((preview) => preview.is_current) ?? null;

  const refresh = useCallback(async () => {
    setLoading(true);
    const nextProducts = await listDigitalProducts(shopId);
    setProducts(nextProducts);
    setSelectedId((current) => current && nextProducts.some((product) => product.id === current) ? current : nextProducts[0]?.id ?? null);
    setLoading(false);
  }, [shopId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedProduct || !selectedPreview) {
      const timer = window.setTimeout(() => {
        if (!cancelled) {
          setPreviewUrl(null);
          setPreviewLoading(false);
        }
      }, 0);
      return () => { cancelled = true; window.clearTimeout(timer); };
    }
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setPreviewUrl(null);
      setPreviewLoading(true);
      void getDigitalPreviewUrl(selectedProduct.id).then((url) => {
        if (!cancelled) {
          setPreviewUrl(url);
          setPreviewLoading(false);
        }
      });
    }, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [selectedProduct, selectedPreview]);

  function flash(type: "success" | "danger", text: string) {
    setToast({ type, text });
    if (type === "success") window.setTimeout(() => setToast(null), 4500);
  }

  async function createDraft(event: FormEvent) {
    event.preventDefault();
    setError(null);
    const numericPrice = Number(price);
    if (name.trim().length < 2) return setError("Le titre doit contenir au moins 2 caractères.");
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) return setError("Saisissez un prix supérieur à zéro.");
    setCreating(true);
    const result = await createDigitalProduct({ shop_id: shopId, owner_id: userId, name: name.trim(), description: description.trim() || undefined, price: numericPrice, file_kind: fileKind });
    setCreating(false);
    if (result.error || !result.product) return setError(result.error ?? "Le brouillon n’a pas pu être créé.");
    setName(""); setDescription(""); setPrice(""); setSelectedId(result.product.id);
    flash("success", "Brouillon créé. Ajoutez sa couverture et son fichier, puis envoyez-le à validation.");
    await refresh();
  }

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !selectedProduct) return;
    setError(null);
    const allowed = MIME_BY_KIND[selectedProduct.file_kind];
    if (file.size <= 0 || file.size > DIGITAL_MAX_FILE_SIZE) return setError(`Le fichier doit peser au maximum ${bytesLabel(DIGITAL_MAX_FILE_SIZE)}.`);
    if (allowed.length > 0 && !allowed.includes(file.type)) return setError(`Type de fichier invalide pour ${KIND_LABELS[selectedProduct.file_kind]}.`);
    setUploadingId(selectedProduct.id);
    const init = await requestDigitalUpload({ product_id: selectedProduct.id, file_name: file.name, mime_type: file.type, file_size_bytes: file.size });
    if ("error" in init) { setUploadingId(null); return setError(init.error); }
    const uploadError = await uploadDigitalFile(init.path, init.token, file);
    if (uploadError) { setUploadingId(null); return setError(uploadError); }
    const finalize = await finalizeDigitalUpload({ product_id: selectedProduct.id, path: init.path, original_file_name: file.name, mime_type: file.type, declared_size_bytes: file.size, sha256: await sha256File(file) });
    setUploadingId(null);
    if (finalize.error) return setError(finalize.error);
    flash("success", finalize.preview_status === "generated" ? "Fichier reçu et aperçu des pages 1–2 généré." : "Fichier reçu et contrôlé.");
    await refresh();
  }

  async function handleCoverUploaded(url: string) {
    if (!selectedProduct) return;
    const updateError = await updateDigitalCover(selectedProduct.id, url);
    if (updateError) throw new Error(`La couverture a été envoyée mais n’a pas pu être enregistrée : ${updateError}`);
    flash("success", "Couverture enregistrée dans la fiche boutique.");
    await refresh();
  }

  async function handleSubmit(product: DigitalProduct) {
    setError(null);
    if (!product.digital_product_files?.some((file) => file.is_current)) return setError("Ajoutez d’abord le fichier original avant de demander la validation.");
    setSubmittingId(product.id);
    const result = await submitDigitalProductForReview(product.id);
    setSubmittingId(null);
    if (!result.ok) return setError(result.error ?? "Le produit ne peut pas être soumis pour le moment.");
    flash("success", "Dossier envoyé aux administrateurs. La publication reste soumise à leur validation humaine.");
    await refresh();
  }

  return (
    <section className="ac-seller-settings" aria-labelledby="digital-catalog-title">
      <Toast toast={toast} />
      <div className="ac-card ac-card--pad ac-seller-settings__intro">
        <div><p className="ac-eyebrow">Catalogue numérique · vitrine vendeur</p><h2 id="digital-catalog-title" className="ac-section-title">Présentez vos fichiers comme une vraie boutique</h2><p className="ac-text-sm">Créez une fiche claire, ajoutez une couverture et contrôlez l’aperçu avant de soumettre le contenu. Un administrateur valide ensuite la publication sur Alliance Colis.</p></div>
        <span className="ac-badge ac-badge--brand">Validation humaine</span>
      </div>
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}

      <div className="ac-grid-2">
        <form className="ac-card ac-card--pad" onSubmit={(event) => void createDraft(event)}>
          <p className="ac-eyebrow">Nouveau contenu</p><h3 className="ac-section-title">Créer une fiche produit</h3>
          <label className="ac-field"><span className="ac-label">Titre</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={180} placeholder="Guide, formation ou document" /></label>
          <label className="ac-field"><span className="ac-label">Description commerciale</span><textarea className="ac-input" rows={4} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} placeholder="Expliquez clairement ce que l’acheteur recevra…" /></label>
          <div className="ac-input-group ac-field"><label style={{ flex: 1 }}><span className="ac-label">Prix (FCFA)</span><input className="ac-input" type="number" min="1" step="1" value={price} onChange={(event) => setPrice(event.target.value)} required /></label><label style={{ flex: 1 }}><span className="ac-label">Format</span><select className="ac-select" value={fileKind} onChange={(event) => setFileKind(event.target.value as DigitalFileKind)}>{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
          <button className="ac-btn ac-btn--primary" disabled={creating}>{creating ? "Création…" : "Créer le brouillon"}</button>
        </form>

        <div className="ac-card ac-card--pad">
          <p className="ac-eyebrow">Gestion du contenu</p><h3 className="ac-section-title">Fichier privé et couverture</h3>
          {!selectedProduct ? <p className="ac-text-sm">Créez ou sélectionnez un brouillon dans votre catalogue.</p> : <>
            <div className="ac-card" style={{ display: "flex", gap: 14, alignItems: "center", padding: 14, marginBottom: 16, background: "linear-gradient(135deg, rgba(255,243,232,.8), rgba(245,247,255,.9))" }}>
              <div style={{ width: 76, height: 92, borderRadius: 12, overflow: "hidden", background: "#eeeaf7", display: "grid", placeItems: "center", flex: "0 0 auto" }}>{selectedProduct.cover_image_url ? <img src={selectedProduct.cover_image_url} alt="Couverture du produit" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 28 }}>▧</span>}</div>
              <div><strong>{selectedProduct.name}</strong><p className="ac-text-xs" style={{ margin: "5px 0 0" }}>{KIND_LABELS[selectedProduct.file_kind]} · {formatFCFA(selectedProduct.price)}</p><span className={`ac-badge ${statusClass(selectedProduct.status)}`} style={{ marginTop: 8 }}>{STATUS_LABELS[selectedProduct.status]}</span></div>
            </div>
            <FileUploader bucket="products" userId={userId} label="Image de couverture · JPG, PNG ou WebP · 5 Mo maximum" accept="image/jpeg,image/png,image/webp" currentUrl={selectedProduct.cover_image_url ?? undefined} onUploaded={handleCoverUploaded} />
            <div className="ac-mt-16"><p className="ac-label">Fichier original · maximum {bytesLabel(DIGITAL_MAX_FILE_SIZE)}</p><input ref={fileInputRef} type="file" hidden accept={MIME_BY_KIND[selectedProduct.file_kind].join(",")} onChange={(event) => void onFileSelected(event)} /><button className="ac-btn ac-btn--outline" disabled={uploadingId === selectedProduct.id} onClick={() => fileInputRef.current?.click()}>{uploadingId === selectedProduct.id ? "Contrôle et génération…" : selectedFile ? "Remplacer le fichier" : "Choisir le fichier"}</button>{selectedFile && <p className="ac-text-xs ac-mt-8">{selectedFile.original_file_name} · {bytesLabel(selectedFile.file_size_bytes)} · empreinte contrôlée</p>}</div>
          </>}
        </div>
      </div>

      {selectedProduct && <div className="ac-card ac-card--pad ac-mt-16">
        <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Aperçu avant publication</p><h3 className="ac-section-title">Voici comment la fiche sera présentée</h3></div>{selectedProduct.status === "draft" || selectedProduct.status === "rejected" ? <button className="ac-btn ac-btn--primary" disabled={submittingId === selectedProduct.id || !selectedFile} onClick={() => void handleSubmit(selectedProduct)}>{submittingId === selectedProduct.id ? "Envoi aux administrateurs…" : "Soumettre à validation"}</button> : <span className={`ac-badge ${statusClass(selectedProduct.status)}`}>{STATUS_LABELS[selectedProduct.status]}</span>}</div>
        <div style={{ display: "grid", gridTemplateColumns: "minmax(180px, 280px) 1fr", gap: 20, marginTop: 18, alignItems: "start" }}>
          <div className="ac-card" style={{ overflow: "hidden", padding: 0, boxShadow: "0 12px 30px rgba(28,25,52,.10)" }}><div style={{ height: 210, background: "#eeeaf7", display: "grid", placeItems: "center" }}>{selectedProduct.cover_image_url ? <img src={selectedProduct.cover_image_url} alt="Aperçu de couverture" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 52 }}>▧</span>}</div><div style={{ padding: 16 }}><strong>{selectedProduct.name}</strong><p className="ac-text-sm" style={{ margin: "8px 0" }}>{selectedProduct.description || "Votre description apparaîtra ici."}</p><div className="ac-flex ac-justify-between ac-items-center"><span className="ac-product-card__price">{formatFCFA(selectedProduct.price)}</span><span className="ac-badge ac-badge--neutral">{KIND_LABELS[selectedProduct.file_kind]}</span></div></div></div>
          <div>{previewLoading && <div className="ac-skeleton" style={{ height: 260 }} />}{!previewLoading && previewUrl && <><p className="ac-label">Aperçu sécurisé des pages 1–2</p><iframe title={`Aperçu de ${selectedProduct.name}`} src={previewUrl} style={{ width: "100%", minHeight: 360, border: "1px solid rgba(25,24,39,.12)", borderRadius: 12 }} /></>}{!previewLoading && !previewUrl && <div className="ac-empty" style={{ margin: 0 }}><div className="ac-empty__title">Aperçu documentaire indisponible</div><div className="ac-empty__text">La fiche visuelle et la couverture sont prêtes. L’aperçu des pages est généré automatiquement pour les PDF de deux pages ou plus.</div></div>}</div>
        </div>
      </div>}

      <div className="ac-card ac-card--pad ac-mt-16"><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12 }}><div><p className="ac-eyebrow">Vos contenus</p><h3 className="ac-section-title">Catalogue Digital</h3></div><button className="ac-btn ac-btn--ghost" onClick={() => void refresh()} disabled={loading}>↻ Actualiser</button></div>
        {loading ? <div className="ac-skeleton" style={{ height: 120 }} /> : products.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucun contenu numérique</div><div className="ac-empty__text">Créez votre premier brouillon pour commencer.</div></div> : <div className="ac-list">{products.map((product) => { const file = product.digital_product_files?.find((item) => item.is_current); const preview = product.digital_previews?.find((item) => item.is_current); return <article className={`ac-row ${selectedId === product.id ? "is-selected" : ""}`} key={product.id}><div className="ac-row__main"><span className="ac-row__title">{product.name}</span><span className="ac-row__meta">{formatFCFA(product.price)} · {KIND_LABELS[product.file_kind]} · créé le {formatDateShort(product.created_at)}{file ? ` · ${bytesLabel(file.file_size_bytes)}` : " · fichier absent"}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${statusClass(product.status)}`}>{STATUS_LABELS[product.status]}</span>{preview && <span className="ac-badge ac-badge--brand">Aperçu 2 p.</span>}<button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setSelectedId(product.id)}>{selectedId === product.id ? "Sélectionné" : "Gérer"}</button></div></article>; })}</div>}
      </div>
    </section>
  );
}
