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
  uploadDigitalFile,
  type DigitalFileKind,
  type DigitalProduct,
} from "../../services/digitalProductService";
import { formatFCFA, formatDateShort } from "../../utils/format";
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

function bytesLabel(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${Math.ceil(bytes / 1024)} KiB`;
}
function statusLabel(status: DigitalProduct["status"]) {
  return { draft: "Brouillon", pending_review: "En validation", published: "Publié", suspended: "Suspendu", archived: "Archivé" }[status];
}

export default function DigitalCatalog({ shopId, userId }: Props) {
  const [products, setProducts] = useState<DigitalProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [fileKind, setFileKind] = useState<DigitalFileKind>("pdf");
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedProduct = useMemo(() => products.find((product) => product.id === selectedId) ?? null, [products, selectedId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setProducts(await listDigitalProducts(shopId));
    setLoading(false);
  }, [shopId]);
  useEffect(() => { const timer = window.setTimeout(() => void refresh(), 0); return () => window.clearTimeout(timer); }, [refresh]);
  const previewAvailable = Boolean(selectedProduct?.digital_previews?.some((preview) => preview.is_current));
  useEffect(() => {
    let cancelled = false;
    if (!selectedProduct || !previewAvailable) {
      const timer = window.setTimeout(() => { if (!cancelled) setPreviewUrl(null); }, 0);
      return () => { cancelled = true; window.clearTimeout(timer); };
    }
    void getDigitalPreviewUrl(selectedProduct.id).then((url) => { if (!cancelled) setPreviewUrl(url); });
    return () => { cancelled = true; };
  }, [previewAvailable, selectedProduct]);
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
    setName(""); setDescription(""); setPrice("");
    setSelectedId(result.product.id);
    flash("success", "Brouillon numérique créé. Vous pouvez maintenant téléverser le fichier.");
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
  return (
    <section className="ac-seller-settings" aria-labelledby="digital-catalog-title">
      <Toast toast={toast} />
      <div className="ac-card ac-card--pad ac-seller-settings__intro">
        <div><p className="ac-eyebrow">Catalogue numérique · V1 sans streaming</p><h2 id="digital-catalog-title" className="ac-section-title">Vendez des fichiers téléchargeables</h2><p className="ac-text-sm">Les fichiers originaux restent privés. Les clients pourront les télécharger uniquement après un paiement confirmé dans une prochaine vague.</p></div>
        <span className="ac-badge ac-badge--brand">Upload sécurisé</span>
      </div>
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      <div className="ac-grid-2">
        <form className="ac-card ac-card--pad" onSubmit={(event) => void createDraft(event)}>
          <p className="ac-eyebrow">Nouveau contenu</p><h3 className="ac-section-title">Créer un brouillon</h3>
          <label className="ac-field"><span className="ac-label">Titre</span><input className="ac-input" value={name} onChange={(event) => setName(event.target.value)} required maxLength={180} placeholder="Guide, formation ou document" /></label>
          <label className="ac-field"><span className="ac-label">Description</span><textarea className="ac-input" rows={3} value={description} onChange={(event) => setDescription(event.target.value)} maxLength={4000} placeholder="Ce que l’acheteur recevra" /></label>
          <div className="ac-input-group ac-field"><label style={{ flex: 1 }}><span className="ac-label">Prix (FCFA)</span><input className="ac-input" type="number" min="1" step="1" value={price} onChange={(event) => setPrice(event.target.value)} required /></label><label style={{ flex: 1 }}><span className="ac-label">Format</span><select className="ac-select" value={fileKind} onChange={(event) => setFileKind(event.target.value as DigitalFileKind)}>{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label></div>
          <button className="ac-btn ac-btn--primary" disabled={creating}>{creating ? "Création…" : "Créer le brouillon"}</button>
        </form>
        <div className="ac-card ac-card--pad">
          <p className="ac-eyebrow">Fichier privé</p><h3 className="ac-section-title">Téléverser le contenu</h3>
          {!selectedProduct ? <p className="ac-text-sm">Sélectionnez un brouillon dans la liste pour téléverser son fichier.</p> : <><p className="ac-text-sm"><strong>{selectedProduct.name}</strong> · {KIND_LABELS[selectedProduct.file_kind]} · maximum {bytesLabel(DIGITAL_MAX_FILE_SIZE)}</p><input ref={fileInputRef} type="file" hidden accept={MIME_BY_KIND[selectedProduct.file_kind].join(",")} onChange={(event) => void onFileSelected(event)} /><button className="ac-btn ac-btn--outline" disabled={uploadingId === selectedProduct.id} onClick={() => fileInputRef.current?.click()}>{uploadingId === selectedProduct.id ? "Contrôle et génération…" : "Choisir le fichier"}</button><p className="ac-text-xs ac-mt-8">Le navigateur envoie le fichier via une URL temporaire. Le serveur vérifie ensuite la taille, le format et l’empreinte.</p>{previewUrl && <div className="ac-mt-16"><p className="ac-label">Aperçu sécurisé · pages 1–2</p><iframe title={`Aperçu de ${selectedProduct.name}`} src={previewUrl} style={{ width: "100%", minHeight: 330, border: "1px solid rgba(25,24,39,.12)", borderRadius: 12 }} /></div>}</>}
        </div>
      </div>
      <div className="ac-card ac-card--pad"><div className="ac-flex ac-justify-between ac-items-center" style={{ gap: 12 }}><div><p className="ac-eyebrow">Vos contenus</p><h3 className="ac-section-title">Catalogue Digital</h3></div><button className="ac-btn ac-btn--ghost" onClick={() => void refresh()} disabled={loading}>↻ Actualiser</button></div>
        {loading ? <div className="ac-skeleton" style={{ height: 120 }} /> : products.length === 0 ? <div className="ac-empty"><div className="ac-empty__title">Aucun contenu numérique</div><div className="ac-empty__text">Créez votre premier brouillon pour commencer.</div></div> : <div className="ac-list">{products.map((product) => { const file = product.digital_product_files?.find((item) => item.is_current); const preview = product.digital_previews?.find((item) => item.is_current); return <article className={`ac-row ${selectedId === product.id ? "is-selected" : ""}`} key={product.id}><div className="ac-row__main"><span className="ac-row__title">{product.name}</span><span className="ac-row__meta">{formatFCFA(product.price)} · {KIND_LABELS[product.file_kind]} · créé le {formatDateShort(product.created_at)}{file ? ` · ${bytesLabel(file.file_size_bytes)}` : " · fichier absent"}</span></div><div className="ac-flex ac-gap-8 ac-items-center"><span className={`ac-badge ${product.status === "published" ? "ac-badge--success" : "ac-badge--warning"}`}>{statusLabel(product.status)}</span>{preview && <span className="ac-badge ac-badge--brand">Aperçu 2 p.</span>}<button className="ac-btn ac-btn--outline ac-btn--sm" onClick={() => setSelectedId(product.id)}>{selectedId === product.id ? "Sélectionné" : "Gérer"}</button></div></article>; })}</div>}
      </div>
    </section>
  );
}
