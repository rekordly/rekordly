"use client";

// Top bar, as on the reference: a full-width glass bar (80% white + blur).
// It switches to a dark glass bar while it sits over a dark section (any
// element marked data-nav="dark"). Phones get the logo, "Try" and a menu button.

import { CaretRight, List, X } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ThemeToggle } from "@/components/ui/theme-toggle";

const LINKS = [
  ["/#product", "Product"],
  ["/#pricing", "Pricing"],
  ["/#faq", "FAQ"],
  ["/contact", "Contact"],
] as const;

export function LandingNav() {
  const [onDark, setOnDark] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    // Is the bar (top ~64px) over a dark section right now?
    const check = () => {
      const probe = 40;
      const dark = [...document.querySelectorAll<HTMLElement>('[data-nav="dark"]')].some((section) => {
        const rect = section.getBoundingClientRect();
        return rect.top <= probe && rect.bottom >= probe;
      });
      setOnDark(dark);
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, []);

  const text = onDark ? "text-white/75 hover:text-white" : "text-muted hover:text-foreground";
  const cta = onDark ? "bg-primary text-white hover:bg-primary-hover" : "bg-[#121517] text-white dark:bg-white dark:text-[#121517]";

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 backdrop-blur-[10px] transition-colors duration-300 ${
        onDark ? "bg-[#063d18]/80 text-white" : "bg-surface/80 text-foreground"
      }`}
    >
      <div className="mx-auto flex h-16 w-full max-w-[1200px] items-center justify-between gap-4 px-5 sm:px-8">
        <Link href="/" aria-label="Rekordly home" className="inline-flex shrink-0 items-center gap-2 text-[22px] font-semibold tracking-[-0.03em]">
          <Image src="/logo.png" alt="" width={26} height={26} className="rounded-md" />
          Rekordly
        </Link>
        <nav aria-label="Main navigation" className="hidden items-center gap-7 text-[14px] md:flex">
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} className={`transition-colors ${text}`}>{label}</a>
          ))}
        </nav>
        <div className="flex items-center gap-1.5">
          <div className={`hidden md:block ${onDark ? "[&_button]:text-white/80 [&_button:hover]:bg-white/10" : ""}`}><ThemeToggle /></div>
          <Link href="/login" className={`hidden h-10 items-center px-3 text-[14px] transition-colors md:inline-flex ${text}`}>Sign in</Link>
          <Link href="/login" className={`inline-flex h-10 items-center gap-1 rounded-full px-4 text-[14px] font-medium transition-all hover:-translate-y-px ${cta}`}>
            <span className="md:hidden">Try free</span><span className="hidden md:inline">Try Rekordly free</span> <CaretRight size={13} weight="bold" />
          </Link>
          <button type="button" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((value) => !value)}
            className={`grid size-10 cursor-pointer place-items-center rounded-full md:hidden ${onDark ? "hover:bg-white/10" : "hover:bg-surface-secondary"}`}>
            {open ? <X size={20} /> : <List size={20} />}
          </button>
        </div>
      </div>
      {open ? (
        <nav aria-label="Mobile navigation" className={`border-t px-5 pt-2 pb-5 md:hidden ${onDark ? "border-white/10" : "border-border"}`}>
          {LINKS.map(([href, label]) => (
            <a key={href} href={href} onClick={() => setOpen(false)} className="block py-3 text-[16px] font-medium">{label}</a>
          ))}
          <div className="mt-2 flex items-center justify-between">
            <Link href="/login" className="text-[15px] font-medium">Sign in</Link>
            <ThemeToggle />
          </div>
        </nav>
      ) : null}
    </header>
  );
}
