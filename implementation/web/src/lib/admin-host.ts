// Host routing for the platform admin portal (admin.rekordly.com).
//
// - On an admin host (any host starting with "admin."), "/" shows /admin,
//   "/users" shows /admin/users and "/login" shows the admin sign-in
//   (/admin/login). Auth callbacks, password reset, assets and /admin itself
//   pass through unchanged.
// - On the public production hosts, /admin is hidden (404).
// - Anywhere else (localhost, previews), /admin works as a normal path so it
//   can be tested locally.

export type AdminRouting = { kind: "rewrite"; path: string } | { kind: "block" } | { kind: "none" };

const PUBLIC_PRODUCTION_HOSTS = new Set(["rekordly.com", "www.rekordly.com", "app.rekordly.com", "rekordly.app", "www.rekordly.app", "app.rekordly.app"]);

const PASS_THROUGH_PREFIXES = ["/api", "/_next", "/admin", "/auth", "/forgot-password", "/reset-password", "/create-password", "/favicon"];

export function hostName(hostHeader: string | null | undefined): string {
  return (hostHeader ?? "").split(":")[0].trim().toLowerCase();
}

export function isAdminHost(hostHeader: string | null | undefined): boolean {
  return hostName(hostHeader).startsWith("admin.");
}

function startsWithSegment(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function adminRouting(hostHeader: string | null | undefined, pathname: string): AdminRouting {
  if (isAdminHost(hostHeader)) {
    if (pathname.includes(".") || PASS_THROUGH_PREFIXES.some((prefix) => startsWithSegment(pathname, prefix))) return { kind: "none" };
    return { kind: "rewrite", path: pathname === "/" ? "/admin" : `/admin${pathname}` };
  }
  if (startsWithSegment(pathname, "/admin") && PUBLIC_PRODUCTION_HOSTS.has(hostName(hostHeader))) return { kind: "block" };
  return { kind: "none" };
}

export const ADMIN_LOGIN_PATH = "/admin/login";

/** Admin paths that work without a session (the admin sign-in page). */
export function isAdminPublicPath(path: string): boolean {
  return path === ADMIN_LOGIN_PATH || path.startsWith(`${ADMIN_LOGIN_PATH}/`);
}
