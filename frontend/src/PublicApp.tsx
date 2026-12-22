import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapacitorApp } from "@capacitor/app";
import useAuth from "./hooks/useAuth";
import useProfile from "./hooks/useProfile";
import useReferralProgramStatus from "./hooks/useReferralProgramStatus";
import { getCart } from "./services/cartService";
import { getKycOverview, type KycOverview } from "./services/kycService";
import AuthGate from "./components/auth/AuthGate";
import HamburgerMenu from "./components/layout/HamburgerMenu";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import NotificationBell from "./components/layout/NotificationBell";
import RoleRouter from "./components/layout/RoleRouter";
import InstallBanner from "./components/layout/InstallBanner";
import Footer from "./components/layout/Footer";
import CustomerSupport from "./components/customer/CustomerSupport";
import { NATIVE_NOTIFICATION_REFRESH_EVENT } from "./services/mobileUpdatePushService";
import ReferralPanel from "./components/customer/ReferralPanel";
import { TERMS_SECTIONS, PRIVACY_SECTIONS } from "./lib/legalContent";
import { navigateWithParams, subscribeToNavigation } from "./lib/navigation";
import type { KycTarget, TabType } from "./types";
import { getPrimaryRole } from "./types";
import logo from "./assets/logo.webp";

const KycScreen = lazy(() => import("./components/kyc/KycScreen"));
const Marketplace = lazy(() => import("./components/customer/Marketplace"));
const PaymentReturn = lazy(() => import("./components/customer/PaymentReturn"));
const DigitalPaymentReturn = lazy(() => import("./components/customer/DigitalPaymentReturn"));
const LegalPage = lazy(() => import("./components/legal/LegalPage"));
const PublicLanding = lazy(() => import("./components/public/PublicLanding"));
const PublicMarketplaceView = lazy(() => import("./components/public/PublicLanding").then((module) => ({ default: module.PublicMarketplaceView })));
const PartnersLanding = lazy(() => import("./components/public/PartnersLanding"));
const PublicShopPage = lazy(() => import("./components/customer/PublicShopPage"));
const PublicProductSharePage = lazy(() => import("./components/customer/PublicProductSharePage"));
const PublicOrderSharePage = lazy(() => import("./components/customer/PublicOrderSharePage"));

function DeferredScreen({ label = "Chargement…" }: { label?: string }) {
  return <div className="ac-card ac-card--pad ac-text-center" role="status" aria-live="polite"><div className="ac-skeleton" style={{ height: 120 }} /><p className="ac-text-sm ac-mt-8">{label}</p></div>;
}

const TABS: { id: TabType; label: string; icon: string }[] = [
  { id: "home", label: "Accueil", icon: "🏠" },
  { id: "market", label: "Marketplace", icon: "🛍️" },
  { id: "cart", label: "Panier", icon: "🛒" },
  { id: "tracking", label: "Suivi", icon: "📦" },
  { id: "delivery", label: "Course", icon: "↗" },
];
const TABBAR_TABS = TABS.filter((tab) => tab.id !== "cart");
const CUSTOMER_TABS = new Set<TabType>(["home", "market", "digital_market", "cart", "tracking", "delivery"]);
function readPublicNavigation() {
  const params = new URLSearchParams(window.location.search);
  const requestedTab = params.get("tab") as TabType | null;
  const tab = requestedTab && CUSTOMER_TABS.has(requestedTab) ? requestedTab : "home";
  return {
    tab,
    workspace: params.get("workspace") === "professional" ? "professional" as const : "customer" as const,
    trackingOrderId: params.get("order_id") ?? undefined,
    marketSearch: params.get("q") ?? "",
    marketShopId: params.get("shop_id") ?? undefined,
    section: params.get("section") ?? undefined,
    kycTarget: params.get("kyc_target") === "seller" || params.get("kyc_target") === "courier"
      ? params.get("kyc_target") as KycTarget
      : undefined,
  };
}

export default function PublicApp() {
  const configuredSurface = import.meta.env.VITE_APP_SURFACE;
  const appSurface: "all" | "client" | "pro" = configuredSurface === "client" || configuredSurface === "pro" ? configuredSurface : "all";
  const invalidNativeSurface = Capacitor.isNativePlatform() && configuredSurface !== "client" && configuredSurface !== "pro";
  const { user, initializing, logout } = useAuth();
  const { profile, loading: profileLoading, errorKind: profileErrorKind, refresh: refreshProfile } = useProfile(user?.id);
  const userId = user?.id;
  const referralProgramActive = useReferralProgramStatus();
  const referralEligible = Boolean(referralProgramActive && profile?.is_active && profile.roles.some((role) => role === "customer" || role === "seller" || role === "courier"));

  const initialNavigation = readPublicNavigation();
  const [tab, setTab] = useState<TabType>(initialNavigation.tab);
  const [trackingOrderId, setTrackingOrderId] = useState<string | undefined>(initialNavigation.trackingOrderId);
  const [marketSearch, setMarketSearch] = useState(initialNavigation.marketSearch);
  const [marketShopId, setMarketShopId] = useState<string | undefined>(initialNavigation.marketShopId);
  const [workspace, setWorkspace] = useState<"customer" | "professional">(appSurface === "pro" ? "professional" : appSurface === "client" ? "customer" : initialNavigation.workspace);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [legalView, setLegalView] = useState<"terms" | "privacy" | null>(null);
  const [kycTarget, setKycTarget] = useState<KycTarget | null>(appSurface === "pro" ? initialNavigation.kycTarget ?? null : null);
  const [kycReturnWorkspace, setKycReturnWorkspace] = useState<"customer" | "professional">(initialNavigation.workspace);
  const [kycOverview, setKycOverview] = useState<KycOverview | null>(null);
  const lockedKycTarget: KycTarget | null = kycOverview?.seller?.submitted_at
    ? "seller"
    : kycOverview?.courier?.submitted_at
      ? "courier"
      : null;
  const [showAuth, setShowAuth] = useState(false);
  const [section, setSection] = useState<string | undefined>(initialNavigation.section);
  const [referralCode] = useState(() => new URLSearchParams(window.location.search).get("ref") ?? "");

  useEffect(() => {
    if (appSurface !== "pro" || !profile?.roles.includes("courier") || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      () => undefined,
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }, [appSurface, profile?.roles]);

  const params = new URLSearchParams(window.location.search);
  const isPaymentReturn = params.has("payment_return");
  const isPaymentCancelled = params.has("payment_cancelled");
  const isDigitalPaymentReturn = params.has("digital_payment_return");
  const isDigitalPaymentCancelled = params.has("digital_payment_cancelled");
  const isPasswordResetRoute = window.location.pathname.replace(/\/$/, "") === "/reset-password";
  const productShareMatch = window.location.pathname.match(/^\/produit\/([a-f0-9]{24})\/?$/i);
  const productShareId = productShareMatch?.[1]?.toLowerCase();
  const orderShareMatch = window.location.pathname.match(/^\/commande-partagee\/((?:[a-z0-9-]+--)?[a-f0-9]{12,64})\/?$/i);
  const orderShareToken = orderShareMatch?.[1]?.toLowerCase();
  const publicShopMatch = window.location.pathname.match(/^\/boutique\/([^/]+)\/?$/);
  let publicShopSlug: string | undefined;
  if (publicShopMatch) {
    try {
      publicShopSlug = decodeURIComponent(publicShopMatch[1]);
    } catch {
      publicShopSlug = publicShopMatch[1];
    }
  }
  useEffect(() => subscribeToNavigation(() => {
    const next = readPublicNavigation();
    setTab(next.tab);
    setWorkspace(appSurface === "pro" ? "professional" : appSurface === "client" ? "customer" : next.workspace);
    setTrackingOrderId(next.trackingOrderId);
    setMarketSearch(next.marketSearch);
    setMarketShopId(next.marketShopId);
    setSection(next.section);
    setKycTarget(appSurface === "pro" && next.section === "kyc" ? next.kycTarget ?? null : null);
  }), [appSurface]);

  useEffect(() => {
    if (user?.id) getCart(user.id).then((items) => setCartCount(items.length));
  }, [user?.id]);

  const refreshKycOverview = useCallback(async () => {
    if (!userId) {
      setKycOverview(null);
      return;
    }
    try {
      setKycOverview(await getKycOverview(userId));
    } catch (error) {
      console.error("refreshKycOverview:", error);
      setKycOverview(null);
    }
  }, [userId]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refreshKycOverview(); }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshKycOverview]);

  function refreshCart(count?: number) {
    if (typeof count === "number") {
      setCartCount(count);
      return;
    }
    if (user?.id) getCart(user.id).then((items) => setCartCount(items.length));
  }

  const refreshCurrentView = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await Promise.all([
        Promise.resolve(refreshProfile()),
        refreshKycOverview(),
        user?.id ? getCart(user.id).then((items) => setCartCount(items.length)) : Promise.resolve(),
      ]);
      window.dispatchEvent(new Event(NATIVE_NOTIFICATION_REFRESH_EVENT));
      window.dispatchEvent(new Event("alliance-colis:manual-refresh"));
    } catch (error) {
      console.error("manual_refresh_failed:", error);
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, refreshProfile, refreshKycOverview, user]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapacitorApp.addListener("backButton", ({ canGoBack }) => {
      if (menuOpen) { setMenuOpen(false); return; }
      if (section === "kyc" || kycTarget) {
        window.dispatchEvent(new Event("alliance-colis:kyc-back"));
        return;
      }
      if (section) { navigateWithParams({ section: undefined, kyc_target: undefined }); return; }
      if (workspace === "professional" && appSurface === "all") {
        navigateWithParams({ workspace: "customer", tab: "home", order_id: undefined });
        return;
      }
      if (tab !== "home") { navigateWithParams({ tab: "home", order_id: undefined, section: undefined }); return; }
      if (canGoBack) window.history.back();
      else void CapacitorApp.exitApp();
    }).then((listener) => {
      if (disposed) void listener.remove();
      else handle = listener;
    });
    return () => {
      disposed = true;
      if (handle) void handle.remove();
    };
  }, [appSurface, kycReturnWorkspace, kycTarget, menuOpen, section, tab, workspace]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let start: { x: number; y: number; atTop: boolean } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) { start = null; return; }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input,textarea,select,button,a,canvas,[contenteditable='true'],[data-no-pull-refresh='true'],.leaflet-container,.gm-style,.mapboxgl-map,.ac-drawer")) {
        start = null;
        return;
      }
      let atTop = window.scrollY <= 0;
      let scrollParent = target instanceof HTMLElement ? target : null;
      while (atTop && scrollParent && scrollParent !== document.body) {
        const style = window.getComputedStyle(scrollParent);
        if (/(auto|scroll)/.test(style.overflowY) && scrollParent.scrollHeight > scrollParent.clientHeight + 2 && scrollParent.scrollTop > 0) atTop = false;
        scrollParent = scrollParent.parentElement;
      }
      start = { x: event.touches[0].clientX, y: event.touches[0].clientY, atTop };
    };
    const onTouchEnd = (event: TouchEvent) => {
      if (!start || !start.atTop || !event.changedTouches.length) { start = null; return; }
      const touch = event.changedTouches[0];
      const deltaY = touch.clientY - start.y;
      const deltaX = Math.abs(touch.clientX - start.x);
      start = null;
      if (deltaY >= 88 && deltaX < 48 && window.scrollY <= 0) void refreshCurrentView();
    };
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, [refreshCurrentView]);

  function openReferral() {
    if (!referralEligible) return;
    navigateWithParams({ workspace: "customer", tab: "home", section: "referral", order_id: undefined });
    setSection("referral");
    setMenuOpen(false);
  }

  useEffect(() => {
    if (section !== "referral" || !profile) return;
    if (referralEligible) return;
    navigateWithParams({ workspace: "customer", section: undefined }, "replace");
  }, [profile, referralEligible, section]);

  function clearPaymentReturnParams() {
    navigateWithParams({ payment_return: undefined, payment_cancelled: undefined, order_id: undefined }, "replace");
  }

  function openKyc(target: KycTarget) {
    if (!user || appSurface !== "pro") return;
    if (!user.email_confirmed_at) {
      window.alert("Confirmez votre adresse email avant de commencer le parcours partenaire.");
      return;
    }
    setKycReturnWorkspace(workspace);
    // Écrire d’abord la destination dans l’URL; le composant KYC créera ensuite
    // (et seulement ensuite) un brouillon côté Supabase.
    navigateWithParams({ workspace: "professional", section: "kyc", kyc_target: target, tab: undefined });
    setWorkspace("professional");
    setSection("kyc");
    setKycTarget(target);
    setMenuOpen(false);
  }

  function closeKyc() {
    navigateWithParams({ workspace: kycReturnWorkspace, section: undefined, kyc_target: undefined }, "replace");
    setWorkspace(kycReturnWorkspace);
    setSection(undefined);
    setKycTarget(null);
  }

  function handleBecomeSeller() { openKyc("seller"); }
  function handleBecomeCourier() { openKyc("courier"); }
  async function handleLogout() {
    await logout();
    setShowAuth(false);
  }

  // Le lien Supabase de récupération doit toujours rester dans AuthGate,
  // même si Supabase a déjà restauré une session de récupération.
  if (invalidNativeSurface) return <NotFoundScreen onLogout={logout} />;
  if (isPasswordResetRoute) return <AuthGate />;

  if (orderShareToken) {
    if (showAuth && !user) return <AuthGate />;
    return <Suspense fallback={<DeferredScreen />}><PublicOrderSharePage
      key={orderShareToken}
      token={orderShareToken}
      userId={user?.id}
    /></Suspense>;
  }

  if (productShareId) {
    if (showAuth && !user) return <AuthGate />;
    return <Suspense fallback={<DeferredScreen />}><PublicProductSharePage
      key={productShareId}
      shareId={productShareId}
      userId={user?.id}
      onRequestAuth={() => setShowAuth(true)}
      onContinueShopping={() => navigateWithParams({ workspace: "customer", tab: "market", section: undefined, order_id: undefined })}
    /></Suspense>;
  }

  if (publicShopSlug) {
    if (showAuth) return <AuthGate />;
    return <Suspense fallback={<DeferredScreen />}><PublicShopPage slug={publicShopSlug} userId={user?.id} onRequestAuth={() => setShowAuth(true)} /></Suspense>;
  }

  // Un lien de parrainage est un parcours d'acquisition : il doit toujours
  // ouvrir l'inscription, avant le catalogue et avant toute session restaurée.
  if (referralCode.trim() && appSurface !== "pro" && referralProgramActive) return <AuthGate initialReferralCode={referralCode} />;

  if (appSurface === "pro" && initializing) return <DeferredScreen label="Vérification de votre session Partners…" />;
  if (appSurface === "pro" && !user) return showAuth ? <AuthGate /> : <Suspense fallback={<DeferredScreen />}><PartnersLanding onLogin={() => setShowAuth(true)} /></Suspense>;

  // Le catalogue public ne dépend pas de la session. Le rendre pendant la
  // restauration évite de laisser l’écran vide sans exposer de données privées.
  if (initializing || !user) {
    if (showAuth) return <AuthGate />;
    if (tab === "market") return <Suspense fallback={<DeferredScreen />}><PublicMarketplaceView shopId={marketShopId} onRequestAuth={() => setShowAuth(true)} onBack={() => navigateWithParams({ workspace: undefined, tab: undefined, section: undefined, q: undefined, shop_id: undefined }, "replace")} Marketplace={Marketplace} /></Suspense>;
    return <Suspense fallback={<DeferredScreen />}><PublicLanding onRequestAuth={() => setShowAuth(true)} onExploreMarketplace={() => navigateWithParams({ workspace: "customer", tab: "market", section: undefined })} /></Suspense>;
  }

  if (profile?.roles.includes("admin")) {
    return <NotFoundScreen onLogout={logout} />;
  }

  if (legalView === "terms") {
    return <Suspense fallback={<DeferredScreen />}><LegalPage title="Conditions d'utilisation" sections={TERMS_SECTIONS} onClose={() => setLegalView(null)} /></Suspense>;
  }
  if (legalView === "privacy") {
    return <Suspense fallback={<DeferredScreen />}><LegalPage title="Politique de confidentialité" sections={PRIVACY_SECTIONS} onClose={() => setLegalView(null)} /></Suspense>;
  }

  return (
    <div className={`ac-app ${workspace === "professional" ? "ac-professional-app" : "ac-customer-app"}`}>
      <header className="ac-header ac-header--public">
        <div className="ac-header__bar">
          <div className="ac-header__leading">
            <button
              className="ac-icon-btn ac-menu-trigger"
              onClick={() => setMenuOpen(true)}
              aria-label="Ouvrir le menu"
              aria-expanded={menuOpen}
              aria-controls="alliance-colis-menu"
            >
              <span aria-hidden="true"><i /><i /><i /></span>
            </button>
            <div className="ac-header__brand">
              <img src={logo} alt="Alliance Colis" width={28} height={28} />
              <span>Alliance Colis</span>
            </div>
          </div>
          <div className="ac-header__actions">
            <button
              className="ac-icon-btn ac-refresh-trigger"
              type="button"
              aria-label="Actualiser les données"
              title="Actualiser"
              disabled={refreshing}
              onClick={() => { void refreshCurrentView(); }}
            >
              {refreshing ? "…" : "↻"}
            </button>
            {workspace === "customer" && (
              <button
                className="ac-icon-btn ac-cart-trigger"
                type="button"
                aria-label={`Ouvrir le panier${cartCount ? `, ${cartCount} article${cartCount > 1 ? "s" : ""}` : ""}`}
                onClick={() => { navigateWithParams({ workspace: "customer", tab: "cart", section: undefined, order_id: undefined }); setWorkspace("customer"); setTab("cart"); }}
              >
                <span aria-hidden="true">🛒</span>
                {cartCount > 0 && <b>{cartCount > 9 ? "9+" : cartCount}</b>}
              </button>
            )}
            <NotificationBell userId={user.id} surface={workspace === "professional" ? "professional" : "customer"} />
          </div>
        </div>
        <div className="ac-diamond-strip" />
      </header>

      <div style={{ paddingTop: 14 }}>
        <InstallBanner />
      </div>

      {menuOpen && (
        <HamburgerMenu
          profile={profile}
          onClose={() => setMenuOpen(false)}
          onLogout={() => { void handleLogout(); }}
          onBecomeSeller={handleBecomeSeller}
          onBecomeCourier={handleBecomeCourier}
          onOpenCustomerSpace={() => { navigateWithParams({ workspace: "customer", tab: "home", section: undefined, order_id: undefined }); setMenuOpen(false); }}
          onOpenDigitalMarket={() => { navigateWithParams({ workspace: "customer", tab: "digital_market", section: undefined, order_id: undefined, q: undefined, shop_id: undefined }); setMenuOpen(false); }}
          onOpenProfessionalSpace={() => { navigateWithParams({ workspace: "professional", section: undefined }); setMenuOpen(false); }}
          kycOverview={kycOverview}
          onProfileUpdated={refreshProfile}
          onOpenTerms={() => { setMenuOpen(false); setLegalView("terms"); }}
          onOpenPrivacy={() => { setMenuOpen(false); setLegalView("privacy"); }}
          onOpenSupport={() => { setMenuOpen(false); navigateWithParams({ workspace: "customer", tab: "home", section: "support", order_id: undefined }); setSection("support"); }}
          onOpenReferral={openReferral}
          referralAvailable={referralEligible}
          appSurface={appSurface}
        />
      )}

      <main className="ac-main">
        {isDigitalPaymentReturn || isDigitalPaymentCancelled ? (
          <Suspense fallback={<DeferredScreen label="Vérification du paiement Digital…" />}><DigitalPaymentReturn
            digitalOrderId={params.get("digital_order_id") ?? undefined}
            cancelled={isDigitalPaymentCancelled}
            onDone={() => navigateWithParams({ digital_payment_return: undefined, digital_payment_cancelled: undefined, digital_order_id: undefined, workspace: "customer", tab: "digital_market", order_id: undefined }, "replace")}
          /></Suspense>
        ) : isPaymentReturn || isPaymentCancelled ? (
          <Suspense fallback={<DeferredScreen label="Vérification du paiement…" />}><PaymentReturn
            userId={user.id}
            cancelled={isPaymentCancelled}
            orderId={params.get("order_id") ?? undefined}
            onDone={() => {
              const returnedOrderId = params.get("order_id") ?? undefined;
              clearPaymentReturnParams();
              navigateWithParams({ workspace: "customer", tab: "tracking", order_id: returnedOrderId });
            }}
          /></Suspense>
        ) : appSurface === "pro" && kycTarget ? (
          <Suspense fallback={<DeferredScreen label="Chargement de la vérification…" />}>
            <KycScreen
              userId={user.id}
              target={kycTarget}
              onClose={closeKyc}
              onSubmitted={async () => {
                await Promise.all([refreshProfile(), refreshKycOverview()]);
              }}
            />
          </Suspense>
        ) : appSurface === "pro" && section === "kyc" && profile && !kycOverview ? (
          <DeferredScreen label="Vérification de votre dossier partenaire…" />
        ) : appSurface === "pro" && section === "kyc" && profile ? (
          <section className="ac-card ac-card--pad ac-professional-entry" aria-labelledby="professional-kyc-choice-title">
            <span className="ac-eyebrow">Alliance Colis Partners</span>
            <h1 id="professional-kyc-choice-title" className="ac-section-title">Choisissez votre activité professionnelle</h1>
            <p className="ac-text-sm">Vous pouvez changer de parcours jusqu’à la première soumission réussie. Après cette soumission, le choix est verrouillé par Alliance Colis.</p>
            <div className="ac-flex ac-gap-8 ac-mt-16 ac-flex-wrap">
              {(!lockedKycTarget || lockedKycTarget === "seller") && <button className="ac-btn ac-btn--primary" type="button" onClick={handleBecomeSeller}>{kycOverview?.seller ? "Reprendre mon dossier vendeur" : "Devenir vendeur"}</button>}
              {(!lockedKycTarget || lockedKycTarget === "courier") && <button className="ac-btn ac-btn--outline" type="button" onClick={handleBecomeCourier}>{kycOverview?.courier ? "Reprendre mon dossier coursier" : "Devenir coursier"}</button>}
            </div>
          </section>
        ) : section === "support" ? (
          <CustomerSupport />
        ) : section === "referral" && profile && referralEligible ? (
          <ReferralPanel userId={user.id} initialCode={referralCode} canAttachCode={profile.roles.includes("customer")} />
        ) : profile && appSurface === "pro" && !["seller", "courier", "seller_pending", "courier_pending"].includes(getPrimaryRole(profile)) ? (
          <section className="ac-card ac-card--pad ac-professional-entry" aria-labelledby="professional-entry-title">
            <span className="ac-eyebrow">Alliance Colis Professionnelle</span>
            <h1 id="professional-entry-title" className="ac-section-title">Choisissez votre activité professionnelle</h1>
            <p className="ac-text-sm">Vous pouvez changer de parcours jusqu’à la première soumission réussie. Après cette soumission, le choix est verrouillé par Alliance Colis.</p>
            <div className="ac-flex ac-gap-8 ac-mt-16 ac-flex-wrap">
              {(!lockedKycTarget || lockedKycTarget === "seller") && <button className="ac-btn ac-btn--primary" type="button" onClick={handleBecomeSeller}>{kycOverview?.seller ? "Suivre mon dossier vendeur" : "Devenir vendeur"}</button>}
              {(!lockedKycTarget || lockedKycTarget === "courier") && <button className="ac-btn ac-btn--outline" type="button" onClick={handleBecomeCourier}>{kycOverview?.courier ? "Suivre mon dossier coursier" : "Devenir coursier"}</button>}
            </div>
          </section>
        ) : profile ? (
          <RoleRouter
            profile={profile}
            tab={tab}
            onCartChanged={refreshCart}
            onPaymentConfirmed={(orderId) => {
              refreshCart();
              navigateWithParams({ workspace: "customer", tab: "tracking", order_id: orderId, q: undefined, shop_id: undefined });
            }}
            trackingOrderId={trackingOrderId}
            workspace={workspace}
            appSurface={appSurface}
            onOpenMarketplace={(query, shopId) => {
              navigateWithParams({ workspace: "customer", tab: "market", q: query?.trim() || undefined, shop_id: shopId, order_id: undefined });
            }}
            marketSearch={marketSearch}
            marketShopId={marketShopId}
          />
        ) : (
          <div className="ac-empty">
            <div className="ac-empty__icon">⏳</div>
            <div className="ac-empty__title">{profileLoading ? "Chargement de votre profil…" : profileErrorKind === "missing" ? "Profil introuvable" : "Profil indisponible"}</div>
            <div className="ac-empty__text">{profileLoading ? "" : profileErrorKind === "missing" ? "Votre compte est authentifié, mais son profil n’a pas été trouvé. Déconnectez-vous puis reconnectez-vous." : "Vérifiez votre connexion puis réessayez."}</div>
            {!profileLoading && <button className="ac-btn ac-btn--primary ac-mt-8" type="button" onClick={() => { void refreshProfile(); }}>Réessayer</button>}
          </div>
        )}
      </main>

      {!isPaymentReturn && !isPaymentCancelled && (
        <Footer onOpenTerms={() => setLegalView("terms")} onOpenPrivacy={() => setLegalView("privacy")} />
      )}

      {profile && appSurface !== "pro" && workspace === "customer" && !profile.roles.includes("admin") && !isPaymentReturn && !isPaymentCancelled && (
        <nav className="ac-tabbar">
          {TABBAR_TABS.map((t) => (
            <button
              key={t.id}
              className={`ac-tabbar__item ${tab === t.id ? "active" : ""}`}
              onClick={() => {
                navigateWithParams({ workspace: "customer", tab: t.id, section: undefined, order_id: t.id === "tracking" ? trackingOrderId : undefined, q: t.id === "market" ? marketSearch || undefined : undefined, shop_id: t.id === "market" ? marketShopId : undefined });
              }}
            >
              <span className="ac-tabbar__icon">{t.icon}</span>
              {t.label}
              {t.id === "cart" && cartCount > 0 && (
                <span className="ac-tabbar__badge">{cartCount}</span>
              )}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
