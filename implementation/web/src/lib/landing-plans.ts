// Account plans for the public marketing pages, fetched on the server so
// pricing shows even when the browser can't reach the API (CORS, ports).

import type { PlanVersion } from "@/types/billing";

export async function loadPlans(): Promise<PlanVersion[]> {
  const base = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "").replace(/\/api\/v1$/, "");
  try {
    const response = await fetch(`${base}/api/v1/plans?subject_type=account&is_addon=false`, { next: { revalidate: 300 } });
    if (!response.ok) return [];
    const body = (await response.json()) as { data?: PlanVersion[] };
    return body.data ?? [];
  } catch {
    return [];
  }
}
