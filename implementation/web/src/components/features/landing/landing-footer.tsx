// Landing footer (deep green band), shared by the home and contact pages.

import { EnvelopeSimple, Phone } from "@phosphor-icons/react/dist/ssr";
import Image from "next/image";
import Link from "next/link";

import { wrap } from "./landing-styles";

export const SUPPORT_PHONE = "+234 000 000 0000"; // Replace with your real support line.
export const SUPPORT_EMAIL = "hello@rekordly.app"; // Replace with your real inbox.

export function LandingFooter({ current = "home" }: { current?: "home" | "contact" | "pricing" }) {
  const item = (active: boolean) => `block ${active ? "text-[#fa8901]" : "text-white/85 hover:text-white"}`;
  return (
    <footer data-nav="dark" className="dark bg-[#063d18] text-foreground">
      <div className={`${wrap} grid gap-12 pt-20 pb-14 md:grid-cols-[1.4fr_auto_auto] md:gap-24`}>
        <div>
          <span className="inline-flex items-center gap-2 text-[26px] font-semibold tracking-[-0.03em] text-white"><Image src="/logo.png" alt="" width={30} height={30} className="rounded-md" />Rekordly</span>
          <p className="mt-6 text-[22px] tracking-[-0.02em] text-white">The money app for your business</p>
          <p className="mt-6 flex items-center gap-2 text-[14px] text-white/80"><Phone size={16} />{SUPPORT_PHONE}</p>
          <p className="mt-3 flex items-center gap-2 text-[14px] text-white/80"><EnvelopeSimple size={16} />{SUPPORT_EMAIL}</p>
        </div>
        <nav aria-label="Pages" className="space-y-3 text-[14px]">
          <p className="text-white/50">Pages</p>
          <Link href="/" className={item(current === "home")}>Home</Link>
          <Link href="/#product" className={item(false)}>Product</Link>
          <Link href="/pricing" className={item(current === "pricing")}>Pricing</Link>
          <Link href="/#faq" className={item(false)}>FAQ</Link>
        </nav>
        <nav aria-label="Information" className="space-y-3 text-[14px]">
          <p className="text-white/50">Information</p>
          <Link href="/contact" className={item(current === "contact")}>Contact</Link>
          <Link href="/privacy" className={item(false)}>Privacy policy</Link>
          <Link href="/login" className={item(false)}>Sign in</Link>
        </nav>
      </div>
      <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 border-t border-white/10 py-7 text-[13.5px] text-white/70`}>
        <p>© {new Date().getFullYear()} Rekordly. All rights reserved.</p>
        {/* Replace with your real profile links. */}
        <div className="flex gap-6"><a href="#" className="hover:text-white">LinkedIn</a><a href="#" className="hover:text-white">Instagram</a><a href="#" className="hover:text-white">X</a><a href="#" className="hover:text-white">TikTok</a></div>
      </div>
    </footer>
  );
}
