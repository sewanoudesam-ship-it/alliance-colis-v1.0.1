type MapboxGL = typeof import("mapbox-gl").default;

declare global {
  interface Window {
    mapboxgl?: MapboxGL;
  }
}

const MAPBOX_GL_VERSION = "3.34.2";
const STYLE_ID = "alliance-mapbox-gl-style";
const SCRIPT_ID = "alliance-mapbox-gl-script";

let mapboxGLPromise: Promise<MapboxGL> | null = null;

function loadMapboxStyles(): Promise<void> {
  const existing = document.getElementById(STYLE_ID) as HTMLLinkElement | null;
  if (existing?.sheet) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const link = existing ?? document.createElement("link");
    link.rel = "stylesheet";
    link.id = STYLE_ID;
    link.href = `https://api.mapbox.com/mapbox-gl-js/v${MAPBOX_GL_VERSION}/mapbox-gl.css`;
    link.onload = () => resolve();
    link.onerror = () => {
      link.remove();
      reject(new Error("Impossible de charger les styles de la carte Mapbox."));
    };
    if (!existing) document.head.append(link);
  });
}

function loadMapboxScript(): Promise<void> {
  if (window.mapboxgl) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    script.async = true;
    script.id = SCRIPT_ID;
    script.src = `https://api.mapbox.com/mapbox-gl-js/v${MAPBOX_GL_VERSION}/mapbox-gl.js`;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Impossible de charger le moteur de carte Mapbox."));
    };
    if (!existing) document.head.append(script);
  });
}

export function loadMapboxGL(): Promise<MapboxGL> {
  if (window.mapboxgl) return Promise.resolve(window.mapboxgl);
  if (!mapboxGLPromise) {
    mapboxGLPromise = Promise.all([loadMapboxStyles(), loadMapboxScript()])
      .then(() => {
        if (!window.mapboxgl) throw new Error("Le moteur de carte Mapbox n’a pas exposé son API.");
        return window.mapboxgl;
      })
      .catch((error: unknown) => {
        mapboxGLPromise = null;
        throw error;
      });
  }
  return mapboxGLPromise;
}
