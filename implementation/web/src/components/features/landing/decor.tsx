"use client";

// Landing decoration:
// - Highlight: a key word or phrase in a heading, in brand green with a
//   hand-drawn underline that draws itself when it scrolls into view.
// - FloatingCard / FloatingAssets: small product "stickers" (a sale, an
//   invoice, stock, a naira coin) that drift gently around a hero.
// Both respect prefers-reduced-motion (globals.css turns the motion off).

import { CheckCircle, CurrencyNgn, Package, Receipt, Sparkle, TrendUp } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/** Floating stickers are switched off for now; set to true to show them again. */
export const SHOW_FLOATING_ASSETS = false;

export function Highlight({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      const frame = requestAnimationFrame(() => setDrawn(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setDrawn(true);
        observer.disconnect();
      }
    }, { threshold: 0.6 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <span ref={ref} className="relative inline-block whitespace-nowrap">
      <span
        className={`bg-clip-text text-transparent ${dark ? "bg-gradient-to-r from-[#7ee08a] to-[#c6f36b]" : "bg-gradient-to-r from-[#009e10] to-[#3cc24a]"}`}
      >
        {children}
      </span>
      <svg aria-hidden="true" viewBox="0 0 300 18" preserveAspectRatio="none" className="pointer-events-none absolute -bottom-[0.14em] left-0 h-[0.32em] w-full overflow-visible">
        <path
          d="M3 12 C 60 4, 120 3, 170 8 S 260 14, 297 6"
          fill="none"
          stroke={dark ? "#fa8901" : "#fa8901"}
          strokeWidth="5"
          strokeLinecap="round"
          pathLength={1}
          className="landing-draw"
          style={{ strokeDasharray: 1, strokeDashoffset: drawn ? 0 : 1 }}
        />
      </svg>
    </span>
  );
}

export function FloatingCard({ children, className = "", delay = 0, rotate = 0 }: { children: ReactNode; className?: string; delay?: number; rotate?: number }) {
  return (
    <div aria-hidden="true" className={`pointer-events-none absolute z-0 ${className}`} style={{ "--float-rotate": `${rotate}deg` } as CSSProperties}>
      <div className="landing-float" style={{ animationDelay: `${delay}ms` }}>
        {children}
      </div>
    </div>
  );
}

const sticker = "flex items-center gap-2.5 rounded-2xl border border-white/70 bg-white/80 px-3 py-2.5 shadow-[0_12px_30px_-12px_rgba(6,61,24,0.28)] backdrop-blur-md dark:border-white/10 dark:bg-[#0f1a12]/80";

/** The four stickers around the landing hero headline. */
export function HeroFloatingAssets() {
  if (!SHOW_FLOATING_ASSETS) return null;
  return (
    <>
      <FloatingCard className="-top-[8%] left-[4%] hidden md:block lg:left-[9%]" rotate={-8}>
        <div className={sticker}>
          <span className="grid size-9 place-items-center rounded-xl bg-primary text-white"><Receipt size={18} weight="fill" /></span>
          <span className="text-left">
            <span className="block text-[12.5px] font-semibold text-foreground">Invoice paid</span>
            <span className="block text-[11.5px] text-muted">INV-0042 · ₦120,000</span>
          </span>
        </div>
      </FloatingCard>

      <FloatingCard className="-top-24 left-[60%] hidden lg:block" delay={900} rotate={10}>
        <span className="grid size-12 place-items-center rounded-full bg-gradient-to-br from-[#ffb648] to-[#fa8901] text-white shadow-[0_10px_24px_-8px_rgba(250,137,1,0.6)]">
          <CurrencyNgn size={24} weight="bold" />
        </span>
      </FloatingCard>

      <FloatingCard className="top-[8%] right-[3%] hidden md:block lg:right-[7%]" delay={400} rotate={6}>
        <div className={sticker}>
          <span className="grid size-9 place-items-center rounded-full bg-primary/12 text-primary"><CheckCircle size={20} weight="fill" /></span>
          <span className="text-left">
            <span className="block text-[13px] font-semibold text-foreground">+₦45,000</span>
            <span className="block text-[11.5px] text-muted">Sale recorded</span>
          </span>
          <TrendUp size={16} className="ml-1 text-primary" weight="bold" />
        </div>
      </FloatingCard>

      <FloatingCard className="top-[72%] left-[10%] hidden lg:block xl:left-[15%]" delay={1500} rotate={-5}>
        <div className={`${sticker} py-2`}>
          <span className="grid size-8 place-items-center rounded-lg bg-[#fff3e0] text-[#dc7801] dark:bg-[#fa8901]/15"><Package size={16} weight="fill" /></span>
          <span className="text-[12px] font-medium text-foreground">Rice 50kg · <span className="text-[#dc7801]">6 left</span></span>
        </div>
      </FloatingCard>
    </>
  );
}

/** Stickers around the beta page headline. */
export function BetaFloatingAssets() {
  if (!SHOW_FLOATING_ASSETS) return null;
  return (
    <>
      <FloatingCard className="top-[8%] left-[8%] hidden md:block lg:left-[14%]" rotate={-9}>
        <div className={sticker}>
          <span className="grid size-9 place-items-center rounded-xl bg-primary text-white"><Sparkle size={18} weight="fill" /></span>
          <span className="text-left">
            <span className="block text-[12.5px] font-semibold text-foreground">&ldquo;Sold 3 bags of rice&rdquo;</span>
            <span className="block text-[11.5px] text-muted">Recorded by Rekordly AI</span>
          </span>
        </div>
      </FloatingCard>
      <FloatingCard className="top-[14%] right-[8%] hidden md:block lg:right-[15%]" delay={600} rotate={8}>
        <span className="grid size-12 place-items-center rounded-full bg-gradient-to-br from-[#ffb648] to-[#fa8901] text-white shadow-[0_10px_24px_-8px_rgba(250,137,1,0.6)]">
          <CurrencyNgn size={24} weight="bold" />
        </span>
      </FloatingCard>
      <FloatingCard className="top-[52%] right-[6%] hidden lg:block xl:right-[12%]" delay={1200} rotate={5}>
        <div className={sticker}>
          <span className="grid size-9 place-items-center rounded-full bg-primary/12 text-primary"><CheckCircle size={20} weight="fill" /></span>
          <span className="text-left">
            <span className="block text-[12.5px] font-semibold text-foreground">You&apos;re #128 on the list</span>
            <span className="block text-[11.5px] text-muted">Early access</span>
          </span>
        </div>
      </FloatingCard>
      <FloatingCard className="top-[56%] left-[7%] hidden lg:block xl:left-[13%]" delay={1800} rotate={-6}>
        <div className={`${sticker} py-2`}>
          <span className="grid size-8 place-items-center rounded-lg bg-[#fff3e0] text-[#dc7801] dark:bg-[#fa8901]/15"><Receipt size={16} weight="fill" /></span>
          <span className="text-[12px] font-medium text-foreground">Receipt sent on WhatsApp</span>
        </div>
      </FloatingCard>
    </>
  );
}
