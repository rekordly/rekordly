import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

import { BetaWaitlistForm } from "@/components/features/landing/beta-waitlist-form";
import { BetaFloatingAssets, Highlight } from "@/components/features/landing/decor";
import { fade } from "@/components/features/landing/landing-styles";

export const metadata: Metadata = {
  title: "Join the beta | Rekordly",
  description: "Get early access to Rekordly: sales, stock, invoices and money in one simple app for Nigerian businesses.",
};

// Waitlist page after the reference (Halon): logo and Contact on top, a big
// centred headline, one email field, and a soft striped band underneath, in
// Rekordly's green.

export default function BetaPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-surface text-foreground antialiased">
      <header className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between px-5 sm:px-8">
        <Link href="/" aria-label="Rekordly home" className="inline-flex items-center gap-2 text-[20px] font-semibold tracking-[-0.03em]">
          <Image src="/logo.png" alt="" width={24} height={24} className="rounded-md" />
          Rekordly
        </Link>
        <Link href="/contact" className="text-[14px] text-muted transition-colors hover:text-foreground">Contact</Link>
      </header>

      <main id="main-content" className="flex flex-1 flex-col">
        <section className="relative px-5 pt-16 pb-14 text-center sm:pt-24">
          <BetaFloatingAssets />
          <div className="relative z-10">
          <span className="inline-flex items-center gap-2 rounded-full border border-border px-3 py-1 text-[12.5px] text-muted">
            <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
            Early access
          </span>
          <h1 className={`mx-auto mt-5 max-w-[760px] text-[44px] leading-[1.05] font-semibold tracking-[-2px] sm:text-[72px] sm:tracking-[-3.6px] ${fade}`}>
            Made for the business that <Highlight>really matters.</Highlight>
          </h1>
          <p className="mx-auto mt-5 max-w-[420px] text-[17px] leading-[1.5] text-muted">
            Sales, stock, invoices and money in <span className="font-semibold text-foreground">one simple app</span>. No spreadsheets to set up, no notebooks to lose.
          </p>
          <BetaWaitlistForm />
          </div>
        </section>

        {/* Soft striped band, like the reference's gradient block. */}
        <div aria-hidden="true" className="relative mt-auto h-[300px] overflow-hidden bg-[#e9f7eb] sm:h-[420px] dark:bg-[#07210f]">
          <div
            className="absolute -inset-x-20 inset-y-0 blur-[18px]"
            style={{
              backgroundImage: "repeating-linear-gradient(90deg, rgba(0,158,16,0.55) 0 22px, rgba(0,158,16,0) 22px 64px)",
              maskImage: "linear-gradient(115deg, transparent 18%, black 42%, black 58%, transparent 82%)",
              WebkitMaskImage: "linear-gradient(115deg, transparent 18%, black 42%, black 58%, transparent 82%)",
            }}
          />
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-surface to-transparent" />
        </div>
      </main>
    </div>
  );
}
