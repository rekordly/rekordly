"use client";

// Top bar, glassmorphism style:
// - At the very top it is a full-width frosted bar.
// - Once you scroll it lifts into a floating, rounded glass panel (blur,
//   saturation, a thin light border and a soft shadow).
// - Over dark sections (any element marked data-nav="dark") the glass turns
//   deep green with white text.
// - On phones the menu button drops a glass panel down from the bar, with a
//   dimmed, blurred backdrop. Escape, a tap outside or a link closes it.

import { CaretRight, List, X } from "@phosphor-icons/react";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ThemeToggle } from "@/components/ui/theme-toggle";

const LINKS = [
  ["/#product", "Product"],
  ["/pricing", "Pricing"],
  ["/#faq", "FAQ"],
  ["/contact", "Contact"],
] as const;

export function LandingNav() {
  const [onDark, setOnDark] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const check = () => {
      setScrolled(window.scrollY > 12);
      // Is the bar (top ~64px) over a dark section right now?
      const probe = 40;
      setOnDark([...document.querySelectorAll<HTMLElement>('[data-nav="dark"]')].some((section) => {
        const rect = section.getBoundingClientRect();
        return rect.top <= probe && rect.bottom >= probe;
      }));
    };
    check();
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      window.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, []);

  // Close the phone menu with Escape, or when the screen grows past phone size.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    const wide = window.matchMedia("(min-width: 768px)");
    const onWide = () => { if (wide.matches) setOpen(false); };
    window.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      window.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
    };
  }, [open]);

  const floating = scrolled || open;
  const glass = onDark
    ? "border-white/15 bg-[#063d18]/55 text-white shadow-[0_10px_40px_-12px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]"
    : "border-white/70 bg-white/55 text-foreground shadow-[0_10px_40px_-12px_rgba(15,23,42,0.18),inset_0_1px_0_rgba(255,255,255,0.8)] dark:border-white/10 dark:bg-[#0c110d]/55 dark:shadow-[0_10px_40px_-12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.06)]";
  const text = onDark ? "text-white/75 hover:text-white" : "text-muted hover:text-foreground";
  const cta = onDark ? "bg-primary text-white hover:bg-primary-hover" : "bg-[#121517] text-white dark:bg-white dark:text-[#121517]";
  const iconButton = onDark ? "hover:bg-white/10" : "hover:bg-black/5 dark:hover:bg-white/10";

  return (
    <>
      {/* Dimmed, blurred backdrop behind the open phone menu. */}
      <div
        aria-hidden="true"
        onClick={() => setOpen(false)}
        className={`fixed inset-0 z-40 bg-black/20 backdrop-blur-[2px] transition-opacity duration-300 md:hidden ${open ? "opacity-100" : "pointer-events-none opacity-0"}`}
      />

      <header className={`fixed inset-x-0 top-0 z-50 transition-[padding] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${floating ? "px-3 pt-3 sm:px-5" : "px-0 pt-0"}`}>
        <div
          className={`mx-auto w-full border backdrop-blur-xl backdrop-saturate-150 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            floating ? `max-w-[1200px] rounded-[20px] ${glass}` : `max-w-full rounded-none border-x-0 border-t-0 ${onDark ? "border-b-white/10 bg-[#063d18]/40 text-white" : "border-b-black/5 bg-white/45 text-foreground dark:border-b-white/5 dark:bg-[#0c110d]/40"}`
          }`}
        >
          <div className={`mx-auto flex h-16 w-full items-center justify-between gap-4 ${floating ? "px-4 sm:px-5" : "max-w-[1200px] px-5 sm:px-8"}`}>
            <Link href="/" aria-label="Rekordly home" className="inline-flex shrink-0 items-center gap-2 text-[22px] font-semibold tracking-[-0.03em]">
              <Image src="/logo.png" alt="" width={26} height={26} className="rounded-md" />
              Rekordly
            </Link>
            <nav aria-label="Main navigation" className="hidden items-center gap-7 text-[14px] md:flex">
              {LINKS.map(([href, label]) => (
                <Link key={href} href={href} className={`transition-colors ${text}`}>{label}</Link>
              ))}
            </nav>
            <div className="flex items-center gap-1.5">
              <div className={`hidden md:block ${onDark ? "[&_button]:text-white/80 [&_button:hover]:bg-white/10" : ""}`}><ThemeToggle /></div>
              <Link href="/login" className={`hidden h-10 items-center px-3 text-[14px] transition-colors md:inline-flex ${text}`}>Sign in</Link>
              <Link href="/login" className={`inline-flex h-10 items-center gap-1 rounded-full px-4 text-[14px] font-medium transition-all hover:-translate-y-px ${cta}`}>
                <span className="md:hidden">Try free</span><span className="hidden md:inline">Try Rekordly free</span> <CaretRight size={13} weight="bold" />
              </Link>
              <button
                type="button"
                aria-label={open ? "Close menu" : "Open menu"}
                aria-expanded={open}
                aria-controls="landing-mobile-menu"
                onClick={() => setOpen((value) => !value)}
                className={`relative grid size-10 cursor-pointer place-items-center rounded-full transition-colors md:hidden ${iconButton}`}
              >
                <List size={20} className={`absolute transition-all duration-300 ${open ? "rotate-90 opacity-0" : "rotate-0 opacity-100"}`} />
                <X size={20} className={`absolute transition-all duration-300 ${open ? "rotate-0 opacity-100" : "-rotate-90 opacity-0"}`} />
              </button>
            </div>
          </div>
        </div>

        {/* Phone menu: a glass panel that drops down under the bar. */}
        <nav
          id="landing-mobile-menu"
          aria-label="Mobile navigation"
          inert={!open}
          className={`mx-auto mt-2 max-w-[1200px] origin-top overflow-hidden rounded-[20px] border backdrop-blur-xl backdrop-saturate-150 transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] md:hidden ${glass} ${
            open ? "translate-y-0 scale-100 opacity-100" : "pointer-events-none -translate-y-3 scale-[0.97] opacity-0"
          }`}
        >
          <ul className="p-2">
            {LINKS.map(([href, label], index) => (
              <li
                key={href}
                className="transition-all duration-300"
                style={{ transitionDelay: open ? `${60 + index * 40}ms` : "0ms", opacity: open ? 1 : 0, transform: open ? "translateY(0)" : "translateY(-6px)" }}
              >
                <Link
                  href={href}
                  onClick={() => setOpen(false)}
                  className={`flex items-center justify-between rounded-[14px] px-4 py-3.5 text-[16px] font-medium transition-colors ${onDark ? "hover:bg-white/10" : "hover:bg-black/5 dark:hover:bg-white/10"}`}
                >
                  {label}
                  <CaretRight size={14} className={onDark ? "text-white/50" : "text-muted"} />
                </Link>
              </li>
            ))}
          </ul>
          <div className={`flex items-center gap-2 border-t p-3 ${onDark ? "border-white/10" : "border-black/5 dark:border-white/10"}`}>
            <Link
              href="/login"
              onClick={() => setOpen(false)}
              className={`inline-flex h-11 flex-1 items-center justify-center rounded-full border text-[15px] font-medium transition-colors ${onDark ? "border-white/20 hover:bg-white/10" : "border-black/10 bg-white/50 hover:bg-white/80 dark:border-white/15 dark:bg-white/5 dark:hover:bg-white/10"}`}
            >
              Sign in
            </Link>
            <Link href="/login" onClick={() => setOpen(false)} className="inline-flex h-11 flex-1 items-center justify-center gap-1 rounded-full bg-primary text-[15px] font-medium text-white transition-colors hover:bg-primary-hover">
              Try Rekordly free <CaretRight size={13} weight="bold" />
            </Link>
            <div className={onDark ? "[&_button]:text-white/80 [&_button:hover]:bg-white/10" : ""}><ThemeToggle /></div>
          </div>
        </nav>
      </header>
    </>
  );
}
