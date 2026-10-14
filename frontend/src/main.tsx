/* eslint-disable react-refresh/only-export-components */
import React, { lazy, Suspense } from "react";
import ReactDOM from "react-dom/client";
import ErrorBoundary from "./ErrorBoundary";
import { isSupabaseConfigured } from "./lib/supabase";
import NotFoundScreen from "./components/shared/NotFoundScreen";
import "./index.css";

const PublicApp = lazy(() => import("./PublicApp"));
const AdminApp = lazy(() => import("./AdminApp"));

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js?v=2", { updateViaCache: "none" }).catch((err) => {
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
        <h1 style={{ fontSize: 20, marginBottom: 10 }}>⚠️ Configuration manquante</h1>
        <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
          Le fichier <code>frontend/.env</code> est introuvable ou incomplet. C'est normal juste après
          un <code>git clone</code> : ce fichier contient des identifiants et n'est jamais versionné
          (voir <code>.gitignore</code>).
        </p>
        <p style={{ fontSize: 14, lineHeight: 1.6, marginBottom: 14 }}>
          Pour le créer :
        </p>
        <pre style={{ background: "#F1ECE3", padding: 12, borderRadius: 8, fontSize: 12.5, overflowX: "auto" }}>
{`cd frontend
cp .env.example .env
# puis renseignez VITE_SUPABASE_URL et
# VITE_SUPABASE_ANON_KEY dans .env`}
        </pre>
        <p style={{ fontSize: 13, marginTop: 14, color: "#565070" }}>
          Redémarrez ensuite <code>npm run dev</code> (Vite ne recharge pas automatiquement les
          variables d'environnement).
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

const ADMIN_PATH = "/gestion-dash-services-respo-principe";
const normalizedPath = window.location.pathname.replace(/\/+$/, "") || "/";
const isLegacyAdminPath = /^\/admin(?:\/|$)/i.test(window.location.pathname);
const isAdminRoute = normalizedPath === ADMIN_PATH;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isLegacyAdminPath ? <NotFoundScreen /> : isSupabaseConfigured ? (
        <Suspense fallback={<AppLoadingScreen />}>
          {isAdminRoute ? <AdminApp /> : <PublicApp />}
        </Suspense>
      ) : <MissingEnvScreen />}
    </ErrorBoundary>
  </React.StrictMode>
);
