import { useEffect, useRef, useState } from "react";
import {
  listCourierMissions,
  listCourierHistory,
  listCourierDispatchOffers,
  acceptAssignedDelivery,
  getCourierDeliveryConfirmationQr,
  listCourierDeliveryTransfers,
  acceptDeliveryTransfer,
  declineDeliveryTransfer,
  requestDeliveryTransfer,
  respondToDispatchOffer,
  reportSuspiciousDispatchOffer,
  updateDeliveryStatus,
} from "../../services/deliveryService";
import { getEffectiveCourierPresence, setCourierOffline, startCourierPresenceTracking, syncCourierPresenceNow } from "../../services/courierPresenceService";
import DeliveryConfirmationQr from "./DeliveryConfirmationQr";
import DeliveryTransferQr from "./DeliveryTransferQr";
import CourierDispatchOfferScreen from "./CourierDispatchOfferScreen";
import CourierLiveRoute from "./CourierLiveRoute";
import WalletPanel from "../shared/WalletPanel";
import { getWallet, listWalletTransactions } from "../../services/walletService";
import { formatFCFA, formatDateShort } from "../../utils/format";
import { DELIVERY_STATUS_LABELS } from "../../lib/constants";
import { brandVisuals } from "../../lib/brandVisuals";
import { supabase } from "../../lib/supabase";
import type { Delivery, DeliveryConfirmationQr as DeliveryConfirmationQrPayload, DeliveryStatus, DeliveryTransfer, DeliveryTransferReason, DispatchOffer, Wallet } from "../../types";
import { navigateWithParams, subscribeToNavigation } from "../../lib/navigation";
import { enableWebPush, isWebPushSupported } from "../../services/webPushService";
import { isNativeAndroid, startNativeCourierLocation, stopNativeCourierLocation, updateNativeCourierLocation } from "../../services/nativeCourierLocation";
import { stopNativeAlert } from "../../services/mobileUpdatePushService";

type Props = { userId: string };
type Tab = "active" | "history" | "wallet";
const COURIER_DATA_TIMEOUT_MS = 12000;
function withCourierDataTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("courier_data_timeout")), COURIER_DATA_TIMEOUT_MS);
    promise.then(resolve, reject).finally(() => window.clearTimeout(timer));
  });
}
const COURIER_TABS = new Set<Tab>(["active", "history", "wallet"]);
function courierOnlineStorageKey(userId: string) { return `alliance:courier-online:${userId}`; }
function courierAvailabilityStorageKey(userId: string) { return `alliance:courier-available:${userId}`; }
function readCourierOnlineIntent(userId: string) { try { return window.localStorage.getItem(courierOnlineStorageKey(userId)) === "true"; } catch { return false; } }
function readCourierAvailabilityIntent(userId: string) { try { const value = window.localStorage.getItem(courierAvailabilityStorageKey(userId)); return value === null ? null : value === "true"; } catch { return null; } }
function writeCourierOnlineIntent(userId: string, online: boolean) { try { window.localStorage.setItem(courierOnlineStorageKey(userId), String(online)); } catch { /* stockage local indisponible */ } }
function writeCourierAvailabilityIntent(userId: string, available: boolean) { try { window.localStorage.setItem(courierAvailabilityStorageKey(userId), String(available)); } catch { /* stockage local indisponible */ } }
function shouldBootstrapGpsOnEntry(userId: string) {
  try {
    return window.sessionStorage.getItem(`alliance:courier-gps-prompted:${userId}`) !== "true"
      && window.localStorage.getItem(courierOnlineStorageKey(userId)) !== "false";
  } catch {
    return true;
  }
}
function readCourierTab(): Tab {
  const value = new URLSearchParams(window.location.search).get("section") as Tab | null;
  return value && COURIER_TABS.has(value) ? value : "active";
}
function readDispatchOfferId(): string | null {
  return new URLSearchParams(window.location.search).get("dispatch_offer_id");
}

function deliveryDestination(delivery: Delivery): { latitude: number; longitude: number } | null {
  const latitude = delivery.delivery_latitude ?? delivery.delivery_requests?.delivery_latitude ?? delivery.orders?.delivery_latitude;
  const longitude = delivery.delivery_longitude ?? delivery.delivery_requests?.delivery_longitude ?? delivery.orders?.delivery_longitude;
  if (typeof latitude !== "number" || !Number.isFinite(latitude)
    || typeof longitude !== "number" || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
    || (latitude === 0 && longitude === 0)) return null;
  return { latitude, longitude };
}

function deliveryContactPhone(delivery: Delivery): string | null {
  const phone = delivery.delivery_requests?.recipient_phone ?? delivery.orders?.customer_phone;
  return phone?.trim() || null;
}

function pickupContactPhone(delivery: Delivery): string | null {
  const phone = delivery.delivery_requests?.pickup_contact_phone;
  return phone?.trim() || null;
}

const NEXT_STATUS: Record<string, DeliveryStatus | null> = {
  assigned: "accepted",
  accepted: "picked_up",
  picked_up: "in_progress",
  in_progress: null,
  delivered: null,
};

const NEXT_LABEL: Record<string, string> = {
  assigned: "Accepter la mission",
  accepted: "Marquer colis récupéré",
  picked_up: "Marquer en cours de livraison",
};

function transferRequestErrorMessage(code?: string) {
  switch (code) {
    case "transfer_already_open": return "Une demande de transfert est déjà ouverte pour cette course. Actualisez vos missions pour la consulter.";
    case "delivery_not_accessible": return "Cette course n’est plus rattachée à votre compte. Actualisez vos missions ou contactez l’assistance.";
    case "delivery_not_transferable": return "Cette course ne peut plus être transférée dans son état actuel. Actualisez vos missions.";
    case "invalid_transfer_reason": return "Le motif sélectionné n’est plus reconnu. Choisissez un autre motif puis réessayez.";
    case "transfer_description_required": return "Ajoutez une description pour le motif « Autre ».";
    case "authentication_required": return "Votre session a expiré. Reconnectez-vous puis réessayez.";
    case "transfer_service_unavailable": return "Le service de transfert est temporairement indisponible. Actualisez l’application et réessayez.";
    case "transfer_source_location_unavailable": return "La position GPS du coursier n’est pas encore disponible côté serveur. Restez en ligne, attendez la synchronisation puis réessayez ; aucune demande n’a été créée.";
    case "network_error": return "La connexion a interrompu l’envoi. Vérifiez votre réseau avant de réessayer.";
    default: return "L’envoi a échoué sans créer de transfert. Réessayez une fois ; si l’erreur persiste, contactez l’assistance.";
  }
}

/**
 * Le coursier ne choisit plus ses missions : l'administrateur les lui
 * assigne directement. Les propositions de dispatch restent accessibles
 * lorsque le serveur en crée, avec le suivi de présence GPS.
 */
export default function CourierDashboard({ userId }: Props) {
  const [tab, setTab] = useState<Tab>(readCourierTab);
  const [gpsBootstrapOnEntry] = useState(() => shouldBootstrapGpsOnEntry(userId));
  const [active, setActive] = useState<Delivery[]>([]);
  const [history, setHistory] = useState<Delivery[]>([]);
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<Awaited<ReturnType<typeof listWalletTransactions>>>([]);
  const [walletLoading, setWalletLoading] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);
  const [offers, setOffers] = useState<DispatchOffer[]>([]);
  const [selectedOfferId, setSelectedOfferId] = useState<string | null>(readDispatchOfferId);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [busyOfferId, setBusyOfferId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(() => readCourierOnlineIntent(userId) || gpsBootstrapOnEntry);
  const [presenceConfirmed, setPresenceConfirmed] = useState(false);
  const [isAvailable, setIsAvailable] = useState(() => readCourierAvailabilityIntent(userId) ?? (readCourierOnlineIntent(userId) || gpsBootstrapOnEntry));
  const presenceIntentVersionRef = useRef(0);
  const explicitPresenceIntentRef = useRef<boolean | null>(null);
  const [presenceMessage, setPresenceMessage] = useState<string | null>(() => gpsBootstrapOnEntry ? "Autorisez la géolocalisation pour calibrer et synchroniser votre position." : null);
  const [missionMessage, setMissionMessage] = useState<string | null>(null);
  const [busyDeliveryId, setBusyDeliveryId] = useState<string | null>(null);
  const [confirmationQr, setConfirmationQr] = useState<DeliveryConfirmationQrPayload | null>(null);
  const [confirmationQrError, setConfirmationQrError] = useState<string | null>(null);
  const [confirmationQrRetry, setConfirmationQrRetry] = useState(0);
  const [transfers, setTransfers] = useState<DeliveryTransfer[]>([]);
  const [transferFormDeliveryId, setTransferFormDeliveryId] = useState<string | null>(null);
  const [transferReason, setTransferReason] = useState<DeliveryTransferReason>("motorcycle_breakdown");
  const [transferDescription, setTransferDescription] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  useEffect(() => subscribeToNavigation(() => {
    setTab(readCourierTab());
    setSelectedOfferId(readDispatchOfferId());
  }), []);
  useEffect(() => {
    if (!gpsBootstrapOnEntry) return;
    try { window.sessionStorage.setItem(`alliance:courier-gps-prompted:${userId}`, "true"); } catch { /* stockage session indisponible */ }
  }, [userId, gpsBootstrapOnEntry]);

  useEffect(() => {
    let disposed = false;
    async function syncPresence() {
      const requestVersion = presenceIntentVersionRef.current;
      const explicitIntent = explicitPresenceIntentRef.current;
      const state = await getEffectiveCourierPresence();
      if (disposed || !state || requestVersion !== presenceIntentVersionRef.current) return;
      if (!state.is_online) {
        // Une lecture hors ligne ne doit pas annuler une demande de connexion
        // que le GPS est encore en train de confirmer.
        if (gpsBootstrapOnEntry || explicitIntent === true || readCourierOnlineIntent(userId)) return;
        setPresenceConfirmed(false);
        setIsOnline(false);
        setIsAvailable(false);
        writeCourierOnlineIntent(userId, false);
      } else {
        // Respecter une déconnexion explicitement demandée pendant le délai
        // où son RPC est encore en cours côté serveur.
        if (explicitIntent === false) return;
        setPresenceConfirmed(true);
        setIsOnline(true);
        const availabilityIntent = readCourierAvailabilityIntent(userId);
        const hasActiveDelivery = active.some((delivery) => ["assigned", "accepted", "picked_up", "in_progress"].includes(delivery.status));
        setIsAvailable(availabilityIntent ?? (state.is_available || !hasActiveDelivery));
      }
    }
    void syncPresence();
    const interval = window.setInterval(() => { void syncPresence(); }, 30000);
    const onVisibility = () => { if (document.visibilityState === "visible") void syncPresence(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, userId, gpsBootstrapOnEntry]);

  function selectTab(nextTab: Tab) {
    navigateWithParams({ workspace: "professional", section: nextTab });
  }

  async function refreshWallet() {
    setWalletLoading(true);
    setWalletError(null);
    try {
      const currentWallet = await getWallet();
      if (!currentWallet) {
        setWalletError("Le portefeuille n’a pas pu être chargé. Vérifiez votre session puis réessayez.");
        return;
      }
      setWallet(currentWallet);
      setTransactions(await listWalletTransactions(currentWallet.id));
    } finally {
      setWalletLoading(false);
    }
  }

  async function refresh() {
    setLoading(true);
    setRefreshError(null);
    try {
      if (tab === "active") {
        // Les missions sont le contenu principal : une panne des offres ou des
        // transferts ne doit jamais masquer leur affichage.
        void withCourierDataTimeout(listCourierDispatchOffers())
          .then(setOffers)
          .catch((cause) => console.warn("Courier dispatch offers unavailable", cause));
        void withCourierDataTimeout(listCourierDeliveryTransfers())
          .then(setTransfers)
          .catch((cause) => console.warn("Courier transfer details unavailable", cause));
        const missions = await withCourierDataTimeout(listCourierMissions(userId));
        setActive(missions);
        setRefreshError(null);
      } else if (tab === "history") {
        void withCourierDataTimeout(listCourierDispatchOffers())
          .then(setOffers)
          .catch((cause) => console.warn("Courier dispatch offers unavailable", cause));
        void withCourierDataTimeout(listCourierDeliveryTransfers())
          .then(setTransfers)
          .catch((cause) => console.warn("Courier transfer history unavailable", cause));
        const nextHistory = await withCourierDataTimeout(listCourierHistory(userId));
        setHistory(nextHistory);
      } else {
        void withCourierDataTimeout(listCourierDispatchOffers())
          .then(setOffers)
          .catch((cause) => console.warn("Courier dispatch offers unavailable", cause));
        await withCourierDataTimeout(refreshWallet());
      }
    } catch (cause) {
      console.error("CourierDashboard refresh failed", cause);
      setRefreshError(cause instanceof Error && cause.message === "courier_data_timeout"
        ? "Le chargement prend plus de temps que prévu. Les missions seront actualisées automatiquement dès que le service répondra."
        : "La connexion au service est momentanément interrompue. Les missions seront actualisées automatiquement.");
    } finally {
      setLoading(false);
    }
  }

  async function submitTransferRequest() {
    if (!transferFormDeliveryId) return;
    if (transferReason === "other" && !transferDescription.trim()) {
      setMissionMessage("Une description est obligatoire pour le motif Autre.");
      return;
    }
    setTransferBusy(true);
    setMissionMessage(null);
    try {
      const result = await requestDeliveryTransfer({ deliveryId: transferFormDeliveryId, reasonCode: transferReason, description: transferDescription });
      if (!result.success) {
        setMissionMessage(transferRequestErrorMessage(result.error));
        return;
      }
      setTransferFormDeliveryId(null);
      setTransferDescription("");
      setMissionMessage("Demande enregistrée. Le coursier disponible le plus proche est recherché automatiquement ; chaque offre expire après 180 secondes sans réponse.");
      void refresh();
    } finally {
      setTransferBusy(false);
    }
  }

  async function decideIncomingTransfer(transfer: DeliveryTransfer, accepted: boolean) {
    if (transferBusy) return;
    const reason = accepted ? "" : (window.prompt("Indiquez le motif obligatoire du refus") ?? "").trim();
    if (!accepted && !reason) {
      setMissionMessage("Le motif du refus est obligatoire.");
      return;
    }
    setTransferBusy(true);
    const result = accepted
      ? await acceptDeliveryTransfer(transfer.id)
      : await declineDeliveryTransfer(transfer.id, reason);
    setTransferBusy(false);
    if (!result.success) {
      setMissionMessage(accepted ? "L’acceptation n’a pas été enregistrée." : "Le refus n’a pas été enregistré.");
      return;
    }
    setMissionMessage(accepted ? "Transfert accepté. Les étapes suivantes sont maintenant disponibles." : "Offre refusée. Le système recherche automatiquement le coursier disponible suivant.");
    await refresh();
  }

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  useEffect(() => {
    let disposed = false;
    let refreshInFlight = false;
    async function refreshDispatchState() {
      if (refreshInFlight || document.visibilityState !== "visible") return;
      refreshInFlight = true;
      try {
        if (tab === "active") {
          const [missionsResult, offersResult, transfersResult] = await Promise.allSettled([
            withCourierDataTimeout(listCourierMissions(userId)),
            withCourierDataTimeout(listCourierDispatchOffers()),
            withCourierDataTimeout(listCourierDeliveryTransfers()),
          ]);
          if (disposed) return;
          if (missionsResult.status === "fulfilled") {
            setActive(missionsResult.value);
            setRefreshError(null);
          } else {
            console.warn("Courier missions refresh failed", missionsResult.reason);
          }
          if (offersResult.status === "fulfilled") setOffers(offersResult.value);
          else console.warn("Courier dispatch offers refresh failed", offersResult.reason);
          if (transfersResult.status === "fulfilled") setTransfers(transfersResult.value);
          else console.warn("Courier transfer refresh failed", transfersResult.reason);
        } else if (tab === "history") {
          const [nextOffers, nextTransfers] = await Promise.all([
            withCourierDataTimeout(listCourierDispatchOffers()),
            withCourierDataTimeout(listCourierDeliveryTransfers()),
          ]);
          if (!disposed) {
            setOffers(nextOffers);
            setTransfers(nextTransfers);
          }
        } else {
          const nextOffers = await withCourierDataTimeout(listCourierDispatchOffers());
          if (!disposed) setOffers(nextOffers);
        }
      } catch (cause) {
        console.warn("Courier dispatch refresh failed", cause);
      } finally {
        refreshInFlight = false;
      }
    }
    const interval = window.setInterval(() => { void refreshDispatchState(); }, 10000);
    const channel = supabase
      .channel(`courier-dispatch-${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "delivery_dispatch_offers", filter: `courier_id=eq.${userId}` }, () => { void refreshDispatchState(); })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "deliveries", filter: `courier_id=eq.${userId}` }, () => { void refreshDispatchState(); })
      .subscribe();
    const onResume = () => { if (document.visibilityState === "visible") void refreshDispatchState(); };
    document.addEventListener("visibilitychange", onResume);
    window.addEventListener("focus", onResume);
    window.addEventListener("pageshow", onResume);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onResume);
      window.removeEventListener("focus", onResume);
      window.removeEventListener("pageshow", onResume);
      void supabase.removeChannel(channel);
    };
  }, [tab, userId]);

  const focusedOffer = offers.find((offer) => offer.id === selectedOfferId && Date.parse(offer.expires_at) > Date.parse(offer.server_now))
    ?? offers.find((offer) => Date.parse(offer.expires_at) > Date.parse(offer.server_now))
    ?? null;
  const focusedOfferId = focusedOffer?.id ?? null;
  const focusedOfferExpiresAt = focusedOffer?.expires_at ?? null;
  const focusedOfferServerNow = focusedOffer?.server_now ?? null;

  useEffect(() => {
    if (!focusedOfferId || !focusedOfferExpiresAt || !focusedOfferServerNow) return;
    let expirationRefreshStarted = false;
    const updateCountdown = () => {
      const serverNow = Date.parse(focusedOfferServerNow);
      const clockOffset = Number.isFinite(serverNow) ? serverNow - Date.now() : 0;
      const remaining = Math.max(0, Math.ceil((Date.parse(focusedOfferExpiresAt) - (Date.now() + clockOffset)) / 1000));
      setSecondsRemaining(remaining);
      if (remaining === 0 && !expirationRefreshStarted) {
        expirationRefreshStarted = true;
        window.setTimeout(() => { void listCourierDispatchOffers().then(setOffers); }, 250);
      }
    };
    updateCountdown();
    const timer = window.setInterval(updateCountdown, 1000);
    return () => window.clearInterval(timer);
  }, [focusedOfferId, focusedOfferExpiresAt, focusedOfferServerNow]);

  const activeDelivery = active.find((delivery) =>
    ["assigned", "accepted", "picked_up", "in_progress"].includes(delivery.status),
  );
  const activeDeliveryIdRef = useRef<string | null>(null);
  const isAvailableRef = useRef(isAvailable);

  useEffect(() => {
    activeDeliveryIdRef.current = activeDelivery?.id ?? null;
    isAvailableRef.current = isAvailable;
  }, [activeDelivery?.id, isAvailable]);

  useEffect(() => {
    if (!isOnline) return undefined;

    const tracker = startCourierPresenceTracking({
      isAvailable: isAvailableRef.current,
      getIsAvailable: () => isAvailableRef.current,
      getDeliveryId: () => activeDeliveryIdRef.current,
      onPosition: () => setPresenceMessage("Position GPS synchronisée."),
      onConfirmedOnline: () => {
        setPresenceConfirmed(true);
        writeCourierOnlineIntent(userId, true);
      },
      onRejectedOnline: (error) => {
        presenceIntentVersionRef.current += 1;
        explicitPresenceIntentRef.current = false;
        setPresenceConfirmed(false);
        setIsOnline(false);
        setIsAvailable(false);
        writeCourierOnlineIntent(userId, false);
        void setCourierOffline();
        setPresenceMessage(error.message);
      },
      onError: (error) => {
        setPresenceMessage(error.message);
        // L’interface reste en attente et le tracker réessaie; seul un
        // heartbeat accepté par le serveur confirme réellement l’état en ligne.
      },
    });

    // La navigation entre onglets et le remount après actualisation ne signifient pas « hors ligne ».
    return () => tracker.stop();
  }, [isOnline, userId]);

  useEffect(() => {
    if (!isNativeAndroid()) return undefined;
    if (!isOnline) {
      void stopNativeCourierLocation();
      return undefined;
    }
    let cancelled = false;
    void startNativeCourierLocation(isAvailableRef.current, activeDeliveryIdRef.current).then(() => {
      if (cancelled) void stopNativeCourierLocation();
      else setPresenceMessage("Service GPS Android actif : la position est partagée en arrière-plan avec une notification visible.");
    }).catch((error: unknown) => {
      if (!cancelled) setPresenceMessage(error instanceof Error
        ? `${error.message} Le suivi GPS peut être limité lorsque Partners est fermé.`
        : "Le service GPS Android n’a pas pu démarrer. Vérifiez les autorisations puis réessayez.");
    });
    return () => {
      cancelled = true;
      void stopNativeCourierLocation();
    };
  }, [isOnline, userId]);

  useEffect(() => {
    if (isNativeAndroid() && isOnline) {
      void updateNativeCourierLocation(isAvailable, activeDelivery?.id ?? null).catch((error: unknown) => {
        console.warn("Mise à jour du service GPS natif indisponible", error);
      });
    }
  }, [isOnline, isAvailable, activeDelivery?.id]);

  useEffect(() => {
    let cancelled = false;
    const activeDeliveryId = activeDelivery?.id;
    if (!activeDeliveryId) return () => { cancelled = true; };
    void getCourierDeliveryConfirmationQr(activeDeliveryId).then((result) => {
      if (cancelled) return;
      setConfirmationQr(result.payload);
      setConfirmationQrError(result.error ?? (result.payload ? null : "Le code QR n’a pas pu être généré pour cette mission."));
    });
    return () => { cancelled = true; };
  }, [activeDelivery?.id, confirmationQrRetry]);

  function toggleOnline() {
    presenceIntentVersionRef.current += 1;
    explicitPresenceIntentRef.current = !isOnline;
    setPresenceMessage(null);
    if (isOnline) {
      writeCourierOnlineIntent(userId, false);
      writeCourierAvailabilityIntent(userId, false);
      setIsOnline(false);
      setPresenceConfirmed(false);
      setIsAvailable(false);
      void setCourierOffline();
      setPresenceMessage("Vous êtes hors ligne. Votre position n'est plus transmise.");
      return;
    }
    writeCourierOnlineIntent(userId, true);
    setIsOnline(true);
    setPresenceConfirmed(false);
    setIsAvailable(!activeDelivery);
    writeCourierAvailabilityIntent(userId, !activeDelivery);
    setPresenceMessage("Autorisez la géolocalisation pour passer en ligne.");
    if (isWebPushSupported()) {
      void enableWebPush(userId, "professional").catch((error: unknown) => {
        setPresenceMessage(error instanceof Error ? `${error.message} Vous resterez visible dans l'application.` : "Activez les notifications pour recevoir les courses sur ce téléphone.");
      });
    }
  }

  function openGoogleMaps(delivery?: Delivery) {
    const destination = delivery ? deliveryDestination(delivery) : null;
    const url = destination
      ? `https://www.google.com/maps/dir/?api=1&destination=${destination.latitude},${destination.longitude}&travelmode=driving`
      : "https://www.google.com/maps";
    window.open(url, "_blank", "noopener,noreferrer");
  }

  async function answerDispatchOffer(kind: "accept" | "reject" | "suspect", reason?: string) {
    const offer = focusedOffer;
    if (!offer || busyOfferId) return;
    setBusyOfferId(offer.id);
    setMissionMessage(null);
    const transferId = offer.transfer_id ?? (offer.offer_source === "transfer" ? offer.id : null);
    const result = transferId
      ? kind === "accept"
        ? await acceptDeliveryTransfer(transferId)
        : await declineDeliveryTransfer(transferId, reason?.trim() || (kind === "suspect" ? "Colis signalé comme suspect" : "Refus sans motif précisé"))
      : kind === "suspect"
        ? await reportSuspiciousDispatchOffer(offer.id, reason)
        : await respondToDispatchOffer(offer.id, kind === "accept", reason);
    setBusyOfferId(null);
    if (!result.success) {
      setMissionMessage(result.error?.includes("courier_already_has_active_delivery")
        ? "Acceptation refusée : une autre course est déjà en cours sur votre compte."
        : result.error?.includes("dispatch_offer_unavailable")
          ? "Cette proposition a expiré ou n’est plus disponible. L’état a été actualisé."
          : "La réponse n’a pas été enregistrée. Vérifiez votre connexion puis réessayez.");
      await refresh();
      return;
    }
    setOffers((current) => current.filter((candidate) => candidate.id !== offer.id));
    setSelectedOfferId(null);
    setMissionMessage(kind === "accept"
      ? transferId ? "Transfert accepté. Consultez Mes missions ; si le colis est déjà récupéré, confirmez la remise par QR." : "Mission acceptée. Les détails sont disponibles dans Mes missions."
      : kind === "suspect"
        ? "Refus enregistré et incident colis suspect transmis à l’administration."
        : transferId ? "Offre de transfert refusée ; le système la propose automatiquement au coursier disponible suivant." : "Refus enregistré. La commande du client reste active et peut être reproposée.");
    await refresh();
  }

  async function toggleAvailability() {
    if (activeDelivery) return;
    const next = !isAvailable;
    setIsAvailable(next);
    writeCourierAvailabilityIntent(userId, next);
    setPresenceMessage(next ? "Synchronisation de votre disponibilité et recherche des courses en attente…" : "Vous restez en ligne, mais vous ne recevrez plus de nouvelle proposition.");
    const result = await syncCourierPresenceNow(next);
    if (!result.ok) {
      setIsAvailable(false);
      writeCourierAvailabilityIntent(userId, false);
      setPresenceMessage(result.error?.message ?? "La disponibilité n’a pas pu être confirmée par le serveur.");
      return;
    }
    setPresenceConfirmed(true);
    setPresenceMessage(next ? "Vous êtes disponible. Les courses en attente sont recherchées automatiquement." : "Vous êtes en ligne, mais indisponible pour de nouvelles courses.");
  }

  async function handleAdvance(delivery: Delivery) {
    const next = NEXT_STATUS[delivery.status];
    if (!next) return;
    setMissionMessage(null);
    setBusyDeliveryId(delivery.id);
    if (next === "accepted") {
      const result = await acceptAssignedDelivery(delivery.id);
      setBusyDeliveryId(null);
      if (!result.success) {
        const message = result.error?.includes("delivery_not_accessible")
          ? "Cette mission n'est plus assignée à votre compte. Actualisez la page."
          : result.error?.includes("courier_already_has_active_delivery")
            ? "Acceptation refusée : une autre course est déjà en cours sur votre compte."
          : result.error?.includes("delivery_transition_not_allowed")
            ? "Cette mission a déjà changé d'état. Actualisez la page."
            : "L'acceptation a échoué. Vérifiez votre connexion puis réessayez.";
        setMissionMessage(message);
        return;
      }
    } else {
      const result = await updateDeliveryStatus(delivery.id, next);
      setBusyDeliveryId(null);
      if (!result.success) {
        const error = result.error ?? "delivery_transition_failed";
        setMissionMessage(error.includes("delivery_not_accessible")
          ? "Cette mission n’est plus accessible à votre compte. Actualisez la page."
          : error.includes("delivery_transition_not_allowed")
            ? "La mission a déjà changé d’état. Actualisez la page."
            : "La mise à jour de la mission a échoué. Vérifiez votre connexion puis réessayez.");
        return;
      }
    }
    await refresh();
  }

  return (
    <div className="ac-professional-dashboard ac-professional-dashboard--courier">
      <h1 className="ac-page-title">Espace coursier</h1>
      <p className="ac-page-subtitle">Vos missions assignées par Alliance Colis.</p>

      {focusedOffer && (
        <CourierDispatchOfferScreen
          key={focusedOffer.id}
          offer={focusedOffer}
          secondsRemaining={secondsRemaining}
          busy={busyOfferId === focusedOffer.id}
          onAccept={() => { void answerDispatchOffer("accept"); }}
          onReject={(reason) => { void answerDispatchOffer("reject", reason); }}
          onReportSuspicious={(reason) => { void answerDispatchOffer("suspect", reason); }}
          onMuteAlert={() => { void stopNativeAlert("dispatch_offer", focusedOffer.id); }}
        />
      )}

      <div className="ac-card ac-card--pad ac-mb-8">
        <div className="ac-flex ac-justify-between ac-items-center ac-gap-8" style={{ flexWrap: "wrap" }}>
          <div>
            <strong>{isOnline && presenceConfirmed ? "Vous êtes en ligne" : isOnline ? "Connexion GPS en cours…" : "Vous êtes hors ligne"}</strong>
            <p className="ac-text-sm">
              {isOnline
                ? "Votre position est transmise pendant votre disponibilité ou mission."
                : "Passez en ligne pour signaler votre présence et partager votre position."}
            </p>
          </div>
          <div className="ac-flex ac-gap-8">
            <button className={`ac-btn ac-btn--sm ${isOnline && presenceConfirmed ? "ac-btn--primary" : "ac-btn--outline"}`} type="button" onClick={toggleOnline}>
              {isOnline ? presenceConfirmed ? "En ligne" : "Annuler la connexion" : "Hors ligne"}
            </button>
            {isOnline && presenceConfirmed && (
                <button className={`ac-btn ac-btn--sm ${isAvailable && !activeDelivery ? "ac-btn--dark" : "ac-btn--outline"}`} type="button" disabled={Boolean(activeDelivery)} onClick={() => void toggleAvailability()}>
                {activeDelivery ? "Indisponible (mission en cours)" : isAvailable ? "Disponible" : "Indisponible"}
              </button>
            )}
          </div>
        </div>
      {presenceMessage && <p className="ac-text-sm ac-mt-8" role="status">{presenceMessage}</p>}
      {missionMessage && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert">{missionMessage}</div>}
        {!isOnline && (
          <div className="ac-alert ac-alert--info ac-mt-8">
            <strong>Autorisation de position :</strong> appuyez sur « En ligne », puis choisissez « Autoriser » dans la demande du navigateur. Si la permission a été refusée, ouvrez les paramètres du site dans Chrome et autorisez la localisation, puis vérifiez Google Maps.
            <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8">
              <button className="ac-btn ac-btn--primary ac-btn--sm" type="button" onClick={toggleOnline}>Autoriser ma position</button>
              <button className="ac-btn ac-btn--outline ac-btn--sm" type="button" onClick={() => openGoogleMaps()}>Ouvrir Google Maps ↗</button>
            </div>
          </div>
        )}
      </div>

      <div className="ac-tabs">
        <button className={`ac-tab ${tab === "active" ? "active" : ""}`} onClick={() => selectTab("active")}>Mes missions</button>
        <button className={`ac-tab ${tab === "history" ? "active" : ""}`} onClick={() => selectTab("history")}>Historique</button>
        <button className={`ac-tab ${tab === "wallet" ? "active" : ""}`} onClick={() => selectTab("wallet")}>Portefeuille</button>
      </div>

      {loading && <div className="ac-skeleton" style={{ height: 160 }} />}
      {!loading && refreshError && (
        <p className="ac-text-sm ac-mt-8" role="status">{refreshError}</p>
      )}

      {!loading && tab === "active" && (
        <div className="ac-list">
          {transfers.filter((transfer) => transfer.replacement_courier_id === userId && ["awaiting_acceptance", "designated_waiting_handoff"].includes(transfer.status)).map((transfer) => (
            <div key={transfer.id} className="ac-card ac-card--pad ac-mb-8" style={{ borderColor: "rgba(30,158,99,0.35)" }}>
              <strong>Transfert de course à votre nom</strong>
              <p className="ac-text-sm ac-mt-8">Statut : {transfer.status === "awaiting_acceptance" ? "acceptation requise" : "remise QR requise"} · Course {transfer.delivery_mode ?? "externe"}</p>
              <div className="ac-card ac-card--soft ac-mt-8" style={{ padding: 12 }}>
                <p className="ac-text-sm"><strong>Collecte :</strong> {transfer.pickup_address ?? "Non renseignée"}</p>
                <p className="ac-text-sm ac-mt-8"><strong>Livraison :</strong> {transfer.delivery_address ?? "Non renseignée"}</p>
                <p className="ac-text-sm ac-mt-8"><strong>Vers le sortant :</strong> {transfer.distance_to_outgoing_km != null ? `${transfer.distance_to_outgoing_km} km` : "GPS indisponible"} · <strong>Vers le client :</strong> {transfer.distance_to_client_km != null ? `${transfer.distance_to_client_km} km` : (transfer.route_distance_km != null ? `${transfer.route_distance_km} km` : "Non calculée")} · <strong>Frais :</strong> {formatFCFA(Number(transfer.delivery_fee ?? 0))}</p>
                {transfer.instructions && <p className="ac-text-sm ac-mt-8"><strong>Consignes :</strong> {transfer.instructions}</p>}
              </div>
              <div className="ac-card ac-card--soft ac-mt-8" style={{ padding: 12 }}>
                <strong>Coursier sortant</strong>
                <p className="ac-text-sm ac-mt-8">{transfer.current_courier_name ?? "Identité non disponible"}{transfer.current_courier_phone ? ` · ${transfer.current_courier_phone}` : ""}</p>
                {transfer.current_courier_phone && <a className="ac-btn ac-btn--outline ac-mt-8" href={`tel:${transfer.current_courier_phone}`}>☎ Appeler le coursier sortant</a>}
              </div>
              {transfer.status === "awaiting_acceptance" && !offers.some((offer) => offer.transfer_id === transfer.id) && <div className="ac-flex ac-gap-8 ac-flex-wrap ac-mt-8"><p className="ac-text-sm">L’offre apparaît normalement dans l’écran de nouvelle mission. Si elle est absente, vous pouvez répondre ici.</p><button type="button" className="ac-btn ac-btn--primary" disabled={transferBusy} onClick={() => void decideIncomingTransfer(transfer, true)}>Accepter le transfert</button><button type="button" className="ac-btn ac-btn--outline" disabled={transferBusy} onClick={() => void decideIncomingTransfer(transfer, false)}>Refuser</button></div>}
              {transfer.status === "designated_waiting_handoff" && <DeliveryTransferQr transferId={transfer.id} mode="incoming" onChanged={refresh} />}
            </div>
          ))}
          {active.length === 0 && !refreshError && (
            <div className="ac-empty">
              <img className="ac-visual-kit ac-visual-kit--empty" src={brandVisuals.courierMarketing} alt="Illustration de l’espace coursier Alliance Colis" loading="lazy" decoding="async" />
              <div className="ac-empty__title">Aucune mission pour le moment</div>
              <div className="ac-empty__text">L'administrateur vous assigne une mission dès qu'une commande est prête.</div>
            </div>
          )}
          {active.map((d) => (
            <div key={d.id} className="ac-card ac-card--pad">
              <div className="ac-flex ac-justify-between ac-mb-8">
                <span className="ac-row__title">{d.order_id ? `Commande #${d.order_id.slice(0, 8).toUpperCase()}` : `Course ${d.delivery_mode ?? "externe"}`}</span>
                <span className="ac-badge ac-badge--brand">{DELIVERY_STATUS_LABELS[d.status]}</span>
              </div>
              <div className="ac-card ac-card--soft ac-mb-8" style={{ padding: 12 }}>
                <p className="ac-text-sm"><strong>{d.status === "accepted" ? "Étape 1 — Récupération au point A" : d.status === "picked_up" || d.status === "in_progress" ? "Étape 2 — Livraison vers le point B" : "Mission assignée"}</strong></p>
                <p className="ac-text-sm ac-mt-8"><strong>Point A · Collecte :</strong> {d.pickup_address}</p>
                <p className="ac-text-sm ac-mt-8"><strong>Point B · Livraison :</strong> {d.delivery_address}</p>
              </div>
              <div className="ac-card ac-card--soft ac-mb-8" style={{ padding: 12, borderColor: "rgba(10,86,168,0.25)" }}>
                {d.delivery_mode !== "L1" && (
                  <>
                    <p className="ac-text-sm"><strong>Contact à appeler au point de collecte</strong></p>
                    {pickupContactPhone(d) ? (
                      <a className="ac-btn ac-btn--outline ac-mt-8" href={`tel:${pickupContactPhone(d)}`}>
                        ☎ Appeler le contact de collecte · {pickupContactPhone(d)}
                      </a>
                    ) : (
                      <p className="ac-text-sm ac-mt-8">Aucun contact de collecte n’a été renseigné pour cette mission.</p>
                    )}
                  </>
                )}
                <p className="ac-text-sm" style={{ marginTop: d.delivery_mode !== "L1" ? 12 : 0 }}><strong>Contact à appeler pour remettre le colis</strong></p>
                {deliveryContactPhone(d) ? (
                  <a className="ac-btn ac-btn--outline ac-mt-8" href={`tel:${deliveryContactPhone(d)}`}>
                    ☎ Appeler le destinataire · {deliveryContactPhone(d)}
                  </a>
                ) : (
                  <p className="ac-text-sm ac-mt-8">Aucun numéro de destinataire n’a été renseigné pour cette mission. Contactez l’administration avant de vous déplacer.</p>
                )}
              </div>
              <p className="ac-text-sm ac-mb-8">Frais de livraison : {formatFCFA(d.delivery_fee)}</p>
              {d.status === "waiting" && <div className="ac-alert ac-alert--info ac-mb-8">Cette course est en attente de dispatch. Le système recherche automatiquement un coursier disponible.</div>}
              {NEXT_STATUS[d.status] && (
                <button className="ac-btn ac-btn--dark" disabled={busyDeliveryId === d.id} onClick={() => void handleAdvance(d)}>{busyDeliveryId === d.id ? "Traitement…" : NEXT_LABEL[d.status]}</button>
              )}
              {d.courier_id === userId && ["assigned", "accepted", "picked_up", "in_progress"].includes(d.status) && (
                <>
                  {transferFormDeliveryId === d.id ? (
                    <div className="ac-card ac-card--soft ac-mt-8" style={{ borderColor: "rgba(220,120,20,0.35)" }}>
                      <strong>Demander un transfert de course</strong>
                      <p className="ac-text-sm ac-mt-8">Le système propose automatiquement la course au coursier disponible le plus proche. En cas de refus ou après 180 secondes sans réponse, l’offre passe au suivant. L’administration supervise et peut reprendre un cas bloqué.</p>
                      <select className="ac-select ac-mt-8" value={transferReason} onChange={(event) => setTransferReason(event.target.value as DeliveryTransferReason)}>
                        <option value="motorcycle_breakdown">Panne de moto</option><option value="car_breakdown">Panne de voiture</option><option value="accident">Accident</option><option value="health_issue">Problème de santé</option><option value="flat_tire">Pneu crevé</option><option value="mechanical_issue">Problème mécanique</option><option value="dead_battery">Batterie déchargée</option><option value="out_of_fuel">Manque de carburant</option><option value="urgent_unavailability">Indisponibilité urgente</option><option value="major_delay">Retard important</option><option value="courier_unreachable">Coursier injoignable</option><option value="inaccessible_area">Zone inaccessible</option><option value="security_issue">Problème de sécurité</option><option value="unsuitable_vehicle">Véhicule inadapté</option><option value="other">Autre motif</option>
                      </select>
                      <textarea className="ac-input ac-mt-8" rows={3} value={transferDescription} onChange={(event) => setTransferDescription(event.target.value)} placeholder="Description complémentaire (obligatoire pour Autre)" />
                      <div className="ac-flex ac-gap-8 ac-mt-8"><button type="button" className="ac-btn ac-btn--primary" disabled={transferBusy} onClick={() => void submitTransferRequest()}>{transferBusy ? "Envoi…" : "Envoyer la demande"}</button><button type="button" className="ac-btn ac-btn--outline" disabled={transferBusy} onClick={() => setTransferFormDeliveryId(null)}>Annuler</button></div>
                    </div>
                  ) : <button type="button" className="ac-btn ac-btn--outline ac-mt-8" onClick={() => setTransferFormDeliveryId(d.id)}>Demander un transfert de course</button>}
                </>
              )}
              {(d.status === "picked_up" || d.status === "in_progress") && (
                <div className="ac-mt-8">
                  {deliveryDestination(d) ? (
                    <button type="button" className="ac-btn ac-btn--outline" onClick={() => openGoogleMaps(d)}>
                      Ouvrir l’itinéraire Google Maps ↗
                    </button>
                  ) : (
                    <div className="ac-alert ac-alert--danger" role="alert">Les coordonnées GPS du point B ne sont pas disponibles pour cette mission.</div>
                  )}
                </div>
              )}
              {d.status === "in_progress" && <p className="ac-alert ac-alert--info ac-mt-8">Le coursier ne clôture pas la livraison. Seul le client confirme la réception depuis son espace.</p>}
              {confirmationQr?.delivery_id === d.id && <DeliveryConfirmationQr delivery={d} payload={confirmationQr} />}
              {transfers.filter((transfer) => transfer.delivery_id === d.id && transfer.current_courier_id === userId && transfer.status === "designated_waiting_handoff").map((transfer) => <DeliveryTransferQr key={transfer.id} transferId={transfer.id} mode="outgoing" onChanged={refresh} />)}
              {d.id === activeDelivery?.id && confirmationQrError && <div className="ac-alert ac-alert--danger ac-mt-8" role="alert"><strong>Code QR indisponible.</strong><p className="ac-text-sm ac-mt-8">{confirmationQrError}</p><button type="button" className="ac-btn ac-btn--outline ac-btn--sm ac-mt-8" onClick={() => setConfirmationQrRetry((value) => value + 1)}>Réessayer</button></div>}
              {d.id === activeDelivery?.id && <CourierLiveRoute delivery={d} />}
            </div>
          ))}
        </div>
      )}

      {!loading && tab === "history" && (
        <div className="ac-list">
          {history.length === 0 && <div className="ac-empty"><div className="ac-empty__icon">📜</div><div className="ac-empty__title">Aucun historique</div></div>}
          {history.map((d) => {
            const expanded = expandedHistoryId === d.id;
            const resolvedTransfer = transfers.find((transfer) => transfer.delivery_id === d.id && transfer.replacement_courier_id === userId && transfer.status === "completed");
            return (
              <div key={d.id} className={`ac-history-item${expanded ? " is-expanded" : ""}`}>
                <button
                  type="button"
                  className="ac-history-item__toggle"
                  aria-expanded={expanded}
                  aria-controls={`delivery-history-${d.id}`}
                  onClick={() => setExpandedHistoryId(expanded ? null : d.id)}
                >
                  <span className="ac-row__main">
                    <span className="ac-row__title">{d.order_id ? `Commande #${d.order_id.slice(0, 8).toUpperCase()}` : `Course ${d.delivery_mode ?? "externe"}`}</span>
                    <span className="ac-row__meta">{d.delivered_at ? formatDateShort(d.delivered_at) : ""}</span>
                  </span>
                  <span className="ac-history-item__summary">
                    <span className="ac-badge ac-badge--neutral">{DELIVERY_STATUS_LABELS[d.status]}</span>
                    {resolvedTransfer && <span className="ac-badge ac-badge--success">SITUATION RÉSOLUE</span>}
                    <span className="ac-history-item__chevron" aria-hidden="true">{expanded ? "⌃" : "⌄"}</span>
                  </span>
                </button>
                {expanded && <div id={`delivery-history-${d.id}`} className="ac-history-item__details">
                  <div className="ac-detail-grid">
                    <div><span className="ac-detail-label">Départ</span><strong>{d.pickup_address}</strong></div>
                    <div><span className="ac-detail-label">Destination</span><strong>{d.delivery_address}</strong></div>
                    <div><span className="ac-detail-label">Distance</span><strong>{d.route_distance_km != null ? `${d.route_distance_km.toFixed(1)} km` : "Non calculée"}</strong></div>
                    <div><span className="ac-detail-label">Frais de livraison</span><strong>{formatFCFA(d.delivery_fee)}</strong></div>
                    <div><span className="ac-detail-label">Votre rémunération</span><strong>{d.courier_amount != null ? formatFCFA(d.courier_amount) : "Non renseignée"}</strong></div>
                    <div><span className="ac-detail-label">Terminée le</span><strong>{d.delivered_at ? formatDateShort(d.delivered_at) : "Non renseignée"}</strong></div>
                  </div>
                </div>}
              </div>
            );
          })}
        </div>
      )}

      {!loading && tab === "wallet" && <WalletPanel wallet={wallet} transactions={transactions} loading={walletLoading} error={walletError} onRetry={() => void refreshWallet()} />}
    </div>
  );
}
