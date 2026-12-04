import { useRef, useState, type ChangeEvent } from "react";
import { supabase } from "../../lib/supabase";

type Bucket = "products" | "shops" | "avatars" | "kyc";

type Props = {
  bucket: Bucket;
  userId: string;
  label: string;
  accept?: string;
  currentUrl?: string;
  onUploaded: (url: string) => void | Promise<void>;
  onUploadedPath?: (path: string, url: string) => void | Promise<void>;
  onUploading?: (uploading: boolean) => void;
};

const MAX_SIZE_MB = 5;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Upload contrôlé dans le bucket Supabase prévu par le contrat V1. */
export default function FileUploader({ bucket, userId, label, accept = "image/*", currentUrl, onUploaded, onUploadedPath, onUploading }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<string | null>(currentUrl ?? null);
  const [error, setError] = useState<string | null>(null);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);

    if (file.size > MAX_SIZE_MB * 1024 * 1024) {
      setError(`Le fichier dépasse ${MAX_SIZE_MB} Mo.`);
      return;
    }
    if (bucket === "avatars" && !IMAGE_TYPES.includes(file.type)) {
      setError("La photo doit être au format JPG, PNG ou WebP.");
      return;
    }
    if (bucket !== "avatars" && !file.type.startsWith("image/") && file.type !== "application/pdf") {
      setError("Veuillez sélectionner une image JPG/PNG/WebP ou un fichier PDF valide.");
      return;
    }

    setUploading(true);
    onUploading?.(true);
    const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, "_");
    const uniqueId = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const path = `${userId}/${uniqueId}-${safeName}`;

    const { error: uploadError } = await supabase.storage.from(bucket).upload(path, file, {
      cacheControl: "3600",
      upsert: false,
    });

    if (uploadError) {
      setUploading(false);
      onUploading?.(false);
      setError(`Échec de l'envoi : ${uploadError.message}`);
      return;
    }

    let url: string;
    if (bucket === "kyc") {
      const { data, error: signError } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, 60 * 60 * 24 * 7);
      if (signError || !data?.signedUrl) {
        await supabase.storage.from(bucket).remove([path]);
        setUploading(false);
        onUploading?.(false);
        setError("Fichier envoyé, mais impossible de générer le lien de consultation.");
        return;
      }
      url = data.signedUrl;
    } else {
      const { data } = supabase.storage.from(bucket).getPublicUrl(path);
      if (!data.publicUrl) {
        await supabase.storage.from(bucket).remove([path]);
        setUploading(false);
        onUploading?.(false);
        setError("Fichier envoyé, mais son URL publique est indisponible.");
        return;
      }
      url = data.publicUrl;
    }

    try {
      if (onUploadedPath) await onUploadedPath(path, url);
      else await onUploaded(url);
      setPreview(url);
    } catch (callbackError) {
      // Évite de laisser un fichier produit ou un avatar orphelin si l’écriture
      // métier échoue. Les justificatifs KYC ne sont jamais supprimables par le client.
      if (bucket === "avatars" || bucket === "products") await supabase.storage.from(bucket).remove([path]);
      setError(callbackError instanceof Error ? callbackError.message : "La photo a été envoyée mais n'a pas pu être enregistrée dans le profil.");
    } finally {
      setUploading(false);
      onUploading?.(false);
    }
  }

  const isImage = accept.startsWith("image");

  return (
    <div className="ac-field">
      <label className="ac-label">{label}</label>

      {preview && isImage && (
        <div className="ac-uploader__preview">
          <img src={preview} alt="Aperçu" />
        </div>
      )}
      {preview && !isImage && (
        <a className="ac-text-sm" href={preview} target="_blank" rel="noreferrer">📄 Fichier envoyé — voir ↗</a>
      )}

      <input ref={inputRef} type="file" accept={accept} hidden onChange={handleFileChange} />
      <button type="button" className="ac-btn ac-btn--outline" disabled={uploading} onClick={() => inputRef.current?.click()}>
        {uploading ? "Envoi…" : preview ? "Remplacer le fichier" : "Choisir un fichier"}
      </button>

      {error && <p className="ac-text-sm" style={{ color: "var(--danger)" }}>{error}</p>}
    </div>
  );
}
