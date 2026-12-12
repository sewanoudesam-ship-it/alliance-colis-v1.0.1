export const ADMIN_ROUTE_PREFIX = "/alliancegerant";
export const LEGACY_ADMIN_ROUTE_PREFIX = "/admin";

function normalizePathname(pathname: string): string {
  const withoutTrailingSlash = pathname.replace(/\/+$/, "");
  return withoutTrailingSlash || "/";
}

export function isRouteWithin(pathname: string, prefix: string): boolean {
  const normalizedPathname = normalizePathname(pathname);
  const normalizedPrefix = normalizePathname(prefix);
  return normalizedPathname === normalizedPrefix || normalizedPathname.startsWith(`${normalizedPrefix}/`);
}

export function isAdminRoute(pathname: string): boolean {
  return isRouteWithin(pathname, ADMIN_ROUTE_PREFIX);
}

export function isLegacyAdminRoute(pathname: string): boolean {
  return isRouteWithin(pathname, LEGACY_ADMIN_ROUTE_PREFIX);
}
