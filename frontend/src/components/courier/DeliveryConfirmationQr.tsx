import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { getCourierDeliveryQr } from "../../services/deliveryService";

type Props = { deliveryId: string };

export default function DeliveryConfirmationQr({ deliveryId }: Props) {
  const [qrImage, setQrImage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    void getCourierDeliveryQr(deliveryId).then(async (result) => {
      if (!mounted) return;
      if (!result) {
        setError("Le code de confirmation n’a pas pu être préparé. Actualisez la mission.");
        setLoading(false);
        return;
      }
      const url = new URL(window.location.origin);
      const fragment = new URLSearchParams({ delivery_id: result.deliveryId, delivery_token: result.token, confirmation: "qr" });
      url.hash = fragment.toString();
      try {
        const image = await QRCode.toDataURL(url.toString(), { width: 280, margin: 2, errorCorrectionLevel: "H" });
        if (mounted) setQrImage(image);
      } catch {
        if (mounted) setError("Impossible de générer le code QR.");
      } finally {
        if (mounted) setLoading(false);
      }
    });
    return () => { mounted = false; };
  }, [deliveryId]);

  return (
    <div className="ac-card ac-card--pad ac-mt-8 ac-text-center" aria-live="polite">
      <strong>Confirmation de réception</strong>
      <p className="ac-text-sm ac-mt-8">Présentez ce code au client. Seul son compte peut confirmer la livraison.</p>
      {loading && <div className="ac-skeleton ac-mt-8" style={{ height: 180 }} />}
      {error && <p className="ac-text-sm ac-mt-8" style={{ color: "var(--danger)" }}>{error}</p>}
      {qrImage && <img className="ac-mt-8" src={qrImage} alt="Code QR unique de confirmation de réception" width="280" height="280" style={{ maxWidth: "100%", height: "auto", marginInline: "auto" }} />}
      {qrImage && <p className="ac-text-sm ac-mt-8">Le client scanne le code ou utilise le bouton « Colis reçu » depuis son suivi.</p>}
    </div>
  );
}
