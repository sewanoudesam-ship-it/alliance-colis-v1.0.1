import { useEffect, useState } from "react";
import { checkForMobileUpdate, openMobileUpdate, type MobileUpdateAvailable } from "../../services/mobileUpdateService";

export default function MobileUpdateBanner() {
  const [update, setUpdate] = useState<MobileUpdateAvailable | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let active = true;
    void checkForMobileUpdate()
      .then((available) => {
        if (active) setUpdate(available);
      })
      .catch((error) => {
        console.warn("Vérification de mise à jour mobile ignorée :", error);
      });
    return () => {
      active = false;
    };
  }, []);

  if (!update || dismissed) return null;

  async function handleUpdate() {
    const availableUpdate = update;
    if (!availableUpdate) return;
    setOpening(true);
    try {
      await openMobileUpdate(availableUpdate.channel);
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="ac-card ac-card--pad ac-mobile-update" role="status" aria-live="polite">
      <p className="ac-eyebrow">Nouvelle version disponible</p>
      <h2 className="ac-section-title">Alliance Colis {update.channel.versionName}</h2>
      <p className="ac-text-sm">
        Une mise à jour est disponible. Téléchargez-la pour bénéficier des dernières corrections.
      </p>
      {update.channel.releaseNotes && <p className="ac-text-sm">{update.channel.releaseNotes}</p>}
      <div className="ac-mobile-update__actions">
        <button className="ac-btn ac-btn--primary" type="button" onClick={() => void handleUpdate()} disabled={opening}>
          {opening ? "Ouverture…" : "Télécharger la mise à jour"}
        </button>
        {!update.channel.mandatory && (
          <button className="ac-btn ac-btn--outline" type="button" onClick={() => setDismissed(true)}>
            Plus tard
          </button>
        )}
      </div>
    </section>
  );
}
