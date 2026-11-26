"use client";

// Spotlight for Get started: when the URL has ?tour=<step>, dim the page and
// highlight the button to press (the page's primary action, marked with
// data-tour="primary", or a step-specific data-tour target), with a short tip.

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { findStep } from "@/lib/get-started";

type Box = { top: number; left: number; width: number; height: number };

function findTarget(key: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-tour="${key}"]`) ?? document.querySelector<HTMLElement>('[data-tour="primary"]');
}

export function TourSpotlight() {
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const key = params.get("tour");
  const step = findStep(key);
  const [box, setBox] = useState<Box | null>(null);
  const [searched, setSearched] = useState(false);
  const [closedFor, setClosedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let element: HTMLElement | null = null;
    let tries = 0;
    let frame = 0;
    const measure = () => {
      if (!element) return;
      const rect = element.getBoundingClientRect();
      setBox({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
    };
    // Pages load their data first, so wait for the button to appear.
    const poll = window.setInterval(() => {
      tries += 1;
      element = findTarget(key);
      if (element && element.getBoundingClientRect().width > 0) {
        window.clearInterval(poll);
        element.scrollIntoView({ block: "center", behavior: "smooth" });
        // Pressing the highlighted button ends the tour (it may open a drawer, not a page).
        element.addEventListener("click", () => setClosedFor(`${pathname}:${key}`), { once: true });
        frame = window.setTimeout(measure, 350);
        setSearched(true);
      } else if (tries > 40) {
        window.clearInterval(poll);
        setSearched(true);
      }
    }, 150);
    const onMove = () => measure();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(frame);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
      setBox(null);
      setSearched(false);
    };
  }, [key, pathname]);

  if (!key || !step || !searched || closedFor === `${pathname}:${key}`) return null;
  const dismiss = () => router.replace(pathname, { scroll: false });
  const pad = 6;
  const below = box ? box.top + box.height + 180 < window.innerHeight : true;

  return (
    <div className="pointer-events-none fixed inset-0 z-[60]" role="dialog" aria-label={step.title}>
      {box ? (
        <div
          className="absolute rounded-full ring-2 ring-primary transition-all duration-200"
          style={{ top: box.top - pad, left: box.left - pad, width: box.width + pad * 2, height: box.height + pad * 2, boxShadow: "0 0 0 9999px rgba(10, 12, 10, 0.45)" }}
        />
      ) : (
        <div className="absolute inset-0 bg-black/40" />
      )}
      <div
        className="pointer-events-auto absolute w-[min(320px,calc(100vw-32px))] rounded-2xl border border-border bg-overlay p-4 shadow-xl"
        style={box
          ? { top: below ? box.top + box.height + pad + 12 : undefined, bottom: below ? undefined : window.innerHeight - box.top + pad + 12, left: Math.max(16, Math.min(box.left + box.width - 320, window.innerWidth - 336)) }
          : { top: 96, left: "50%", transform: "translateX(-50%)" }}
      >
        <p className="text-[14px] font-semibold">{step.title}</p>
        <p className="mt-1 text-[13px] text-muted">{box ? `${step.tip} Tap the highlighted button.` : step.tip}</p>
        <div className="mt-3 flex justify-end">
          <button type="button" onClick={dismiss} className="h-8 cursor-pointer rounded-full bg-primary px-3.5 text-[12.5px] font-semibold text-white hover:bg-primary-hover">Got it</button>
        </div>
      </div>
    </div>
  );
}
