import { resolveApiBaseUrl } from "./api.ts";
import { isRecord } from "./errors.ts";

export const SHOPPER_COOKIE_NAME = "rekordly_shopper_session";
export const SHOPPER_HEADER_NAME = "X-Shopper-Session-Token";
const SHOPPER_COOKIE_MAX_AGE = 30 * 86400; // 30 days

export interface ShopperProxyOptions {
  /** Path segments after `/api/shopper/` or `/orders/api/`, e.g. `["verify"]` */
  pathSegments: string[];
  /** Store slug when called via `/s/[slug]/api/shopper/*` */
  storeSlug?: string;
  /** Optional custom fetch implementation for unit tests */
  fetchImpl?: typeof fetch;
  /** Optional explicit Go API base URL override for unit tests */
  apiBaseUrl?: string;
}

function parseCookieHeader(cookieHeader: string | null, name: string): string {
  if (!cookieHeader) return "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        const token = decodeURIComponent(trimmed.slice(eqIdx + 1).trim());
        return /^[\x21-\x7e]+$/.test(token) ? token : "";
      } catch {
        return "";
      }
    }
  }
  return "";
}

function requestProtocol(request: Request): string {
  // Next may receive HTTP from the TLS-terminating proxy.
  const forwarded = request.headers.get("x-forwarded-proto");
  return forwarded === "https" || forwarded === "http"
    ? `${forwarded}:`
    : new URL(request.url).protocol;
}

function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin || ["cross-site", "same-site"].includes(request.headers.get("sec-fetch-site") ?? "")) return false;

  const host = request.headers.get("host") ?? new URL(request.url).host;
  try {
    return origin === new URL(`${requestProtocol(request)}//${host}`).origin;
  } catch {
    return false;
  }
}

function buildHostOnlyShopperCookie(token: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${SHOPPER_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function unavailableResponse(): Response {
  return Response.json(
    { error: { code: "UPSTREAM_UNAVAILABLE", message: "Shopper service is unavailable" } },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}

export async function handleShopperProxyRequest(
  request: Request,
  options: ShopperProxyOptions,
): Promise<Response> {
  const method = request.method.toUpperCase();
  const action = options.pathSegments.length === 1 ? options.pathSegments[0] : "";
  const storeSlug = options.storeSlug?.trim();
  const fetchFn = options.fetchImpl ?? fetch;
  const apiBase = (options.apiBaseUrl ?? resolveApiBaseUrl()).replace(/\/+$/, "");

  // Only same-origin browser requests may mutate a shopper session.
  if (method === "POST") {
    if (!hasSameOrigin(request)) {
      return Response.json(
        {
          error: {
            code: "CSRF_ORIGIN_MISMATCH",
            message: "Cross-origin request blocked",
          },
        },
        { status: 403 },
      );
    }
  }

  const sessionToken = parseCookieHeader(request.headers.get("cookie"), SHOPPER_COOKIE_NAME);
  const upstreamHeaders = new Headers();
  upstreamHeaders.set("Accept", "application/json");
  if (sessionToken) {
    upstreamHeaders.set(SHOPPER_HEADER_NAME, sessionToken);
  }
  const idempKey = request.headers.get("idempotency-key");
  if (idempKey) {
    upstreamHeaders.set("Idempotency-Key", idempKey);
  }

  let upstreamPath = "";
  let upstreamBody: string | undefined;

  if (method === "GET" && action === "me") {
    upstreamPath = "/api/v1/public/shopper/me";
  } else if (method === "GET" && action === "orders") {
    const reqUrl = new URL(request.url);
    const queryStore = reqUrl.searchParams.get("store")?.trim() || storeSlug || "";
    upstreamPath = queryStore
      ? `/api/v1/public/shopper/orders?store=${encodeURIComponent(queryStore)}`
      : "/api/v1/public/shopper/orders";
  } else if (method === "POST" && action === "code") {
    upstreamPath = "/api/v1/public/shopper/code";
    upstreamHeaders.set("Content-Type", "application/json");
    let payload: Record<string, unknown> = {};
    try {
      const input: unknown = await request.json();
      if (isRecord(input)) payload = input;
    } catch {
      payload = {};
    }
    if (storeSlug && !payload.store_slug) {
      payload.store_slug = storeSlug;
    }
    upstreamBody = JSON.stringify(payload);
  } else if (method === "POST" && action === "verify") {
    upstreamPath = "/api/v1/public/shopper/verify";
    upstreamHeaders.set("Content-Type", "application/json");
    upstreamBody = await request.text();
  } else if (method === "POST" && action === "logout") {
    upstreamPath = "/api/v1/public/shopper/logout";
    upstreamHeaders.set("Content-Type", "application/json");
    upstreamBody = "{}";
  } else if (method === "POST" && action === "checkout" && storeSlug) {
    upstreamPath = `/api/v1/public/storefronts/${encodeURIComponent(storeSlug)}/checkout`;
    upstreamHeaders.set("Content-Type", "application/json");
    upstreamBody = await request.text();
  } else {
    return Response.json(
      { error: { code: "NOT_FOUND", message: "Unknown shopper proxy route" } },
      { status: 404 },
    );
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetchFn(`${apiBase}${upstreamPath}`, {
      method,
      headers: upstreamHeaders,
      body: method === "POST" ? upstreamBody : undefined,
      cache: "no-store",
      redirect: "error",
    });
  } catch {
    return unavailableResponse();
  }

  const rawText = await upstreamRes.text();
  const responseHeaders = new Headers({
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  const secureCookie = process.env.NODE_ENV === "production" || requestProtocol(request) === "https:";

  if (action === "verify" && upstreamRes.ok) {
    try {
      const parsed: unknown = JSON.parse(rawText);
      if (!isRecord(parsed) || !isRecord(parsed.data)) return unavailableResponse();
      const { session_token, shopper } = parsed.data;
      const newToken = typeof session_token === "string" ? session_token.trim() : "";
      if (newToken) {
        responseHeaders.set(
          "Set-Cookie",
          buildHostOnlyShopperCookie(newToken, SHOPPER_COOKIE_MAX_AGE, secureCookie),
        );
      }
      return Response.json({ data: { shopper } }, {
        status: upstreamRes.status,
        headers: responseHeaders,
      });
    } catch {
      return unavailableResponse();
    }
  }

  if (action === "logout") {
    responseHeaders.set("Set-Cookie", buildHostOnlyShopperCookie("", 0, secureCookie));
  }

  return new Response(rawText, {
    status: upstreamRes.status,
    headers: responseHeaders,
  });
}
