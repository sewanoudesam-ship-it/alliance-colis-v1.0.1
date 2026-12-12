import { lazy, Suspense, useEffect, useState } from "react";
import useAuth from "./hooks/useAuth";
import useProfile from "./hooks/useProfile";
import AdminAuthGate from "./components/admin/AdminAuthGate";
import type { AdminTab } from "./components/admin/AdminDashboard";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import logo from "./assets/logo.webp";
import { navigateWithParams, subscribeToNavigation } from "./lib/navigation";
import AdminGlobalSearch from "./components/admin/AdminGlobalSearch";
import NotificationBell from "./components/layout/NotificationBell";

const AdminDashboard = lazy(() => import("./components/admin/AdminDashboard"));
const ADMIN_TABS: AdminTab[] = ["overview", "finance", "reconciliation", "courier_presence", "kyc", "shops", "products", "digital_products", "users", "deliveries", "external_deliveries", "transfers", "orders", "warehouse", "incidents", "withdrawals", "support", "referrals", "order_shares"];
function readAdminTab(): AdminTab {
  const value = new URLSearchParams(window.location.search).get("tab") as AdminTab | null;
  return value && ADMIN_TABS.includes(value) ? value : "overview";
}

export default function AdminApp() {
  const { user, initializing, logout } = useAuth();
  const { profile, loading: profileLoading, error: profileError } = useProfile(user?.id);
  const [tab, setTab] = useState<AdminTab>(readAdminTab);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  useEffect(() => subscribeToNavigation(() => setTab(readAdminTab())), []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  if (initializing || (user && profileLoading)) {
    return (
      <div className="ac-app">
        <div className="ac-main">
          <div className="ac-skeleton" style={{ height: 200 }} />
        </div>
      </div>
    );
  }

  if (!user) return <AdminAuthGate />;

  if (profileError) {
    return (
      <div className="ac-auth" style={{ background: "#0F0B1C" }}>
        <div className="ac-auth__card ac-text-center">
          <div style={{ fontSize: 34, marginBottom: 10 }}>⚠️</div>
          <h1 className="ac-auth__title">Profil administrateur inaccessible</h1>
          <p className="ac-text-sm ac-mb-8">{profileError}</p>
          <button className="ac-btn ac-btn--outline" onClick={() => window.location.reload()}>Réessayer</button>
          <button className="ac-btn ac-btn--outline ac-mt-8" onClick={logout}>Se déconnecter</button>
        </div>
      </div>
    );
  }

  // Seul un profil actif avec le rôle admin est valide ici : réponse 404
  // neutre, sans divulguer le rôle ou l'email.
  if (!profile || !profile.is_active || !profile.roles.includes("admin")) {
    return <NotFoundScreen onLogout={logout} />;
  }

  const navigation: Array<{ id: AdminTab; label: string; icon: string; group: string }> = [
    { id: "overview", label: "Vue d’ensemble", icon: "⌂", group: "Pilotage" },
    { id: "finance", label: "Finance & Wallets", icon: "₣", group: "Pilotage" },
    { id: "reconciliation", label: "Rapprochement", icon: "↔", group: "Pilotage" },
    { id: "courier_presence", label: "Coursiers & présence", icon: "◎", group: "Pilotage" },
    { id: "orders", label: "Commandes", icon: "▣", group: "Pilotage" },
    { id: "order_shares", label: "Partages de commandes", icon: "↗", group: "Pilotage" },
    { id: "deliveries", label: "Livraisons", icon: "⇢", group: "Pilotage" },
    { id: "external_deliveries", label: "Courses externes L2/L3", icon: "↗", group: "Pilotage" },
    { id: "transfers", label: "Transferts de courses", icon: "⇄", group: "Pilotage" },
    { id: "incidents", label: "Incidents", icon: "!", group: "Pilotage" },
    { id: "withdrawals", label: "Retraits", icon: "₣", group: "Pilotage" },
    { id: "warehouse", label: "Entrepôts", icon: "⌖", group: "Pilotage" },
    { id: "support", label: "Support et réclamations", icon: "?", group: "Pilotage" },
    { id: "referrals", label: "Parrainage", icon: "◇", group: "Pilotage" },
    { id: "kyc", label: "KYC à traiter", icon: "◈", group: "Validation" },
    { id: "shops", label: "Boutiques", icon: "⌘", group: "Validation" },
    { id: "products", label: "Produits", icon: "□", group: "Validation" },
    { id: "digital_products", label: "Produits Digital", icon: "▧", group: "Validation" },
    { id: "users", label: "Utilisateurs", icon: "◉", group: "Configuration" },
  ];

  function selectTab(nextTab: AdminTab) {
    navigateWithParams({ tab: nextTab, order_id: undefined });
    setMenuOpen(false);
  }

  function toggleGroup(group: string) {
    setCollapsedGroups((current) => ({ ...current, [group]: !current[group] }));
  }

  return (
    <div className="ac-app ac-admin-app">
      <header className="ac-header ac-header--admin">
        <div className="ac-header__bar">
          <div className="ac-header__brand">
            <img src={logo} alt="Alliance Colis" width={38} height={38} />
            <span>Alliance Colis <small>ADMINISTRATION</small></span>
          </div>
          <AdminGlobalSearch />
          <div className="ac-admin-header-actions">
            {user && <NotificationBell userId={user.id} surface="professional" adminMode />}
            <span className="ac-admin-live-pill"><span /> Système opérationnel</span>
            <div className="ac-admin-header-profile"><strong>{profile?.full_name ?? "Administrateur"}</strong><span>{profile?.roles.includes("admin") ? "Super Admin" : "Administrateur"}</span></div>
            <button className="ac-icon-btn" type="button" aria-label="Ouvrir le menu administrateur" aria-expanded={menuOpen} aria-controls="alliance-admin-menu" onClick={() => setMenuOpen(true)}>☰</button>
          </div>
        </div>
        <div className="ac-diamond-strip" />
      </header>

      <aside className="ac-admin-sidebar" aria-label="Navigation principale administrateur">
        <div className="ac-admin-sidebar__profile">
          <div className="ac-admin-brand-avatar"><img src={logo} alt="Alliance Colis" /></div>
          <div><strong>{profile?.full_name ?? "Administrateur"}</strong><span>Centre de contrôle</span></div>
        </div>
        {(["Pilotage", "Validation", "Configuration"] as const).map((group) => (
          <div key={group} className="ac-admin-sidebar__group">
            <button type="button" className="ac-admin-sidebar__group-toggle" onClick={() => toggleGroup(group)} aria-expanded={!collapsedGroups[group]}>
              <span>{group}</span><span aria-hidden="true">{collapsedGroups[group] ? "+" : "−"}</span>
            </button>
            {!collapsedGroups[group] && navigation.filter((item) => item.group === group).map((item) => (
              <button key={item.id} type="button" className={`ac-admin-sidebar__item ${tab === item.id ? "is-active" : ""}`} onClick={() => selectTab(item.id)}>
                <span className="ac-admin-nav-item__icon" aria-hidden="true">{item.icon}</span><span>{item.label}</span>{tab === item.id && <span className="ac-admin-nav-item__dot" />}
              </button>
            ))}
          </div>
        ))}
        <button className="ac-admin-sidebar__logout" type="button" onClick={logout}>↪ Déconnexion</button>
      </aside>

      {menuOpen && (
        <div className="ac-overlay" role="presentation" onClick={() => setMenuOpen(false)}>
          <aside id="alliance-admin-menu" className="ac-drawer ac-admin-drawer" role="dialog" aria-modal="true" aria-label="Menu administrateur" onClick={(event) => event.stopPropagation()}>
            <div className="ac-drawer__profile ac-admin-drawer__profile">
              <div className="ac-admin-brand-avatar"><img src={logo} alt="Alliance Colis" /></div>
              <div><strong>{profile?.full_name ?? "Administrateur"}</strong><p className="ac-text-sm">Accès administrateur</p></div>
              <button className="ac-icon-btn ac-admin-drawer__close" type="button" aria-label="Fermer le menu" onClick={() => setMenuOpen(false)}>×</button>
            </div>
            {(["Pilotage", "Validation", "Configuration"] as const).map((group) => (
              <div key={group}>
                <button type="button" className="ac-admin-drawer__group-toggle" onClick={() => toggleGroup(group)} aria-expanded={!collapsedGroups[group]}>
                  <span>{group}</span><span aria-hidden="true">{collapsedGroups[group] ? "+" : "−"}</span>
                </button>
                {!collapsedGroups[group] && navigation.filter((item) => item.group === group).map((item) => (
                  <button key={item.id} type="button" className={`ac-drawer__item ac-admin-nav-item ${tab === item.id ? "is-active" : ""}`} onClick={() => selectTab(item.id)}>
                    <span className="ac-admin-nav-item__icon" aria-hidden="true">{item.icon}</span><span>{item.label}</span>{tab === item.id && <span className="ac-admin-nav-item__dot" />}
                  </button>
                ))}
              </div>
            ))}
            <div className="ac-admin-drawer__footer"><button className="ac-drawer__item ac-drawer__item--danger" type="button" onClick={logout}>↪ Déconnexion</button></div>
          </aside>
        </div>
      )}

      <main className="ac-main">
        {profile ? <Suspense fallback={<div className="ac-skeleton" style={{ height: 200 }} role="status" aria-label="Chargement du tableau de bord" />}><AdminDashboard tab={tab} /></Suspense> : <div className="ac-empty"><div className="ac-empty__icon">⚠️</div><div className="ac-empty__title">Profil administrateur introuvable.</div></div>}
      </main>
    </div>
  );
}
