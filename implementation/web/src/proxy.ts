// Early login redirect only. This is a convenience, not a security boundary:
// cookies here are just presence hints, and the Go API authorises every request.
import { NextResponse, type NextRequest } from "next/server";

import { ADMIN_LOGIN_PATH, adminRouting, isAdminPublicPath } from "@/lib/admin-host";
import { resolveApiBaseUrl } from "@/lib/api";

const SESSION_MARKER_COOKIE = "rekordly_signed_in";
const LOGIN_ROUTE = "/login";
const PUBLIC_ROUTES = new Set([
  "/",
  "/contact",
  "/pricing",
  "/beta",
  LOGIN_ROUTE,
  "/login/password",
  "/forgot-password",
  "/reset-password",
  "/create-password",
  "/auth/magic",
  "/auth/google/callback",
]);

const APP_HOSTS = new Set(["localhost", "127.0.0.1", "rekordly.com", "www.rekordly.com", "app.rekordly.com", "admin.rekordly.com"]);

async function resolveStorefrontSlugFromHost(hostHeader: string | null): Promise<string | null> {
  if (!hostHeader) return null;
  const host = hostHeader.split(":")[0].trim().toLowerCase();
  if (!host || APP_HOSTS.has(host)) return null;

  // Subdomain shortcut: <slug>.rekordly.com | <slug>.rekordly.local | <slug>.localhost
  for (const suffix of [".rekordly.com", ".rekordly.local", ".localhost"]) {
    if (host.endsWith(suffix)) {
      const sub = host.slice(0, -suffix.length);
      if (sub && !sub.includes(".") && sub !== "www" && sub !== "app" && sub !== "admin") {
        return sub;
      }
      return null;
    }
  }

  // Custom domain lookup via backend public projection endpoint
  try {
    const apiBase = resolveApiBaseUrl();
    const res = await fetch(`${apiBase}/api/v1/public/storefronts/by-host?host=${encodeURIComponent(host)}`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { storefront?: { slug?: string } } };
    return json.data?.storefront?.slug ?? null;
  } catch {
    return null;
  }
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Platform admin portal: admin.<domain> serves /admin; public hosts hide it.
  const admin = adminRouting(request.headers.get("host"), pathname);
  if (admin.kind === "block") {
    return NextResponse.rewrite(new URL("/_admin-not-found", request.url), { status: 404 });
  }
  const hasAdminSession =
    request.cookies.has("rekordly_admin_authenticated") ||
    request.cookies.has("rekordly_admin_session");
  if (admin.kind === "rewrite") {
    if (!hasAdminSession && !isAdminPublicPath(admin.path)) {
      // "/login" on the admin host is the admin sign-in page.
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("return_to", admin.path);
      return NextResponse.redirect(loginUrl);
    }
    return NextResponse.rewrite(new URL(`${admin.path}${search}`, request.url));
  }
  // /admin on localhost and previews: signed-out visitors go to the admin sign-in.
  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (isAdminPublicPath(pathname) || hasAdminSession) return NextResponse.next();
    const loginUrl = new URL(ADMIN_LOGIN_PATH, request.url);
    loginUrl.searchParams.set("return_to", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  if (pathname === "/" || pathname === "/orders" || /^\/(shop|about|cart|policies|delivery|privacy|returns|terms|collections|products)(\/|$)/.test(pathname)) {
    const slug = await resolveStorefrontSlugFromHost(request.headers.get("host"));
    if (slug) {
      const targetPath = `/s/${encodeURIComponent(slug)}${pathname === "/" ? "" : pathname}${search}`;
      return NextResponse.rewrite(new URL(targetPath, request.url));
    }
  }

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/public") ||
    pathname.startsWith("/s") ||
    pathname === "/orders" ||
    pathname.startsWith("/orders/") ||
    pathname.startsWith("/purchase-orders/share") ||
    pathname.startsWith("/invitations") ||
    pathname.includes(".") ||
    PUBLIC_ROUTES.has(pathname)
  ) {
    return NextResponse.next();
  }

  const hasSessionHint =
    request.cookies.has(SESSION_MARKER_COOKIE) || request.cookies.has("rekordly_session");

  if (!hasSessionHint) {
    const loginUrl = new URL(LOGIN_ROUTE, request.url);
    loginUrl.searchParams.set("return_to", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
