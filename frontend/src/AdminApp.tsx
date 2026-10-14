import useAuth from "./hooks/useAuth";
import useProfile from "./hooks/useProfile";
import AdminAuthGate from "./components/admin/AdminAuthGate";
import AdminDashboard from "./components/admin/AdminDashboard";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import logo from "./assets/logo.png";

export default function AdminApp() {
  const { user, initializing, logout } = useAuth();
  const { profile, loading: profileLoading, error: profileError } = useProfile(user?.id);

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

  // Un compte authentifié mais non-admin n'est pas valide dans l'environnement
  // administrateur : réponse 404 neutre, sans divulguer le rôle ou l'email.
  if (profile && !profile.roles.includes("admin")) {
    return <NotFoundScreen onLogout={logout} />;
  }

  return (
    <div className="ac-app">
      <header className="ac-header" style={{ background: "#0F0B1C" }}>
        <div className="ac-header__bar">
          <div className="ac-header__brand">
            <img src={logo} alt="Alliance Colis" width={28} height={28} />
            <span>Alliance Colis · Admin</span>
          </div>
          <button className="ac-btn ac-btn--sm ac-btn--outline" style={{ borderColor: "rgba(255,255,255,0.3)", color: "#fff" }} onClick={logout}>
            Déconnexion
          </button>
        </div>
        <div className="ac-diamond-strip" />
      </header>

      <main className="ac-main">
        {profile ? <AdminDashboard /> : <div className="ac-empty"><div className="ac-empty__icon">⚠️</div><div className="ac-empty__title">Profil administrateur introuvable.</div></div>}
      </main>
    </div>
  );
}
