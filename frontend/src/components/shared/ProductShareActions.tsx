import { useState } from "react";

type Props = { shareId: string; productName: string; priceLabel: string };
const ORIGIN = "https://www.alliancecolis.com";

export default function ProductShareActions({ shareId, productName, priceLabel }: Props) {
  const [message, setMessage] = useState("");
  const url = `${ORIGIN}/produit/${encodeURIComponent(shareId)}/`;
  const text = `${productName} — ${priceLabel}\nDécouvrez ce produit sur Alliance Colis : ${url}`;

  async function shareNative() {
    if (navigator.share) {
      try {
        await navigator.share({ title: productName, text: `${productName} — ${priceLabel}`, url });
        setMessage("Lien partagé.");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setMessage("Le menu de partage n’est pas disponible. Essayez WhatsApp ou la copie du lien.");
      }
      return;
    }
    await copyLink();
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Lien du produit copié.");
    } catch {
      setMessage("Copie indisponible sur cet appareil. Utilisez WhatsApp ou le menu de partage.");
    }
  }

  return (
    <div className="ac-mt-8" aria-label="Partager ce produit">
      <div className="ac-flex ac-gap-8 ac-flex-wrap">
        <a className="ac-btn ac-btn--outline" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener noreferrer">Partager sur WhatsApp</a>
        <button className="ac-btn ac-btn--outline" type="button" onClick={() => void shareNative()}>Partager…</button>
        <button className="ac-btn ac-btn--outline" type="button" onClick={() => void copyLink()}>Copier le lien</button>
      </div>
      {message && <p className="ac-text-sm ac-mt-8" role="status" aria-live="polite">{message}</p>}
    </div>
  );
}
