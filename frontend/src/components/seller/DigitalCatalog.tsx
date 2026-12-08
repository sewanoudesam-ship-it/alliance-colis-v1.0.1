import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  DIGITAL_MAX_FILE_SIZE,
  createDigitalProduct,
  finalizeDigitalUpload,
  getDigitalPreviewUrl,
  listDigitalProducts,
  requestDigitalUpload,
  retireDigitalProductFile,
  sha256File,
  submitDigitalProductForReview,
  updateDigitalCover,
  updateDigitalDownloadLimit,
  uploadDigitalFile,
  type DigitalFileKind,
  type DigitalProduct,
} from "../../services/digitalProductService";
import { listActiveCategories } from "../../services/categoryService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import type { ProductCategory } from "../../types";
import FileUploader from "../shared/FileUploader";
import EditDigitalProduct from "./EditDigitalProduct";
import Toast from "../shared/Toast";

type Props = { shopId: string; userId: string };
type ToastState = { type: "success" | "danger"; text: string } | null;
const MIME_BY_KIND: Record<DigitalFileKind, string[]> = {
  pdf: ["application/pdf"],
  epub: ["application/epub+zip"],
  zip: ["application/zip"],
  document: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
  image: ["image/jpeg", "image/png", "image/webp"],
  audio: ["audio/mpeg", "audio/wav", "audio/x-wav"],
  video: ["video/mp4"],
  text: ["text/plain"],
  archive: ["application/zip"],
  other: [],
};
const ALL_DIGITAL_MIMES = Object.values(MIME_BY_KIND).flat();
const KIND_LABELS: Record<DigitalFileKind, string> = { pdf: "PDF", epub: "EPUB", zip: "ZIP", document: "Document", image: "Image", audio: "Audio", video: "Vidéo MP4", text: "Texte", archive: "Archive", other: "Autre" };
const STATUS_LABELS: Record<DigitalProduct["status"], string> = {
  draft: "Brouillon",
  pending_review: "En validation administrative",
  published: "Publié sur la marketplace",
  rejected: "À corriger",
  suspended: "Suspendu",
  archived: "Archivé",
  hidden: "Masqué",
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
  const [categories, setCategories] = useState<ProductCategory[]>([]);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editingProduct, setEditingProduct] = useState<string | null>(null);
  const [retiringFileId, setRetiringFileId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [downloadLimit, setDownloadLimit] = useState("");
  const [selectedDownloadLimit, setSelectedDownloadLimit] = useState("");
  const [savingDownloadLimit, setSavingDownloadLimit] = useState(false);
  const [promotionalPrice, setPromotionalPrice] = useState("");
  const [isFree, setIsFree] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [fileKind, setFileKind] = useState<DigitalFileKind>("pdf");
  const [categoryId, setCategoryId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedProduct = useMemo(() => products.find((product) => product.id === selectedId) ?? null, [products, selectedId]);
  const selectedFile = selectedProduct?.digital_product_files?.find((file) => file.is_current) ?? null;
  const selectedPreview = selectedProduct?.digital_previews?.find((preview) => preview.is_current) ?? null;
  const canEditSelected = selectedProduct !== null && ["draft", "rejected", "published", "hidden"].includes(selectedProduct.status);
  const canManageSelectedFiles = selectedProduct !== null && ["draft", "rejected"].includes(selectedProduct.status);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const nextProducts = await listDigitalProducts(shopId);
      setProducts(nextProducts);
      setCatalogError(null);
      setSelectedId((current) => current && nextProducts.some((product) => product.id === current) ? current : nextProducts[0]?.id ?? null);
    } catch {
      setCatalogError("Le catalogue numérique n’a pas pu être chargé. Vérifiez votre connexion puis actualisez.");
    } finally {
      setLoading(false);
    }
  }, [shopId]);

  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    return () => window.clearTimeout(timer);
  }, [refresh]);

  useEffect(() => {
    let cancelled = false;
    void listActiveCategories().then((items) => {
      if (!cancelled) setCategories(items);
    }).catch(() => {
      if (!cancelled) setCategoryError("Les catégories ne sont pas disponibles. Réessayez avant de créer le produit.");
    });
    return () => { cancelled = true; };
  }, []);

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
    const numericDownloadLimit = Number(downloadLimit);
    if (name.trim().length < 2) return setError("Le titre doit contenir au moins 2 caractères.");
    if (description.length > 4000 || instructions.length > 2000) return setError("La description ou les instructions dépassent la longueur autorisée.");
    if (!Number.isInteger(numericDownloadLimit) || numericDownloadLimit < 1 || numericDownloadLimit > 2_147_483_647) return setError("Saisissez le nombre entier positif de téléchargements autorisés par achat.");
    if (!isFree && (!Number.isSafeInteger(numericPrice) || numericPrice <= 0)) return setError("Saisissez un prix entier positif, ou activez Gratuit.");
    const numericPromo = promotionalPrice.trim() ? Number(promotionalPrice) : null;
    if (!isFree && numericPromo != null && (!Number.isSafeInteger(numericPromo) || numericPromo <= 0 || numericPromo > numericPrice)) return setError("Le prix promotionnel doit être un montant entier positif inférieur ou égal au prix normal.");
    if (categoryId && !categories.some((category) => category.id === categoryId)) return setError("La catégorie choisie n’est plus active. Sélectionnez une catégorie disponible ou retirez-la.");
    setCreating(true);
    const result = await createDigitalProduct({ shop_id: shopId, owner_id: userId, name: name.trim(), description: description.trim() || undefined, price: isFree ? 0 : numericPrice, download_limit: numericDownloadLimit, promotional_price: isFree ? null : numericPromo, is_free: isFree, post_purchase_instructions: instructions.trim() || undefined, file_kind: fileKind, category_id: categoryId || null });
    setCreating(false);
    if (result.error || !result.product) return setError(result.error ?? "Le brouillon n’a pas pu être créé.");
    setName(""); setDescription(""); setPrice(""); setDownloadLimit(""); setSelectedDownloadLimit(String(result.product.download_limit)); setPromotionalPrice(""); setInstructions(""); setIsFree(false); setCategoryId(""); setSelectedId(result.product.id); setShowCreateForm(false);
    flash("success", "Brouillon créé. Ajoutez sa couverture et son fichier, puis envoyez-le à validation.");
    await refresh();
  }

  async function onFileSelected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!files.length || !selectedProduct) return;
    if (!canManageSelectedFiles) return setError("Les fichiers se modifient uniquement sur un brouillon ou une fiche à corriger. Enregistrez d’abord les changements pour retirer un produit publié de la vente et le renvoyer en validation.");
    setError(null);
    const allowed = selectedProduct.file_kind === "other" ? ALL_DIGITAL_MIMES : MIME_BY_KIND[selectedProduct.file_kind];
    setUploadingId(selectedProduct.id);
    try {
      for (const file of files) {
        if (file.size <= 0 || file.size > DIGITAL_MAX_FILE_SIZE) throw new Error(`${file.name} dépasse la limite de ${bytesLabel(DIGITAL_MAX_FILE_SIZE)}.`);
        if (allowed.length > 0 && !allowed.includes(file.type)) throw new Error(`Type de fichier invalide pour ${file.name}.`);
        const init = await requestDigitalUpload({ product_id: selectedProduct.id, file_name: file.name, mime_type: file.type, file_size_bytes: file.size });
        if ("error" in init) throw new Error(init.error);
        const uploadError = await uploadDigitalFile(init.path, init.token, file);
        if (uploadError) throw new Error(uploadError);
        const finalize = await finalizeDigitalUpload({ product_id: selectedProduct.id, path: init.path, original_file_name: file.name, mime_type: file.type, declared_size_bytes: file.size, sha256: await sha256File(file) });
        if (finalize.error) throw new Error(finalize.error);
      }
      flash("success", `${files.length} fichier${files.length > 1 ? "s" : ""} reçu${files.length > 1 ? "s" : ""}. Aperçu PDF limité aux pages 1 à 5 maximum.`);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Un fichier n’a pas pu être finalisé.");
    } finally {
      setUploadingId(null);
    }
  }

  async function handleCoverUploaded(url: string) {
    if (!selectedProduct) return;
    const updateError = await updateDigitalCover(selectedProduct.id, url);
    if (updateError) throw new Error(`La couverture a été envoyée mais n’a pas pu être enregistrée : ${updateError}`);
    flash("success", "Couverture enregistrée dans la fiche boutique.");
    await refresh();
  }

  async function saveSelectedDownloadLimit() {
    if (!selectedProduct) return;
    const numericLimit = Number(selectedDownloadLimit);
    if (!Number.isInteger(numericLimit) || numericLimit < 1 || numericLimit > 2_147_483_647) return setError("Saisissez un nombre entier positif de téléchargements.");
    setSavingDownloadLimit(true);
    setError(null);
    const updateError = await updateDigitalDownloadLimit(selectedProduct.id, numericLimit);
    setSavingDownloadLimit(false);
    if (updateError) return setError(updateError);
    flash("success", "Limite de téléchargements enregistrée pour ce produit.");
    await refresh();
  }

  async function retireCurrentFile(fileId: string, fileName: string) {
    if (!selectedProduct || !canManageSelectedFiles || retiringFileId) return;
    const confirmed = window.confirm(`Retirer « ${fileName} » des nouveaux achats ? Les acheteurs existants garderont l’accès à leur copie déjà acquise.`);
    if (!confirmed) return;
    setRetiringFileId(fileId);
    setError(null);
    const result = await retireDigitalProductFile(selectedProduct.id, fileId);
    setRetiringFileId(null);
    if (result) return setError(result);
    flash("success", "Fichier retiré des nouveaux achats. Les achats antérieurs restent accessibles.");
    setPreviewUrl(null);
    await refresh();
  }

  async function handleSubmit(product: DigitalProduct) {
    setError(null);
    if (!Number.isInteger(product.download_limit) || product.download_limit < 1) return setError("Définissez une limite positive de téléchargements avant la validation.");
    if (!product.digital_product_files?.some((file) => file.is_current)) return setError("Ajoutez d’abord le fichier original avant de demander la validation.");
    setSubmittingId(product.id);
    const result = await submitDigitalProductForReview(product.id);
    setSubmittingId(null);
    if (!result.ok) return setError(result.error ?? "Le produit ne peut pas être soumis pour le moment.");
    flash("success", "Dossier envoyé aux administrateurs. La publication reste soumise à leur validation administrative.");
    await refresh();
  }

  return (
    <section className="ac-seller-settings ac-digital-catalog" aria-labelledby="digital-catalog-title">
      <Toast toast={toast} />
      <div className="ac-card ac-card--pad ac-seller-settings__intro">
        <div><p className="ac-eyebrow">Catalogue numérique · vitrine vendeur</p><h2 id="digital-catalog-title" className="ac-section-title">Présentez vos fichiers comme une vraie boutique</h2><p className="ac-text-sm">Créez une fiche claire, ajoutez une couverture et contrôlez l’aperçu avant de soumettre le contenu. Un administrateur valide ensuite la publication sur Alliance Colis. Les copies PDF livrées portent automatiquement l’e-mail de l’acheteur sur chaque page.</p></div>
        <div className="ac-flex ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
          <span className="ac-badge ac-badge--brand">Validation administrative</span>
          <button type="button" className="ac-btn ac-btn--primary ac-btn--sm" onClick={() => setShowCreateForm((current) => !current)} aria-expanded={showCreateForm} aria-controls="digital-create-product-form">
            {showCreateForm ? "Fermer" : "+ Ajouter un produit"}
          </button>
        </div>
      </div>
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {catalogError && <div className="ac-alert ac-alert--danger" role="alert">{catalogError}</div>}

      {(showCreateForm || selectedProduct) && <div className="ac-grid-2 ac-digital-workspace">
        {showCreateForm && <form id="digital-create-product-form" className="ac-card ac-card--pad ac-digital-form" onSubmit={(event) => void createDraft(event)}>
          <p className="ac-eyebrow">Nouveau contenu</p><h3 className="ac-section-title">Créer une fiche produit</h3>
          <label className="ac-field"><span className="ac-label">Titre</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={180} placeholder="Guide, formation ou document" /></label>
          <label className="ac-field"><span className="ac-label">Description commerciale</span><textarea className="ac-input" rows={4} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} placeholder="Expliquez clairement ce que l’acheteur recevra…" /></label>
          <label className="ac-field"><span className="ac-label">Catégorie</span><select className="ac-select" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} disabled={Boolean(categoryError)}><option value="">Sans catégorie</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.icon ?? "•"} {category.name}</option>)}</select>{categoryError && <span className="ac-help-text" role="alert">{categoryError}</span>}</label>
          <div className="ac-input-group ac-field"><label style={{ flex: 1 }}><span className="ac-label">Prix normal (FCFA)</span><input className="ac-input" type="number" min="0" step="1" value={price} onChange={(event) => setPrice(event.target.value)} required={!isFree} disabled={isFree} /></label><label style={{ flex: 1 }}><span className="ac-label">Prix promotionnel facultatif</span><input className="ac-input" type="number" min="0" step="1" value={promotionalPrice} onChange={(event) => setPromotionalPrice(event.target.value)} disabled={isFree} /></label></div>
          <label className="ac-field"><span className="ac-label">Nombre de téléchargements inclus par achat</span><input className="ac-input" type="number" min="1" max="2147483647" step="1" value={downloadLimit} onChange={(event) => setDownloadLimit(event.target.value)} required inputMode="numeric" placeholder="Ex. : 3" /><span className="ac-help-text">Ce quota sera fixé pour chaque achat et appliqué au serveur.</span></label>
          <div className="ac-input-group ac-field"><label style={{ flex: 1 }}><span className="ac-label">Format principal</span><select className="ac-select" value={fileKind} onChange={(event) => setFileKind(event.target.value as DigitalFileKind)}>{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className="ac-check" style={{ alignSelf: "end", flex: 1 }}><input type="checkbox" checked={isFree} onChange={(event) => setIsFree(event.target.checked)} /><span>Produit gratuit</span></label></div>
          <label className="ac-field"><span className="ac-label">Instructions après achat</span><textarea className="ac-input" rows={3} value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={2000} placeholder="Expliquez à l’acheteur comment utiliser ou ouvrir les fichiers…" /></label>
          <button className="ac-btn ac-btn--primary" disabled={creating}>{creating ? "Création…" : "Créer le brouillon"}</button>
        </form>}

        <div className="ac-card ac-card--pad ac-digital-assets">
          <p className="ac-eyebrow">Gestion du contenu</p><h3 className="ac-section-title">Fichier privé et couverture</h3>
          {!selectedProduct ? <p className="ac-text-sm">Créez ou sélectionnez un brouillon dans votre catalogue.</p> : <>
            <div className="ac-card" style={{ display: "flex", gap: 14, alignItems: "center", padding: 14, marginBottom: 16, background: "linear-gradient(135deg, rgba(255,243,232,.8), rgba(245,247,255,.9))" }}>
              <div style={{ width: 76, height: 92, borderRadius: 12, overflow: "hidden", background: "#eeeaf7", display: "grid", placeItems: "center", flex: "0 0 auto" }}>{selectedProduct.cover_image_url ? <img src={selectedProduct.cover_image_url} alt="Couverture du produit" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 28 }}>▧</span>}</div>
              <div><strong>{selectedProduct.name}</strong><p className="ac-text-xs" style={{ margin: "5px 0 0" }}>{KIND_LABELS[selectedProduct.file_kind]} · {formatFCFA(selectedProduct.price)} · {selectedProduct.download_limit} téléchargement{selectedProduct.download_limit === 1 ? "" : "s"} par achat</p><span className={`ac-badge ${statusClass(selectedProduct.status)}`} style={{ marginTop: 8 }}>{STATUS_LABELS[selectedProduct.status]}</span></div>
            </div>
            {selectedProduct.status === "pending_review" ? <div className="ac-alert ac-alert--info">La fiche est en cours de revue. Les métadonnées, la couverture et les fichiers sont verrouillés jusqu’à la décision administrative.</div> : <FileUploader bucket="products" userId={userId} label="Image de couverture · JPG, PNG ou WebP · 5 Mo maximum" accept="image/jpeg,image/png,image/webp" currentUrl={selectedProduct.cover_image_url ?? undefined} onUploaded={handleCoverUploaded} />}
            <div className="ac-input-group ac-field ac-mt-16"><label style={{ flex: 1 }}><span className="ac-label">Téléchargements inclus par achat</span><input className="ac-input" type="number" min="1" max="2147483647" step="1" value={selectedDownloadLimit || String(selectedProduct.download_limit)} onChange={(event) => setSelectedDownloadLimit(event.target.value)} disabled={savingDownloadLimit || !canEditSelected} /><span className="ac-help-text">Vous définissez ce quota avant publication. La nouvelle limite ne s’applique qu’aux prochains achats; ceux déjà effectués gardent leur quota. Modifier une fiche publiée la retire de la vente jusqu’à une nouvelle validation.</span></label><button type="button" className="ac-btn ac-btn--outline" disabled={!canEditSelected || savingDownloadLimit || Number(selectedDownloadLimit || selectedProduct.download_limit) === selectedProduct.download_limit} onClick={() => void saveSelectedDownloadLimit()}>{savingDownloadLimit ? "Enregistrement…" : "Enregistrer le quota"}</button></div>
            <div className="ac-mt-16"><p className="ac-label">Fichiers livrables · plusieurs fichiers · maximum {bytesLabel(DIGITAL_MAX_FILE_SIZE)}</p><input ref={fileInputRef} type="file" hidden multiple disabled={!canManageSelectedFiles} accept={(selectedProduct.file_kind === "other" ? ALL_DIGITAL_MIMES : MIME_BY_KIND[selectedProduct.file_kind]).join(",")} onChange={(event) => void onFileSelected(event)} /><button type="button" className="ac-btn ac-btn--outline" disabled={!canManageSelectedFiles || uploadingId === selectedProduct.id} onClick={() => fileInputRef.current?.click()}>{uploadingId === selectedProduct.id ? "Contrôle et génération…" : selectedFile ? "Ajouter / remplacer des fichiers" : "Choisir un ou plusieurs fichiers"}</button>{selectedProduct.digital_product_files?.filter((file) => file.is_current).map((file) => <div className="ac-flex ac-justify-between ac-items-center ac-mt-8" style={{ gap: 8, flexWrap: "wrap" }} key={file.id}><p className="ac-text-xs" style={{ margin: 0 }}>{file.original_file_name} · {bytesLabel(file.file_size_bytes)} · empreinte contrôlée</p><button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" disabled={!canManageSelectedFiles || retiringFileId === file.id} onClick={() => void retireCurrentFile(file.id, file.original_file_name)}>{retiringFileId === file.id ? "Retrait…" : "Retirer pour les nouveaux achats"}</button></div>)}{!canManageSelectedFiles && selectedProduct.status !== "pending_review" && <p className="ac-help-text">Enregistrez d’abord la fiche pour la passer en brouillon avant de remplacer ou retirer un fichier.</p>}</div>
          </>}
        </div>
      </div>}

      {selectedProduct && <div className="ac-card ac-card--pad ac-mt-16 ac-digital-preview">
        {editingProduct === selectedProduct.id && <EditDigitalProduct product={selectedProduct} onCancel={() => setEditingProduct(null)} onSaved={() => { setEditingProduct(null); flash("success", "Fiche enregistrée. Toute modification d’une fiche publiée exige une nouvelle validation."); void refresh(); }} />}
        <div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12, flexWrap: "wrap" }}><div><p className="ac-eyebrow">Aperçu avant publication</p><h3 className="ac-section-title">Voici comment la fiche sera présentée</h3></div><div className="ac-flex ac-gap-8 ac-items-center" style={{ flexWrap: "wrap" }}>{canEditSelected && <button type="button" className="ac-btn ac-btn--outline" disabled={editingProduct === selectedProduct.id} onClick={() => setEditingProduct(selectedProduct.id)}>Modifier la fiche</button>}{selectedProduct.status === "draft" || selectedProduct.status === "rejected" ? <button type="button" className="ac-btn ac-btn--primary" disabled={submittingId === selectedProduct.id || !selectedFile} onClick={() => void handleSubmit(selectedProduct)}>{submittingId === selectedProduct.id ? "Envoi aux administrateurs…" : "Soumettre à validation"}</button> : <span className={`ac-badge ${statusClass(selectedProduct.status)}`}>{STATUS_LABELS[selectedProduct.status]}</span>}</div></div>
        {selectedProduct.status === "pending_review" && <p className="ac-text-sm" role="status">La modification n’est pas disponible pendant l’examen. Attendez que l’administrateur valide ou renvoie la fiche à corriger.</p>}
        <div className="ac-digital-preview__grid">
          <div className="ac-card ac-digital-preview__product"><div className="ac-digital-preview__cover">{selectedProduct.cover_image_url ? <img src={selectedProduct.cover_image_url} alt="Aperçu de couverture" /> : <span aria-hidden="true">▧</span>}</div><div className="ac-digital-preview__product-body"><strong>{selectedProduct.name}</strong><p className="ac-text-sm">{selectedProduct.description || "Votre description apparaîtra ici."}</p><div className="ac-flex ac-justify-between ac-items-center"><span className="ac-product-card__price">{formatFCFA(selectedProduct.price)}</span><span className="ac-badge ac-badge--neutral">{KIND_LABELS[selectedProduct.file_kind]}</span></div><p className="ac-text-xs ac-mt-8">{selectedProduct.download_limit} téléchargement{selectedProduct.download_limit === 1 ? "" : "s"} inclus par achat</p></div></div>
          <div className="ac-digital-preview__document">{previewLoading && <div className="ac-skeleton" style={{ height: 260 }} />}{!previewLoading && previewUrl && <><p className="ac-label">Aperçu sécurisé · pages 1 à 5 maximum</p><iframe title={`Aperçu de ${selectedProduct.name}`} src={previewUrl} /></>}{!previewLoading && !previewUrl && <div className="ac-empty"><div className="ac-empty__title">Aperçu documentaire indisponible</div><div className="ac-empty__text">La fiche visuelle et la couverture sont prêtes. L’aperçu PDF contient les pages 1 à 5 maximum.</div></div>}</div>
        </div>
      </div>}

      <div className="ac-card ac-card--pad ac-mt-16"><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12 }}><div><p className="ac-eyebrow">Vos contenus</p><h3 className="ac-section-title">Catalogue Digital</h3></div><button className="ac-btn ac-btn--ghost" onClick={() => void refresh()} disabled={loading}>↻ Actualiser</button></div>
        {loading ? <div className="ac-skeleton" style={{ height: 120 }} /> : products.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucun contenu numérique</div><div className="ac-empty__text">Créez votre premier brouillon pour commencer.</div></div> : <div className="ac-list">{products.map((product) => { const file = product.digital_product_files?.find((item) => item.is_current); const preview = product.digital_previews?.find((item) => item.is_current); return <article className={`ac-row ${selectedId === product.id ? "is-selected" : ""}`} key={product.id}><div className="ac-row__main"><span className="ac-row__title">{product.name}</span><span className="ac-row__meta">{formatFCFA(product.price)} · {product.download_limit} téléchargement{product.download_limit === 1 ? "" : "s"}/achat · {KIND_LABELS[product.file_kind]} · créé le {formatDateShort(product.created_at)}{file ? ` · ${bytesLabel(file.file_size_bytes)}` : " · fichier absent"}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${statusClass(product.status)}`}>{STATUS_LABELS[product.status]}</span>{preview && <span className="ac-badge ac-badge--brand">Aperçu 5 p. max</span>}<button type="button" className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => { setSelectedId(product.id); setSelectedDownloadLimit(String(product.download_limit)); setEditingProduct(null); }}>{selectedId === product.id ? "Sélectionné" : "Gérer"}</button></div></article>; })}</div>}
      </div>
    </section>
  );
}
