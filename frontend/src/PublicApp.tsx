import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import useAuth from "./hooks/useAuth";
import useProfile from "./hooks/useProfile";
import { getCart } from "./services/cartService";
import { requestRoleUpgrade } from "./services/profileService";
import { getKycOverview, type KycOverview } from "./services/kycService";
import AuthGate from "./components/auth/AuthGate";
import HamburgerMenu from "./components/layout/HamburgerMenu";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import NotificationBell from "./components/layout/NotificationBell";
import RoleRouter from "./components/layout/RoleRouter";
import InstallBanner from "./components/layout/InstallBanner";
import PaymentReturn from "./components/customer/PaymentReturn";
import LegalPage from "./components/legal/LegalPage";
import Footer from "./components/layout/Footer";
import CustomerSupport from "./components/customer/CustomerSupport";
import ReferralPanel from "./components/customer/ReferralPanel";
import useReferralCampaignWindow from "./hooks/useReferralCampaignWindow";
import { TERMS_SECTIONS, PRIVACY_SECTIONS } from "./lib/legalContent";
import { navigateWithParams, subscribeToNavigation } from "./lib/navigation";
import type { TabType } from "./types";
import logo from "./assets/logo.webp";

const KycScreen = lazy(() => import("./components/kyc/KycScreen"));
const Marketplace = lazy(() => import("./components/customer/Marketplace"));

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
const CUSTOMER_TABS = new Set<TabType>(["home", "market", "cart", "tracking", "delivery"]);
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
  };
}

function formatReferralWindowTime(value: string) {
  return new Intl.DateTimeFormat("fr-FR", {
    timeZone: "Africa/Abidjan",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export default function PublicApp() {
  const { user, initializing, logout } = useAuth();
  const { profile, loading: profileLoading, refresh: refreshProfile } = useProfile(user?.id);
  const userId = user?.id;
  // Un compte client peut être filleul, mais ne participe jamais au programme.
  // L'accès partenaire exige un rôle vendeur/coursier effectivement actif.
  const referralEligible = Boolean(profile?.is_active && profile.roles.some((role) => role === "seller" || role === "courier"));
  const { campaignWindow: referralCampaignWindow, resolved: referralWindowResolved } = useReferralCampaignWindow(userId, referralEligible);

  const initialNavigation = readPublicNavigation();
  const [tab, setTab] = useState<TabType>(initialNavigation.tab);
  const [trackingOrderId, setTrackingOrderId] = useState<string | undefined>(initialNavigation.trackingOrderId);
  const [marketSearch, setMarketSearch] = useState(initialNavigation.marketSearch);
  const [marketShopId, setMarketShopId] = useState<string | undefined>(initialNavigation.marketShopId);
  const [workspace, setWorkspace] = useState<"customer" | "professional">(initialNavigation.workspace);
  const [menuOpen, setMenuOpen] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [legalView, setLegalView] = useState<"terms" | "privacy" | null>(null);
  const [kycTarget, setKycTarget] = useState<"seller" | "courier" | null>(null);
  const [kycOverview, setKycOverview] = useState<KycOverview | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [section, setSection] = useState<string | undefined>(initialNavigation.section);
  const [referralCode] = useState(() => new URLSearchParams(window.location.search).get("ref") ?? "");

  const params = new URLSearchParams(window.location.search);
  const isPaymentReturn = params.has("payment_return");
  const isPaymentCancelled = params.has("payment_cancelled");
  const isPasswordResetRoute = window.location.pathname.replace(/\/$/, "") === "/reset-password";
  useEffect(() => subscribeToNavigation(() => {
    const next = readPublicNavigation();
    setTab(next.tab);
    setWorkspace(next.workspace);
    setTrackingOrderId(next.trackingOrderId);
    setMarketSearch(next.marketSearch);
    setMarketShopId(next.marketShopId);
    setSection(next.section);
  }), []);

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

  function openReferral() {
    const professional = profile?.roles.some((role) => role === "seller" || role === "courier") ?? false;
    navigateWithParams({ workspace: professional ? "professional" : "customer", tab: "home", section: "referral", order_id: undefined });
    setSection("referral");
    setMenuOpen(false);
  }

  useEffect(() => {
    if (!referralWindowResolved || section !== "referral" || !profile) return;
    if (referralEligible && referralCampaignWindow) return;
    const professional = profile.roles.some((role) => role === "seller" || role === "courier");
    navigateWithParams({ workspace: professional ? "professional" : "customer", section: undefined }, "replace");
  }, [profile, referralCampaignWindow, referralEligible, referralWindowResolved, section]);

  function clearPaymentReturnParams() {
    navigateWithParams({ payment_return: undefined, payment_cancelled: undefined, order_id: undefined }, "replace");
  }

  async function handleBecomeSeller() {
    if (!user) return;
    const result = await requestRoleUpgrade(user.id, "seller");
    if (!result.success) {
      window.alert(result.error ?? "Une validation KYC est requise avant l'activation du rôle vendeur.");
      return;
    }
    setMenuOpen(false);
    setKycTarget("seller");
    await refreshKycOverview();
    if (result.status === "approved") await refreshProfile();
  }

  async function handleBecomeCourier() {
    if (!user) return;
    const result = await requestRoleUpgrade(user.id, "courier");
    if (!result.success) {
      window.alert(result.error ?? "Une validation KYC est requise avant l'activation du rôle coursier.");
      return;
    }
    setMenuOpen(false);
    setKycTarget("courier");
    await refreshKycOverview();
    if (result.status === "approved") await refreshProfile();
  }

  // Le lien Supabase de récupération doit toujours rester dans AuthGate,
  // même si Supabase a déjà restauré une session de récupération.
  if (isPasswordResetRoute) return <AuthGate />;

  // Un lien de parrainage est un parcours d'acquisition : il doit toujours
  // ouvrir l'inscription, avant le catalogue et avant toute session restaurée.
  if (referralCode.trim()) return <AuthGate initialReferralCode={referralCode} />;

  // Le catalogue public ne dépend pas de la session. Le rendre pendant la
  // restauration évite de laisser l’écran vide sans exposer de données privées.
  if (initializing || !user) {
    if (showAuth) return <AuthGate />;
    return <PublicMarketplace onRequestAuth={() => setShowAuth(true)} />;
  }

  if (profile?.roles.includes("admin")) {
    return <NotFoundScreen onLogout={logout} />;
  }

  if (legalView === "terms") {
    return <LegalPage title="Conditions d'utilisation" sections={TERMS_SECTIONS} onClose={() => setLegalView(null)} />;
  }
  if (legalView === "privacy") {
    return <LegalPage title="Politique de confidentialité" sections={PRIVACY_SECTIONS} onClose={() => setLegalView(null)} />;
  }

  return (
    <div className="ac-app ac-customer-app">
      <header className="ac-header ac-header--public">
        <div className="ac-header__bar">
          <button
            className="ac-icon-btn"
            onClick={() => setMenuOpen(true)}
            aria-label="Ouvrir le menu"
            aria-expanded={menuOpen}
            aria-controls="alliance-colis-menu"
          >
            ☰
          </button>
          <div className="ac-header__brand">
            <img src={logo} alt="Alliance Colis" width={28} height={28} />
            <span>Alliance Colis</span>
          </div>
          <NotificationBell userId={user.id} />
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
          onLogout={logout}
          onBecomeSeller={handleBecomeSeller}
          onBecomeCourier={handleBecomeCourier}
          onOpenCustomerSpace={() => { navigateWithParams({ workspace: "customer", tab: "home", section: undefined, order_id: undefined }); setMenuOpen(false); }}
          onOpenProfessionalSpace={() => { navigateWithParams({ workspace: "professional", section: undefined }); setMenuOpen(false); }}
          kycOverview={kycOverview}
          onProfileUpdated={refreshProfile}
          onOpenTerms={() => { setMenuOpen(false); setLegalView("terms"); }}
          onOpenPrivacy={() => { setMenuOpen(false); setLegalView("privacy"); }}
          onOpenSupport={() => { setMenuOpen(false); navigateWithParams({ workspace: "customer", tab: "home", section: "support", order_id: undefined }); setSection("support"); }}
          onOpenReferral={openReferral}
          referralAvailable={Boolean(referralCampaignWindow)}
        />
      )}

      <main className="ac-main">
        {referralCampaignWindow && profile && referralEligible && workspace === "professional" && section !== "referral" && !isPaymentReturn && !isPaymentCancelled && profile.roles.some((role) => role === "seller" || role === "courier") && (
          <section className="ac-card ac-card--pad ac-mb-8" aria-label="Programme de parrainage">
            <p className="ac-eyebrow">{referralCampaignWindow.is_open ? "Programme de parrainage actif" : "Programme de parrainage programmé"}</p>
            <h2 className="ac-section-title">{referralCampaignWindow.campaign_name}</h2>
            <p className="ac-text-sm">{referralCampaignWindow.is_open
              ? `Le programme est ouvert jusqu’au ${formatReferralWindowTime(referralCampaignWindow.closes_at)}.`
              : `Ouverture le ${formatReferralWindowTime(referralCampaignWindow.starts_at)} · fin le ${formatReferralWindowTime(referralCampaignWindow.closes_at)}.`}</p>
            <button className="ac-btn ac-btn--primary ac-mt-8" type="button" onClick={openReferral}>
              {referralCampaignWindow.is_open ? "Accéder au parrainage" : "Voir le programme"}
            </button>
          </section>
        )}
        {isPaymentReturn || isPaymentCancelled ? (
          <PaymentReturn
            userId={user.id}
            cancelled={isPaymentCancelled}
            orderId={params.get("order_id") ?? undefined}
            onDone={() => {
              clearPaymentReturnParams();
              setTab("tracking");
            }}
          />
        ) : kycTarget ? (
          <Suspense fallback={<DeferredScreen label="Chargement de la vérification…" />}>
            <KycScreen
              userId={user.id}
              target={kycTarget}
              onClose={() => setKycTarget(null)}
              onSubmitted={async () => {
                await Promise.all([refreshProfile(), refreshKycOverview()]);
              }}
            />
          </Suspense>
        ) : section === "support" ? (
          <CustomerSupport />
        ) : section === "referral" && profile && referralEligible && !referralWindowResolved ? (
          <DeferredScreen label="Vérification de la programmation du parrainage…" />
        ) : section === "referral" && profile && referralEligible && referralCampaignWindow ? (
          <ReferralPanel initialCode={referralCode} programWindow={referralCampaignWindow} canRegisterCode={profile.roles.includes("customer")} />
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
            onOpenMarketplace={(query, shopId) => {
              navigateWithParams({ workspace: "customer", tab: "market", q: query?.trim() || undefined, shop_id: shopId, order_id: undefined });
            }}
            marketSearch={marketSearch}
            marketShopId={marketShopId}
          />
        ) : (
          <div className="ac-empty">
            <div className="ac-empty__icon">⏳</div>
            <div className="ac-empty__title">{profileLoading ? "Chargement de votre profil…" : "Profil indisponible"}</div>
            <div className="ac-empty__text">Le menu reste disponible pour vous déconnecter ou consulter les informations légales.</div>
          </div>
        )}
      </main>

      {!isPaymentReturn && !isPaymentCancelled && (
        <Footer onOpenTerms={() => setLegalView("terms")} onOpenPrivacy={() => setLegalView("privacy")} />
      )}

      {profile && !profile.roles.includes("admin") && !isPaymentReturn && !isPaymentCancelled && (
        <nav className="ac-tabbar">
          {TABS.map((t) => (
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


function PublicMarketplace({ onRequestAuth }: { onRequestAuth: () => void }) {
  return (
    <div className="ac-app ac-public-marketplace ac-customer-app">
      <header className="ac-header ac-header--public">
        <div className="ac-header__bar">
          <div className="ac-header__brand">
            <img src={logo} alt="Alliance Colis" width={42} height={42} />
            <span>Alliance Colis</span>
          </div>
          <button className="ac-btn ac-btn--primary ac-btn--sm" onClick={onRequestAuth}>
            Se connecter
          </button>
        </div>
        <div className="ac-diamond-strip" />
      </header>
      <main className="ac-main">
        <section className="ac-public-hero" aria-labelledby="public-marketplace-title">
          <div>
            <span className="ac-eyebrow ac-eyebrow--light">Marketplace local · Abidjan</span>
            <h1 id="public-marketplace-title">Le meilleur du commerce local, livré simplement.</h1>
            <p>Explorez les produits approuvés de nos boutiques partenaires sans créer de compte.</p>
          </div>
          <div className="ac-public-hero__mark" aria-hidden="true">AC<span>+</span></div>
        </section>
        <Suspense fallback={<DeferredScreen label="Chargement de la marketplace…" />}>
          <Marketplace onRequestAuth={onRequestAuth} />
        </Suspense>
        <section className="ac-public-cta" aria-labelledby="public-cta-title">
          <span className="ac-eyebrow">Votre prochaine livraison commence ici</span>
          <h2 id="public-cta-title">Prêt à faire partie de l’aventure ?</h2>
          <p>Découvrez, achetez, vendez et participez au développement du commerce avec Alliance Colis.</p>
          <button className="ac-btn ac-btn--primary" onClick={onRequestAuth}>Faire l’aventure avec Alliance Colis 📦</button>
        </section>
      </main>
      <Footer onOpenTerms={() => {}} onOpenPrivacy={() => {}} />
    </div>
  );
}
