import { useEffect, useState } from "react";
import { checkForMobileUpdate, openMobileUpdate, type MobileUpdateAvailable } from "../../services/mobileUpdateService";
import { initializeMobileUpdatePushListeners, onMobileUpdatePushAction, onMobileUpdatePushRefresh } from "../../services/mobileUpdatePushService";

export default function MobileUpdateBanner() {
  const [update, setUpdate] = useState<MobileUpdateAvailable | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [opening, setOpening] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void initializeMobileUpdatePushListeners().catch(() => undefined);
    const refresh = () => {
      void checkForMobileUpdate().then((available) => {
        if (active) setUpdate(available);
      }).catch(() => undefined);
    };
    refresh();
    const unsubscribe = onMobileUpdatePushRefresh(refresh);
    const unsubscribeAction = onMobileUpdatePushAction(() => {
      if (active) setDismissed(true);
    });
    return () => {
      unsubscribe();
      unsubscribeAction();
      active = false;
    };
  }, []);

  if (!update || dismissed) return null;

  async function handleUpdate() {
    const availableUpdate = update;
    if (!availableUpdate) return;
    setOpening(true);
    setDownloadProgress(0);
    setError(null);
    try {
      await openMobileUpdate(availableUpdate.channel, setDownloadProgress);
    } catch (cause) {
      const message = cause instanceof Error && cause.message.trim()
        ? cause.message
        : "Le téléchargement ou l’installation a échoué. Vérifiez votre connexion et réessayez.";
      setError(message);
      setDownloadProgress(null);
    } finally {
      setOpening(false);
    }
  }

  return (
    <section className="ac-card ac-card--pad ac-mobile-update" role="status" aria-live="polite">
      <p className="ac-text-sm">
        Une mise à jour est disponible. Téléchargez-la pour bénéficier des dernières corrections
      </p>
      {error && <p className="ac-text-sm" role="alert">{error}</p>}
      {opening && downloadProgress !== null && (
        <div className="ac-mobile-update__progress" aria-live="polite">
          <div className="ac-mobile-update__progress-label">
            <span>{downloadProgress >= 1 ? "Préparation de l’installation…" : "Téléchargement en cours"}</span>
            <strong>{Math.round(downloadProgress * 100)}%</strong>
          </div>
          <progress value={downloadProgress} max={1} aria-label="Progression du téléchargement" />
          <p className="ac-text-sm">Android prend en charge le transfert en arrière-plan. L’économie d’énergie ou une coupure réseau peut le retarder; l’installation reste à confirmer dans l’application.</p>
        </div>
      )}
      <div className="ac-mobile-update__actions">
        <button className="ac-btn ac-btn--primary" type="button" onClick={() => void handleUpdate()} disabled={opening}>
          {opening ? (downloadProgress === null ? "Préparation…" : `Téléchargement ${Math.round(downloadProgress * 100)}%`) : "Télécharger la mise à jour"}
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
