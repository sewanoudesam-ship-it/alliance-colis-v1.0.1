export function currentUrl(): URL {
  return new URL(window.location.href);
}

export function readParam(name: string): string | undefined {
  const value = currentUrl().searchParams.get(name);
  return value || undefined;
}

export function navigateWithParams(updates: Record<string, string | undefined>, mode: "push" | "replace" = "push") {
  const url = currentUrl();
  for (const [key, value] of Object.entries(updates)) {
    if (value == null || value === "") url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (mode === "replace") window.history.replaceState({}, "", next);
  else window.history.pushState({}, "", next);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function subscribeToNavigation(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  return () => window.removeEventListener("popstate", onChange);
}
