import { useEffect, useRef, useState } from "react";
import { FEEXPAY_NETWORKS, type FeexPayNetwork } from "../../services/paymentService";
import { createDigitalOrder, createFeexPayDigitalPayment, downloadDigitalPurchaseFile, getDigitalOrderStatus, listDigitalPurchaseFiles, type DigitalDownloadListing, type DigitalOrder, type DigitalPurchaseFile, type PublishedDigitalProduct } from "../../services/digitalProductService";
import { formatFCFA } from "../../utils/format";
import PaymentProtectionNotice from "../shared/PaymentProtectionNotice";
import PaymentStatusAnimation from "../shared/PaymentStatusAnimation";

type Props = { product: PublishedDigitalProduct; onClose: () => void };

type Step = "details" | "payment" | "result";

export default function DigitalPurchaseFlow({ product, onClose }: Props) {
  const [step, setStep] = useState<Step>("details");
  const [phone, setPhone] = useState("");
  const [network, setNetwork] = useState<FeexPayNetwork>("wave_ci");
  const [order, setOrder] = useState<DigitalOrder | null>(null);
  const [paymentId, setPaymentId] = useState<string>();
  const [reference, setReference] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadFiles, setDownloadFiles] = useState<DigitalPurchaseFile[]>([]);
  const [downloadQuota, setDownloadQuota] = useState<Pick<DigitalDownloadListing, "downloads_used" | "download_limit" | "remaining_downloads"> | null>(null);
  const [downloadBusyFile, setDownloadBusyFile] = useState<string | null>(null);
  const pollCount = useRef(0);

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
    setBusy(true); setError(null); setNotice(null); setStep("payment");
    const created = await createDigitalOrder(product.id, phone);
    if (!created.success) { setError(created.error); setStep("details"); setBusy(false); return; }
    setOrder(created.order);
    if (created.order.status === "completed") {
      setStatus("paid");
      setNotice("Produit gratuit activé. Vos fichiers sont disponibles immédiatement.");
      setBusy(false);
      setStep("result");
      return;
    }
    const payment = await createFeexPayDigitalPayment(created.order.id, network);
    setPaymentId(payment.paymentId);
    setReference(payment.reference);
    setStatus(payment.status ?? "reconciliation_pending");
    setBusy(false);
    if (!payment.success && ["failed", "cancelled"].includes(payment.status ?? "")) setError(payment.error ?? "Le paiement n’a pas abouti.");
    else if (payment.status === "paid") setNotice("Paiement confirmé. Votre fichier est maintenant disponible.");
    else setNotice(payment.status === "reconciliation_pending"
      ? "Votre demande de paiement est enregistrée. Alliance Colis vérifie automatiquement la confirmation FeexPay; retrouvez le statut et le téléchargement dans Suivi."
      : payment.status === "pending" || payment.status === "processing"
        ? "Validez la demande Mobile Money sur votre téléphone. Alliance Colis mettra automatiquement à jour votre achat dans Suivi."
        : payment.error ?? "La demande de paiement est en cours de vérification. Consultez Suivi pour connaître son statut.");
    setStep("result");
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
        <p className="ac-text-sm">Vous achetez ce contenu à l’unité. Aucun panier n’est utilisé. Après confirmation FeexPay, vous aurez droit à {product.download_limit} téléchargement{product.download_limit === 1 ? "" : "s"} pour ce fichier.</p>
        {product.file_kind === "pdf" && <div className="ac-alert ac-alert--info">Pour protéger le contenu, le PDF téléchargé portera sur chaque page un filigrane avec l’adresse e-mail associée à votre compte. Si aucun e-mail n’est associé, votre numéro de téléphone sera utilisé.</div>}
        <div className="ac-digital-purchase__price">{product.is_free ? "Gratuit" : formatFCFA(product.promotional_price ?? product.price)} {product.promotional_price != null && <del className="ac-text-xs">{formatFCFA(product.price)}</del>}</div>
        <div className="ac-field"><label className="ac-label" htmlFor="digital-phone">Numéro Mobile Money à débiter</label><input id="digital-phone" className="ac-input" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Ex : 07 00 00 00 00" /><span className="ac-help-text">Le numéro doit correspondre à l’opérateur choisi.</span></div>
        <div className="ac-field"><label className="ac-label" htmlFor="digital-network">Opérateur Mobile Money</label><select id="digital-network" className="ac-input" value={network} onChange={(event) => setNetwork(event.target.value as FeexPayNetwork)}>{FEEXPAY_NETWORKS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
        <PaymentProtectionNotice />
        <button type="button" className="ac-btn ac-btn--primary ac-btn--block ac-mt-8" disabled={!phone.trim() || busy} onClick={() => void startPayment()}>{busy ? "Préparation sécurisée…" : product.is_free ? "Obtenir gratuitement" : `Acheter maintenant — ${formatFCFA(product.promotional_price ?? product.price)}`}</button>
      </>}
      {step === "payment" && <div className="ac-text-center"><div className="ac-skeleton" style={{ height: 100 }} /><p className="ac-text-sm">Connexion sécurisée à FeexPay…</p></div>}
      {step === "result" && <>
        <PaymentStatusAnimation digitalOrderId={order?.id} paymentId={paymentId} amount={order?.total_amount ?? (product.is_free ? 0 : product.promotional_price ?? product.price)} initialStatus={status} initialReference={reference} onContinue={onClose} onRetry={() => { setStep("details"); setStatus(undefined); setOrder(null); setPaymentId(undefined); setReference(undefined); setError(null); setDownloadFiles([]); }} continueLabel="Fermer" />
        {paid && <div className="ac-card ac-card--soft ac-mt-16"><strong>Vos fichiers sont prêts.</strong><p className="ac-text-sm">Chaque téléchargement est servi par Alliance Colis et décompté de votre quota. Limite de cet achat : {downloadQuota?.download_limit ?? product.download_limit} · restant : {downloadQuota?.remaining_downloads ?? product.download_limit}.</p>{downloadFiles.length === 0 ? <button type="button" className="ac-btn ac-btn--primary ac-btn--block" onClick={() => void download()} disabled={downloadBusy}>{downloadBusy ? "Préparation…" : "Afficher mes fichiers"}</button> : <div className="ac-list">{downloadFiles.map((file) => <button className="ac-btn ac-btn--outline ac-btn--block" type="button" key={file.file_id} onClick={() => void downloadFile(file)} disabled={downloadBusyFile !== null || (downloadQuota?.remaining_downloads ?? 0) <= 0}>{downloadBusyFile === file.file_id ? "Téléchargement…" : file.file_name}</button>)}</div>}{downloadQuota?.remaining_downloads === 0 && <p className="ac-text-sm" role="status">La limite de téléchargements de cet achat est atteinte.</p>}{downloadError && <p className="ac-text-sm ac-text-danger" role="alert">{downloadError}</p>}</div>}
        {!paid && status && !["failed", "cancelled"].includes(status) && <p className="ac-text-sm ac-text-center">Le statut est vérifié automatiquement. Ne relancez pas un second paiement.</p>}
      </>}
    </div>
  );
}
