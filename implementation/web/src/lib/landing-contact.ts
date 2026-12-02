// Public contact details for the marketing pages, edited by platform admins
// (Admin → Contact Details) and read from GET /api/v1/public/contact-details.
// Falls back to the built-in values if the API has none yet.

export interface PublicContactDetails {
  support_email: string;
  sales_email: string;
  support_phone: string;
  whatsapp_number: string;
  office_address: string;
  business_hours: string;
  twitter_url: string;
  instagram_url: string;
  linkedin_url: string;
}

export const FALLBACK_CONTACT: PublicContactDetails = {
  support_email: "hello@rekordly.app",
  sales_email: "",
  support_phone: "+234 000 000 0000",
  whatsapp_number: "",
  office_address: "",
  business_hours: "",
  twitter_url: "",
  instagram_url: "",
  linkedin_url: "",
};

export async function loadContactDetails(): Promise<PublicContactDetails> {
  const base = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "").replace(/\/api\/v1$/, "");
  try {
    const response = await fetch(`${base}/api/v1/public/contact-details`, { next: { revalidate: 300 } });
    if (!response.ok) return FALLBACK_CONTACT;
    const body = (await response.json()) as { data?: Partial<PublicContactDetails> };
    const merged = { ...FALLBACK_CONTACT };
    for (const [key, value] of Object.entries(body.data ?? {})) {
      if (typeof value === "string" && value.trim()) merged[key as keyof PublicContactDetails] = value.trim();
    }
    return merged;
  } catch {
    return FALLBACK_CONTACT;
  }
}

/** wa.me link from a phone number in any format. */
export function whatsappLink(number: string): string {
  return `https://wa.me/${number.replace(/\D/g, "")}`;
}
