import { Component, type ErrorInfo, type ReactNode } from "react";

type Props = { children: ReactNode };
type State = { error: Error | null };

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  private isDynamicImportError(error: Error) {
    return /Failed to fetch dynamically imported module|Importing a module script failed|ChunkLoadError/i.test(error.message);
  }

  private async recoverFromDynamicImportError() {
    if (sessionStorage.getItem("alliance_colis_chunk_reload") === "1") return;
    sessionStorage.setItem("alliance_colis_chunk_reload", "1");
    try {
      const registrations = await navigator.serviceWorker?.getRegistrations?.() ?? [];
      await Promise.all(registrations.map((registration) => registration.unregister()));
      const cacheKeys = await caches?.keys?.() ?? [];
      await Promise.all(cacheKeys.map((key) => caches.delete(key)));
    } catch (cleanupError) {
      console.warn("Nettoyage du cache frontend incomplet :", cleanupError);
    }
    const url = new URL(window.location.href);
    url.searchParams.set("ac_reload", String(Date.now()));
    window.location.replace(url.toString());
  }

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Erreur applicative interceptée :", error, info.componentStack);
    if (this.isDynamicImportError(error)) void this.recoverFromDynamicImportError();
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{
          minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
          padding: 24, fontFamily: "system-ui, sans-serif", background: "#1C1730",
        }}>
          <div style={{ maxWidth: 480, background: "#fff", borderRadius: 16, padding: 28 }}>
            <h1 style={{ fontSize: 20, marginBottom: 10, color: "#1C1730" }}>💥 Une erreur est survenue</h1>
            <p style={{ fontSize: 13, color: "#565070", marginBottom: 12 }}>
              Ouvrez la console du navigateur (F12) pour le détail complet. Message :
            </p>
            <pre style={{ background: "#FCEAEA", color: "#E14A4A", padding: 12, borderRadius: 8, fontSize: 12.5, overflowX: "auto", whiteSpace: "pre-wrap" }}>
              {this.state.error.message}
            </pre>
            <button
              onClick={() => { sessionStorage.removeItem("alliance_colis_chunk_reload"); window.location.reload(); }}
              style={{ marginTop: 16, padding: "10px 16px", borderRadius: 8, border: "none", background: "#E4590F", color: "#fff", fontWeight: 600, cursor: "pointer" }}
            >
              Nettoyer le cache et recharger
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
