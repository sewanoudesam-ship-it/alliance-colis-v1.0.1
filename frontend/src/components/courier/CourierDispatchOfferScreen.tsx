import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import type { DispatchOffer } from "../../types";
import { startNativeAlert, stopNativeAlert } from "../../services/mobileUpdatePushService";
import { formatFCFA } from "../../utils/format";
import "./CourierDispatchOfferScreen.css";

type Props = {
  offer: DispatchOffer;
  secondsRemaining: number;
  busy: boolean;
  onAccept: () => void;
  onReject: (reason?: string) => void;
  onReportSuspicious: (reason?: string) => void;
  onMuteAlert?: () => void;
};

function durationLabel(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "Non disponible";
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours > 0 ? `${hours} h ${remainder.toString().padStart(2, "0")}` : `${minutes} min`;
}

function distanceLabel(km: number | null | undefined): string {
  return km == null || !Number.isFinite(km) ? "Non disponible" : `${km.toFixed(1)} km`;
}

const transferReasonLabels: Record<string, string> = {
  motorcycle_breakdown: "Panne de moto", car_breakdown: "Panne de voiture",
  accident: "Accident", health_issue: "Problème de santé", flat_tire: "Pneu crevé",
  mechanical_issue: "Problème mécanique", dead_battery: "Batterie déchargée",
  out_of_fuel: "Manque de carburant", urgent_unavailability: "Indisponibilité urgente",
  major_delay: "Retard important", courier_unreachable: "Coursier injoignable",
  inaccessible_area: "Zone inaccessible", security_issue: "Problème de sécurité",
  unsuitable_vehicle: "Véhicule inadapté", administrative_intervention: "Intervention administrative",
  other: "Autre motif",
};

export default function CourierDispatchOfferScreen({
  offer,
  secondsRemaining,
  busy,
  onAccept,
  onReject,
  onReportSuspicious,
  onMuteAlert,
}: Props) {
  const [action, setAction] = useState<"none" | "reject" | "suspect">("none");
  const [reason, setReason] = useState("");
  const [muted, setMuted] = useState(false);
  const [alertElapsed, setAlertElapsed] = useState(0);
  const isOfferActive = secondsRemaining > 0;
  const isAlertActive = isOfferActive && !muted && alertElapsed < 40;
  const isTransfer = offer.offer_source === "transfer";

  useEffect(() => {
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setAlertElapsed(Math.min(40, Math.floor((Date.now() - startedAt) / 1000)));
    }, 250);
    return () => window.clearInterval(timer);
  }, [offer.id]);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      if (!isAlertActive) return;
      const offerExpiryMs = Date.parse(offer.expires_at);
      const ttlMs = Math.min(40000, Math.max(0, Number.isFinite(offerExpiryMs) ? offerExpiryMs - Date.now() : 0));
      void startNativeAlert({
        alertKind: "courier_offer",
        referenceType: "dispatch_offer",
        referenceId: offer.id,
        title: "Nouvelle mission Alliance Colis",
        body: "Une proposition de course vous attend. Ouvrez l’application pour répondre.",
        alertUntilMs: String(Date.now() + ttlMs),
      }).catch(() => undefined);
      return () => { void stopNativeAlert("dispatch_offer", offer.id).catch(() => undefined); };
    }
    let audio: AudioContext | null = null;
    let interval = 0;
    let resumeHandler: (() => void) | null = null;
    const stopVibration = () => navigator.vibrate?.(0);
    const beep = () => {
      if (document.visibilityState !== "visible" || !isAlertActive) return;
      try {
        audio ??= new window.AudioContext();
        if (audio.state === "suspended") return;
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.0001, audio.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.12, audio.currentTime + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.24);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start();
        oscillator.stop(audio.currentTime + 0.25);
        navigator.vibrate?.([250, 120, 250]);
      } catch {
        // The system push remains available when browser audio is restricted.
      }
    };
    resumeHandler = () => {
      if (!audio) {
        try { audio = new window.AudioContext(); } catch { return; }
      }
      if (audio.state === "suspended") void audio.resume().then(beep).catch(() => undefined);
      else beep();
    };
    window.addEventListener("pointerdown", resumeHandler, { once: true });
    beep();
    interval = window.setInterval(beep, 3000);
    return () => {
      window.clearInterval(interval);
      if (resumeHandler) window.removeEventListener("pointerdown", resumeHandler);
      stopVibration();
      if (audio && audio.state !== "closed") void audio.close().catch(() => undefined);
    };
  }, [offer.id, offer.expires_at, isAlertActive]);

  const minutes = Math.floor(Math.max(0, secondsRemaining) / 60);
  const seconds = Math.max(0, secondsRemaining) % 60;
  const timeLabel = `${minutes.toString().padStart(2, "0")}:${seconds.toString().padStart(2, "0")}`;

  function submitSecondaryAction() {
    if (busy) return;
    if (action === "reject") onReject(reason.trim() || undefined);
    if (action === "suspect") onReportSuspicious(reason.trim() || undefined);
  }

  return (
    <div className="ac-dispatch-screen" role="dialog" aria-modal="true" aria-labelledby="ac-dispatch-title">
      <article className="ac-dispatch-screen__panel">
        <header className="ac-dispatch-screen__header">
          <div>
            <span className="ac-dispatch-screen__eyebrow">Alliance Colis · {isTransfer ? "Transfert automatique" : offer.offer_source === "manual" ? "Proposition administrative" : "Dispatch automatique"}</span>
            <h1 id="ac-dispatch-title">{isTransfer ? "NOUVEAU TRANSFERT" : "NOUVELLE MISSION"}</h1>
          </div>
          <div className={`ac-dispatch-screen__timer ${secondsRemaining <= 20 ? "is-urgent" : ""}`} aria-live="polite">
            <span>Répondre avant</span>
            <strong>{timeLabel}</strong>
          </div>
        </header>

        {isOfferActive && (
          <div className="ac-dispatch-screen__alert-control" role="status">
            <span>{isAlertActive ? `Sonnerie active · ${40 - alertElapsed} s maximum` : "Sonnerie arrêtée"}</span>
            <button type="button" className="ac-btn ac-btn--outline ac-btn--sm" disabled={!isAlertActive} onClick={() => { setMuted(true); onMuteAlert?.(); }}>
              Couper
            </button>
          </div>
        )}

        <div className="ac-dispatch-screen__content">
          <section className="ac-dispatch-screen__earning" aria-label="Gain estimé">
            <span>GAIN ESTIMÉ</span>
            <strong>{offer.courier_amount == null ? "Non communiqué" : formatFCFA(offer.courier_amount)}</strong>
            <small>Montant coursier enregistré pour cette mission</small>
          </section>

          <section className="ac-dispatch-screen__route" aria-label="Itinéraire">
            <div className="ac-dispatch-screen__route-line" aria-hidden="true"><i /><span /><i /></div>
            <div className="ac-dispatch-screen__address">
              <span>RÉCUPÉRATION</span>
              <strong>{offer.pickup_address || "Adresse non renseignée"}</strong>
            </div>
            <div className="ac-dispatch-screen__address">
              <span>DESTINATION</span>
              <strong>{offer.delivery_address || "Adresse non renseignée"}</strong>
            </div>
          </section>

          <section className="ac-dispatch-screen__metrics" aria-label="Détails du trajet">
            <div><span>Trajet estimé</span><strong>{distanceLabel(offer.route_distance_km)}</strong></div>
            <div><span>Durée estimée</span><strong>{durationLabel(offer.route_duration_seconds)}</strong></div>
            <div><span>{isTransfer ? "Vers le coursier sortant" : "Du coursier au départ"}</span><strong>{distanceLabel(offer.distance_km)}</strong></div>
            {isTransfer && <div><span>Distance restante estimée vers le client</span><strong>{distanceLabel(offer.transfer_remaining_distance_km)}</strong></div>}
            <div><span>Évaluation client</span><strong>{offer.customer_rating == null ? "Non disponible" : `${offer.customer_rating.toFixed(1)} / 5 (${offer.customer_rating_count})`}</strong></div>
          </section>

          {isTransfer && (
            <section className="ac-dispatch-screen__detail" aria-label="Motif du transfert">
              <h2>Pourquoi la course est transférée</h2>
              <div className="ac-dispatch-screen__detail-row"><span>Motif</span><p>{transferReasonLabels[offer.transfer_reason_code ?? ""] ?? "Motif communiqué par le coursier sortant"}</p></div>
              {offer.transfer_description?.trim() && <div className="ac-dispatch-screen__detail-row"><span>Précision</span><p>{offer.transfer_description.trim()}</p></div>}
              <p className="ac-text-sm">La distance restante est une estimation GPS entre votre position et le point de livraison.</p>
            </section>
          )}

          <section className="ac-dispatch-screen__detail">
            <h2>Colis et précisions</h2>
            <div className="ac-dispatch-screen__detail-row"><span>Description du colis</span><p>{offer.package_description?.trim() || "Aucune description n’a été communiquée pour cette commande."}</p></div>
            <div className="ac-dispatch-screen__detail-row"><span>Précisions du client</span><p>{offer.customer_instructions?.trim() || "Aucune précision particulière n’a été communiquée."}</p></div>
          </section>

          <section className="ac-dispatch-screen__safety">
            <strong>Consigne de sécurité</strong>
            <p>Ne transportez pas un colis dont le contenu ou l’emballage vous paraît suspect. Utilisez « Colis suspect » pour refuser et signaler la mission sans annuler la commande du client.</p>
          </section>

          {action !== "none" && (
            <section className={`ac-dispatch-screen__reason ${action === "suspect" ? "is-suspect" : ""}`}>
              <label htmlFor="ac-dispatch-reason">{action === "suspect" ? "Précision pour l’incident (facultative)" : "Motif du refus (facultatif)"}</label>
              <textarea
                id="ac-dispatch-reason"
                rows={3}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={action === "suspect" ? "Décrivez brièvement ce qui vous semble suspect." : "Vous pouvez préciser pourquoi vous refusez cette mission."}
                disabled={busy}
              />
              <div className="ac-dispatch-screen__reason-actions">
                <button type="button" className="ac-btn ac-btn--outline" disabled={busy} onClick={() => { setAction("none"); setReason(""); }}>Retour</button>
                <button type="button" className={`ac-btn ${action === "suspect" ? "ac-btn--danger" : "ac-btn--dark"}`} disabled={busy} onClick={submitSecondaryAction}>
                  {busy ? "Enregistrement…" : action === "suspect" ? "Refuser et signaler" : "Confirmer le refus"}
                </button>
              </div>
            </section>
          )}
        </div>

        {action === "none" && (
          <footer className="ac-dispatch-screen__actions">
            {!isTransfer && <button type="button" className="ac-btn ac-btn--danger ac-dispatch-screen__suspect" disabled={busy} onClick={() => setAction("suspect")}>Colis suspect</button>}
            <button type="button" className="ac-btn ac-btn--outline" disabled={busy} onClick={() => setAction("reject")}>Refuser cette mission</button>
            <button type="button" className="ac-btn ac-btn--primary ac-dispatch-screen__accept" disabled={busy || secondsRemaining <= 0} onClick={onAccept}>
              {busy ? "Traitement…" : "Accepter la mission"}
            </button>
          </footer>
        )}
      </article>
    </div>
  );
}
