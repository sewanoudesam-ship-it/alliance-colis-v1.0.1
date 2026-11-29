import { useState } from "react";
import { getPrimaryRole } from "../../types";
import type { Profile } from "../../types";
import { updateAvatar } from "../../services/profileService";
import type { KycOverview } from "../../services/kycService";
import FileUploader from "../shared/FileUploader";

type Props = {
  profile: Profile | null;
  onClose: () => void;
  onLogout: () => void;
  onBecomeSeller: () => void;
  onBecomeCourier: () => void;
  onOpenCustomerSpace: () => void;
  onOpenDigitalMarket: () => void;
  onOpenProfessionalSpace: () => void;
  kycOverview: KycOverview | null;
  onProfileUpdated: () => void;
  onOpenTerms: () => void;
  onOpenPrivacy: () => void;
  onOpenSupport: () => void;
  onOpenReferral: () => void;
  referralAvailable: boolean;
  appSurface?: "all" | "client" | "pro";
};

export default function HamburgerMenu({ profile, onClose, onLogout, onBecomeSeller, onBecomeCourier, onOpenCustomerSpace, onOpenDigitalMarket, onOpenProfessionalSpace, kycOverview, onProfileUpdated, onOpenTerms, onOpenPrivacy, onOpenSupport, onOpenReferral, referralAvailable, appSurface = "all" }: Props) {
  const [editingAvatar, setEditingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const initials = profile?.full_name
    ?.split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() ?? "AC";

  const role = profile ? getPrimaryRole(profile) : null;
  const roleLabel: Record<Profile["roles"][number], string> = {
    customer: "Client",
    seller_pending: "Vendeur (en attente de validation)",
    seller: "Vendeur",
    courier_pending: "Coursier (en attente de validation)",
    courier: "Coursier",
    admin: "Administrateur",
  };

  async function handleAvatarUploaded(url: string) {
    if (!profile) return;
    const result = await updateAvatar(profile.id, url);
    if (!result.success) {
      setAvatarError(`La photo a été envoyée mais n'a pas été enregistrée : ${result.error ?? "erreur inconnue"}`);
      throw new Error(result.error ?? "Impossible d'enregistrer la photo dans le profil.");
    }
    setAvatarError(null);
    setEditingAvatar(false);
    onProfileUpdated();
  }

  return (
    <>
      <div className="ac-overlay" onClick={onClose} />
      <div id="alliance-colis-menu" className="ac-drawer" role="dialog" aria-label="Menu Alliance Colis">
        <div className="ac-drawer__profile">
          {profile ? (
            <button
              className="ac-drawer__avatar"
              style={profile.avatar_url ? { padding: 0, overflow: "hidden" } : undefined}
              onClick={() => { setAvatarError(null); setEditingAvatar((v) => !v); }}
              title="Changer ma photo"
            >
              {profile.avatar_url ? <img src={profile.avatar_url} alt={`Photo de ${profile.full_name}`} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : initials}
            </button>
          ) : (
            <div className="ac-drawer__avatar" aria-hidden="true">{initials}</div>
          )}
          <div className="ac-flex-col">
            <strong>{profile?.full_name ?? "Compte Alliance Colis"}</strong>
            <span className="ac-text-sm">{role ? roleLabel[role] : "Profil indisponible"}</span>
          </div>
        </div>

        {editingAvatar && profile && (
          <div className="ac-mb-8">
            <FileUploader bucket="avatars" userId={profile.id} label="Photo de profil" currentUrl={profile.avatar_url ?? undefined} onUploaded={handleAvatarUploaded} />
            {avatarError && <p className="ac-alert ac-alert--danger">{avatarError}</p>}
          </div>
        )}

        {appSurface === "client" && role !== "admin" && (
          <>
            <p className="ac-drawer__section-label">Marché</p>
            <button className="ac-drawer__item" onClick={onOpenDigitalMarket}>▧ Digital market</button>
          </>
        )}

        {(role === "seller" || role === "courier") && appSurface !== "client" && (
          <>
            <p className="ac-drawer__section-label">Mes espaces</p>
            {appSurface !== "pro" && <button className="ac-drawer__item" onClick={onOpenCustomerSpace}>🛍️ Espace client : achats et commandes</button>}
            <button className="ac-drawer__item" onClick={onOpenProfessionalSpace}>{role === "seller" ? "🏪" : "🛵"} Espace {role === "seller" ? "vendeur" : "coursier"}</button>
          </>
        )}

        {role === "customer" && kycOverview && appSurface !== "client" && (
          <>
            <p className="ac-drawer__section-label">Devenir partenaire</p>
            {!kycOverview.seller && !kycOverview.courier && (
              <>
                <button className="ac-drawer__item" onClick={onBecomeSeller}>🏪 Devenir vendeur</button>
                <button className="ac-drawer__item" onClick={onBecomeCourier}>🛵 Devenir coursier</button>
              </>
            )}
            {kycOverview.seller && (
              <button className="ac-drawer__item" onClick={onBecomeSeller}>
                🏪 {["rejected", "needs_correction"].includes(kycOverview.seller.status) ? "Corriger mon dossier vendeur" : "Suivre ma demande vendeur"}
              </button>
            )}
            {kycOverview.courier && (
              <button className="ac-drawer__item" onClick={onBecomeCourier}>
                🛵 {["rejected", "needs_correction"].includes(kycOverview.courier.status) ? "Corriger mon dossier coursier" : "Suivre ma demande coursier"}
              </button>
            )}
          </>
        )}

        {referralAvailable && (role === "seller" || role === "courier") && (
          <>
            <p className="ac-drawer__section-label">Programme</p>
            <button className="ac-drawer__item" onClick={onOpenReferral}>◇ Parrainage et bonus</button>
          </>
        )}

        <p className="ac-drawer__section-label">Informations légales</p>
        <button className="ac-drawer__item" onClick={onOpenSupport}>💬 Support et réclamations</button>
        <button className="ac-drawer__item" onClick={onOpenTerms}>📄 Conditions d'utilisation</button>
        <button className="ac-drawer__item" onClick={onOpenPrivacy}>🔒 Politique de confidentialité</button>
        <a className="ac-drawer__item" href="mailto:contact@alliancecolis.com">✉️ Contacter le service client</a>

        <p className="ac-drawer__section-label">Compte</p>
        <button className="ac-drawer__item ac-drawer__item--danger" onClick={onLogout}>🚪 Déconnexion</button>
      </div>
    </>
  );
}
