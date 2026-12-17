import { useEffect, useRef, useState } from "react";
import { openPaymentCheckout, type FeexPayNetwork } from "../../services/paymentService";
import { createDigitalOrder, createFeexPayDigitalPayment, downloadDigitalPurchaseFile, getDigitalOrderStatus, getDigitalPreviewUrl, listDigitalPurchaseFiles, type DigitalDownloadListing, type DigitalOrder, type DigitalPurchaseFile, type PublishedDigitalProduct } from "../../services/digitalProductService";
import { formatFCFA } from "../../utils/format";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";
import PaymentMethodPicker from "../shared/PaymentMethodPicker";

type Props = { product: PublishedDigitalProduct; onClose: () => void };

type Step = "details" | "payment" | "result";

export default function DigitalPurchaseFlow({ product, onClose }: Props) {
  const [step, setStep] = useState<Step>("details");
  const [phone, setPhone] = useState("");
  const [network, setNetwork] = useState<FeexPayNetwork>("wave_ci");
  const [order, setOrder] = useState<DigitalOrder | null>(null);
  const [paymentId, setPaymentId] = useState<string>();
  const [reference, setReference] = useState<string>();
  const [paymentUrl, setPaymentUrl] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadFiles, setDownloadFiles] = useState<DigitalPurchaseFile[]>([]);
  const [downloadQuota, setDownloadQuota] = useState<Pick<DigitalDownloadListing, "downloads_used" | "download_limit" | "remaining_downloads"> | null>(null);
  const [downloadBusyFile, setDownloadBusyFile] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const pollCount = useRef(0);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      if (!active) return;
      setPreviewUrl(null);
      setPreviewLoading(true);
      void getDigitalPreviewUrl(product.id).then((url) => {
        if (active) setPreviewUrl(url);
      }).finally(() => {
        if (active) setPreviewLoading(false);
      });
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [product.id]);

  useEffect(() => {
    if (!order || !status || ["paid", "failed", "cancelled", "refunded"].includes(status) || pollCount.current >= 10) return;
    if (!["pending", "processing", "reconciliation_pending"].includes(status)) return;
    const timer = window.setTimeout(async () => {
      const current = await getDigitalOrderStatus(order.id);
      pollCount.current += 1;
      if (current.order) setOrder(current.order);
      if (current.payment?.status) setStatus(current.payment.status);
      if (current.payment?.transaction_reference) setReference(current.payment.transaction_reference);
      if (current.order?.status === "completed") setStatus("paid");
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [order, status]);

  async function startPayment() {
    if (busy) return;
    const digits = phone.replace(/\D/g, "");
    if (![9, 10, 13].includes(digits.length)) {
      setError("Saisissez un numéro Mobile Money ivoirien valide avant de continuer.");
      phoneInputRef.current?.focus();
      return;
    }
    setBusy(true); setError(null); setNotice(null); setStep("payment");
    try {
      let currentOrder = order;
      if (!currentOrder) {
        const created = await createDigitalOrder(product.id, phone);
        if (!created.success) { setError(created.error); setStep("details"); return; }
        currentOrder = created.order;
        setOrder(currentOrder);
      }
      if (currentOrder.status === "completed") {
        setStatus("paid");
        setNotice("Produit gratuit activé. Vos fichiers sont disponibles immédiatement.");
        setStep("result");
        return;
      }
      const payment = await createFeexPayDigitalPayment(currentOrder.id, network);
      setPaymentId(payment.paymentId);
      setReference(payment.reference);
      setPaymentUrl(payment.paymentUrl);
      setStatus(payment.status ?? "reconciliation_pending");
      if (!payment.success && ["failed", "cancelled"].includes(payment.status ?? "")) setError(payment.error ?? "Le paiement n’a pas abouti.");
      else if (payment.status === "paid") setNotice("Paiement confirmé. Votre fichier est maintenant disponible.");
      else setNotice(payment.status === "reconciliation_pending"
        ? "Votre demande de paiement est enregistrée. Retrouvez son statut et vos fichiers dans Suivi."
        : payment.status === "pending" || payment.status === "processing"
          ? "Validez la demande Mobile Money sur votre téléphone. Alliance Colis mettra automatiquement à jour votre achat dans Suivi."
          : payment.error ?? "La demande de paiement est en cours de vérification. Consultez Suivi pour connaître son statut.");
      setStep("result");
      if (payment.paymentUrl) {
        const opened = await openPaymentCheckout(payment.paymentUrl);
        if (!opened) setNotice("La page de paiement n’a pas pu être ouverte automatiquement. Utilisez le bouton de reprise affiché dans le suivi.");
      }
    } catch (cause) {
      console.error("Digital payment flow:", cause);
      setError("Le paiement n’a pas pu être préparé. Vérifiez votre connexion puis réessayez depuis cet achat.");
      setStep("details");
    } finally {
      setBusy(false);
    }
  }

  async function download() {
    if (downloadBusy) return;
    setDownloadBusy(true); setDownloadError(null);
    const result = await listDigitalPurchaseFiles(product.id);
    setDownloadBusy(false);
    if ("error" in result) { setDownloadError(result.error); return; }
    if (!result.files.length) { setDownloadError("Aucun fichier livrable n’est disponible."); return; }
    setDownloadFiles(result.files);
    setDownloadQuota({ downloads_used: result.downloads_used, download_limit: result.download_limit, remaining_downloads: result.remaining_downloads });
  }

  async function downloadFile(file: DigitalPurchaseFile) {
    if (downloadBusyFile) return;
    setDownloadBusyFile(file.file_id);
    setDownloadError(null);
    const result = await downloadDigitalPurchaseFile(product.id, file.file_id);
    setDownloadBusyFile(null);
    if (!result.success) { setDownloadError(result.error); return; }
    setDownloadQuota({ downloads_used: result.downloads_used, download_limit: result.download_limit, remaining_downloads: result.remaining_downloads });
  }

  const paid = status === "paid" || order?.status === "completed";
  return (
    <div className="ac-card ac-card--pad ac-digital-purchase" role="dialog" aria-modal="true" aria-labelledby="digital-purchase-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-16" style={{ gap: 12 }}>
        <div><span className="ac-eyebrow">Achat direct · fichier numérique</span><h2 id="digital-purchase-title" className="ac-section-title">{product.name}</h2></div>
        <button type="button" className="ac-btn ac-btn--ghost ac-btn--sm" onClick={onClose} disabled={busy}>Fermer</button>
      </div>
      {error && <div className="ac-alert ac-alert--danger" role="alert">{error}</div>}
      {notice && <div className="ac-alert ac-alert--info" role="status">{notice}</div>}
      {step === "details" && <>
        {product.cover_image_url && <img className="ac-digital-purchase__cover" src={product.cover_image_url} alt="" />}
        <div className="ac-card ac-card--soft ac-mb-8"><strong>Prévisualisation</strong>{previewLoading && <p className="ac-text-sm">Chargement de l’aperçu sécurisé…</p>}{!previewLoading && previewUrl && product.file_kind === "pdf" && <iframe title={`Aperçu de ${product.name}`} src={previewUrl} style={{ width: "100%", minHeight: 360, border: 0 }} />}{!previewLoading && previewUrl && product.file_kind === "image" && <img src={previewUrl} alt={`Aperçu de ${product.name}`} style={{ maxWidth: "100%", maxHeight: 360, objectFit: "contain" }} />}{!previewLoading && previewUrl && !["pdf", "image"].includes(product.file_kind) && <a className="ac-btn ac-btn--outline ac-btn--block" href={previewUrl} target="_blank" rel="noreferrer">Ouvrir l’aperçu</a>}{!previewLoading && !previewUrl && <p className="ac-text-sm">Aucun aperçu n’est disponible pour ce produit. Le fichier original reste protégé jusqu’à la confirmation du paiement.</p>}<p className="ac-text-xs">Aperçu temporaire. Le fichier original n’est jamais exposé avant confirmation.</p></div>
        <p className="ac-text-sm">Vous achetez ce contenu à l’unité. Aucun panier n’est utilisé. Après confirmation du paiement, vous aurez droit à {product.download_limit} téléchargement{product.download_limit === 1 ? "" : "s"} pour ce fichier.</p>
        {product.file_kind === "pdf" && <div className="ac-alert ac-alert--info">Pour protéger le contenu, le PDF téléchargé portera sur chaque page un filigrane avec l’adresse e-mail associée à votre compte. Si aucun e-mail n’est associé, votre numéro de téléphone sera utilisé.</div>}
        <div className="ac-digital-purchase__price">{product.is_free ? "Gratuit" : formatFCFA(product.promotional_price ?? product.price)} {product.promotional_price != null && <del className="ac-text-xs">{formatFCFA(product.price)}</del>}</div>
        <div className="ac-field"><label className="ac-label" htmlFor="digital-phone">Numéro Mobile Money à débiter</label><input ref={phoneInputRef} id="digital-phone" className="ac-input" type="tel" inputMode="tel" autoComplete="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Ex : 07 00 00 00 00" required /><span className="ac-help-text">Saisissez le numéro ivoirien correspondant à l’opérateur choisi avant de payer.</span></div>
        <div className="ac-field"><PaymentMethodPicker id="digital-network" value={network} onChange={setNetwork} /></div>
        <div className="ac-digital-purchase__actions">
          <PaymentProtectionNotice />
          <button type="button" className="ac-btn ac-btn--primary ac-btn--block" disabled={busy || ![9, 10, 13].includes(phone.replace(/\D/g, "").length)} onClick={() => void startPayment()}>{busy ? "Préparation sécurisée…" : product.is_free ? "Obtenir gratuitement" : `Acheter maintenant — ${formatFCFA(product.promotional_price ?? product.price)}`}</button>
        </div>
      </>}
      {step === "payment" && <div className="ac-text-center"><div className="ac-skeleton" style={{ height: 100 }} /><p className="ac-text-sm">Préparation du paiement en cours…</p></div>}
      {step === "result" && <>
        <PaymentStatusAnimation digitalOrderId={order?.id} paymentId={paymentId} paymentUrl={paymentUrl} amount={order?.total_amount ?? (product.is_free ? 0 : product.promotional_price ?? product.price)} initialStatus={status} initialReference={reference} onContinue={onClose} onRetry={() => { setStep("details"); setStatus(undefined); setPaymentId(undefined); setPaymentUrl(undefined); setReference(undefined); setError(null); setDownloadFiles([]); }} continueLabel="Fermer" />
        {paid && <div className="ac-card ac-card--soft ac-mt-16"><strong>Vos fichiers sont prêts.</strong><p className="ac-text-sm">Chaque téléchargement est servi par Alliance Colis et décompté de votre quota. Limite de cet achat : {downloadQuota?.download_limit ?? product.download_limit} · restant : {downloadQuota?.remaining_downloads ?? product.download_limit}.</p>{downloadFiles.length === 0 ? <button type="button" className="ac-btn ac-btn--primary ac-btn--block" onClick={() => void download()} disabled={downloadBusy}>{downloadBusy ? "Préparation…" : "Afficher mes fichiers"}</button> : <div className="ac-list">{downloadFiles.map((file) => <button className="ac-btn ac-btn--outline ac-btn--block" type="button" key={file.file_id} onClick={() => void downloadFile(file)} disabled={downloadBusyFile !== null || (downloadQuota?.remaining_downloads ?? 0) <= 0}>{downloadBusyFile === file.file_id ? "Téléchargement…" : file.file_name}</button>)}</div>}{downloadQuota?.remaining_downloads === 0 && <p className="ac-text-sm" role="status">La limite de téléchargements de cet achat est atteinte.</p>}{downloadError && <p className="ac-text-sm ac-text-danger" role="alert">{downloadError}</p>}</div>}
        {!paid && status && !["failed", "cancelled"].includes(status) && <p className="ac-text-sm ac-text-center">Le statut est vérifié automatiquement. Ne relancez pas un second paiement.</p>}
      </>}
    </div>
  );
}
