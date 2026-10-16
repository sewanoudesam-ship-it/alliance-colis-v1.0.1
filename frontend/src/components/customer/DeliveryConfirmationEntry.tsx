import { useEffect, useState } from "react";
import { confirmDeliveryReceived } from "../../services/deliveryService";

type Props = { deliveryId: string; token: string };

export default function DeliveryConfirmationEntry({ deliveryId, token }: Props) {
  const [state, setState] = useState<"loading" | "success" | "error">("loading");
  const [message, setMessage] = useState("Vérification sécurisée du code de réception…");

  useEffect(() => {
    let mounted = true;
    void confirmDeliveryReceived(deliveryId, "qr", token).then((result) => {
      if (!mounted) return;
      if (result.success) {
        setState("success");
        setMessage("Réception confirmée. La livraison est maintenant clôturée.");
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("delivery_id");
        cleanUrl.searchParams.delete("delivery_token");
        cleanUrl.searchParams.delete("confirmation");
        cleanUrl.hash = "";
        window.history.replaceState({}, "", cleanUrl.pathname + cleanUrl.search);
      } else {
        setState("error");
        setMessage(result.error?.includes("invalid_confirmation_token")
          ? "Ce code QR est invalide ou a déjà été utilisé."
          : "La confirmation n’a pas abouti. Ouvrez le suivi de votre commande pour réessayer.");
      }
    });
    return () => { mounted = false; };
  }, [deliveryId, token]);

  return (
    <div className="ac-card ac-card--pad ac-text-center" role="status" aria-live="polite">
      <div style={{ fontSize: 38, marginBottom: 10 }}>{state === "success" ? "✓" : state === "error" ? "!" : "⌛"}</div>
      <h1 className="ac-page-title">Confirmation de réception</h1>
      <p className="ac-text-sm" style={{ color: state === "error" ? "var(--danger)" : undefined }}>{message}</p>
      {state === "error" && <p className="ac-text-sm ac-mt-8">Vous pouvez aussi confirmer depuis le bouton « Colis reçu » dans le suivi de votre commande.</p>}
    </div>
  );
}
