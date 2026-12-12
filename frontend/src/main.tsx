/* eslint-disable react-refresh/only-export-components */
import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import ErrorBoundary from "./ErrorBoundary";
import { isSupabaseConfigured } from "./lib/supabase";
import PublicApp from "./PublicApp";
import MobileUpdateBanner from "./components/layout/MobileUpdateBanner";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import { isAdminRoute, isLegacyAdminRoute } from "./lib/appRoutes";
import "./index.css";
import "./styles/admin-v2.css";

const AdminApp = lazy(() => import("./AdminApp"));

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => {
      console.error("Échec d'enregistrement du service worker :", err);
    });
  });
}

  // Écran local non exporté : le bootstrap applicatif est centralisé dans ce fichier.
function MissingEnvScreen() {
  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      padding: 24, fontFamily: "system-ui, sans-serif", background: "#1C1730", color: "#fff",
    }}>
      <div style={{ maxWidth: 480, background: "#fff", color: "#1C1730", borderRadius: 16, padding: 28 }}>
        <h1 style={{ fontSize: 20, marginBottom: 10 }}>Service temporairement indisponible</h1>
        <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
          La configuration de l’application est incomplète. Réessayez ultérieurement ou contactez
          le support.
        </p>
      </div>
    </div>
  );
}

function AppLoadingScreen() {
  return (
    <div className="ac-app">
      <main className="ac-main">
        <div className="ac-card ac-card--pad ac-text-center" role="status" aria-live="polite">
          <div className="ac-skeleton" style={{ height: 120 }} />
          <p className="ac-text-sm ac-mt-8">Chargement de votre espace…</p>
        </div>
      </main>
    </div>
  );
}

const currentPathname = window.location.pathname;
const shouldLoadAdminApp = isAdminRoute(currentPathname);
const isLegacyAdminPath = isLegacyAdminRoute(currentPathname);
const appSurface = import.meta.env.VITE_APP_SURFACE === "pro" ? "pro" : "client";
document.documentElement.dataset.appSurface = appSurface;

if (appSurface === "pro" && !shouldLoadAdminApp) {
  document.documentElement.classList.add("ac-surface-pro");
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isSupabaseConfigured ? (
        isLegacyAdminPath ? <NotFoundScreen /> : shouldLoadAdminApp ? <Suspense fallback={<AppLoadingScreen />}><AdminApp /></Suspense> : <><MobileUpdateBanner /><PublicApp /></>
      ) : <MissingEnvScreen />}
    </ErrorBoundary>
  </React.StrictMode>
);
