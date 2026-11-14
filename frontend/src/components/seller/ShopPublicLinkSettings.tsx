import { useEffect, useMemo, useState, type FormEvent } from "react";
import { checkShopPublicSlug, getShopPublicLink, setShopPublicSlug } from "../../services/shopService";
import type { ShopPublicLink } from "../../types";

type Props = { shopId: string };
type Message = { type: "success" | "danger" | "info"; text: string } | null;
const PUBLIC_ORIGIN = "https://www.alliancecolis.com";

function publicUrl(slug: string | null) {
  return slug ? `${PUBLIC_ORIGIN}/boutique/${encodeURIComponent(slug)}/` : "";
}

export default function ShopPublicLinkSettings({ shopId }: Props) {
  const [link, setLink] = useState<ShopPublicLink | null>(null);
  const [slug, setSlug] = useState("");
  const [checking, setChecking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<Message>(null);

  useEffect(() => {
    let active = true;
    void getShopPublicLink(shopId).then((result) => {
      if (!active) return;
      setLink(result);
      setSlug(result.slug ?? "");
    }).catch((error) => {
      if (active) setMessage({ type: "danger", text: error instanceof Error ? error.message : "Le lien de la boutique ne peut pas être chargé." });
    });
    return () => { active = false; };
  }, [shopId]);

  const normalized = useMemo(() => slug.trim().toLowerCase().replace(/\s+/g, "-"), [slug]);
  const currentUrl = publicUrl(link?.slug ?? null);

  async function verify() {
    setChecking(true);
    setMessage({ type: "info", text: "Vérification de la disponibilité…" });
    try {
      if (link?.slug === normalized) {
        setMessage({ type: "success", text: "Cet identifiant est déjà le lien actuel de votre boutique." });
        return;
      }
      const result = await checkShopPublicSlug(normalized);
      setMessage(result.available
        ? { type: "success", text: `L’identifiant « ${result.normalized_slug} » est disponible.` }
        : { type: "danger", text: result.reason === "reserved" ? "Cet identifiant est réservé par la plateforme." : result.reason === "invalid_format" ? "Utilisez 3 à 50 caractères minuscules : lettres, chiffres et tirets." : "Cet identifiant est déjà utilisé ou réservé." });
    } catch (error) {
      setMessage({ type: "danger", text: error instanceof Error ? error.message : "Vérification impossible." });
    } finally {
      setChecking(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setMessage({ type: "info", text: "Enregistrement du lien personnalisé…" });
    try {
      const result = await setShopPublicSlug(shopId, normalized);
      setLink({ shop_id: shopId, slug: result.slug });
      setSlug(result.slug);
      setMessage({ type: "success", text: "Le lien public de votre boutique a été enregistré." });
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : "";
      const text = rawMessage.includes("slug_already_taken")
        ? "Cet identifiant est déjà utilisé par une autre boutique. Choisissez un autre identifiant."
        : rawMessage.includes("reserved_slug")
          ? "Cet identifiant est réservé par la plateforme."
          : rawMessage.includes("invalid_slug_format")
            ? "Utilisez 3 à 50 caractères minuscules, avec des lettres, chiffres ou tirets."
            : rawMessage || "Enregistrement impossible. Réessayez.";
      setMessage({ type: "danger", text });
    } finally {
      setSaving(false);
    }
  }

  async function copyLink() {
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
      setMessage({ type: "success", text: "Lien copié dans le presse-papiers." });
    } catch {
      setMessage({ type: "danger", text: "Copie impossible. Sélectionnez et copiez le lien manuellement." });
    }
  }

  async function shareLink() {
    if (!currentUrl) return;
    if (navigator.share) {
      await navigator.share({ title: "Ma boutique Alliance Colis", url: currentUrl }).catch(() => undefined);
      return;
    }
    await copyLink();
  }

  return (
    <section className="ac-card ac-card--pad ac-mt-16" aria-labelledby="shop-public-link-title">
      <div className="ac-flex ac-justify-between ac-items-center ac-mb-8">
        <div>
          <h2 id="shop-public-link-title" className="ac-section-title">Lien personnalisé de ma boutique</h2>
          <p className="ac-text-sm">Partagez une adresse publique unique pour présenter votre boutique et ses produits approuvés.</p>
        </div>
        <span className={`ac-badge ${link?.slug ? "ac-badge--success" : "ac-badge--warning"}`}>{link?.slug ? "Activé" : "À configurer"}</span>
      </div>
      {message && <div className={`ac-alert ac-alert--${message.type}`} role="status">{message.text}</div>}
      {currentUrl && <div className="ac-alert ac-alert--info"><strong>Lien actuel :</strong><br /><a href={currentUrl}>{currentUrl}</a></div>}
      <form onSubmit={(event) => void save(event)}>
        <label className="ac-field">
          <span className="ac-text-sm">Identifiant personnalisé</span>
          <div className="ac-public-link-input">
            <span className="ac-public-link-input__origin">{PUBLIC_ORIGIN}/boutique/</span>
            <input className="ac-input ac-public-link-input__field" value={slug} onChange={(event) => { setSlug(event.target.value.toLowerCase()); setMessage(null); }} placeholder="ma-boutique" minLength={3} maxLength={50} pattern="[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])?" aria-describedby="shop-public-link-help" required />
          </div>
          <small id="shop-public-link-help" className="ac-help-text">Vous pouvez modifier cet identifiant autant de fois que nécessaire. Chaque ancien lien reste conservé et redirige vers le lien actuel.</small>
        </label>
        <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">
          <button type="button" className="ac-btn ac-btn--outline" onClick={() => void verify()} disabled={checking || saving || !normalized}>{checking ? "Vérification…" : "Vérifier la disponibilité"}</button>
          <button type="submit" className="ac-btn ac-btn--primary" disabled={saving || !normalized}>{saving ? "Enregistrement…" : "Enregistrer le lien"}</button>
        </div>
      </form>
      {currentUrl && <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8"><button type="button" className="ac-btn ac-btn--outline" onClick={() => void copyLink()}>Copier le lien</button><button type="button" className="ac-btn ac-btn--outline" onClick={() => void shareLink()}>Partager la boutique</button></div>}
    </section>
  );
}
