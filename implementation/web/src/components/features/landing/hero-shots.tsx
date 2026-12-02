"use client";

// Hero product shots, as on the reference:
// - Desktop: the phone overlaps the dashboard; as you scroll they slide apart
//   (phone left, dashboard right).
// - Phones: the two shots sit side by side and you swipe sideways between them.

/* eslint-disable @next/next/no-img-element -- remote placeholder images, swapped for local files later */

import { useEffect, useRef, useState } from "react";

import { LANDING_IMAGES } from "@/lib/landing-images";

export function HeroShots() {
  const ref = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Together on load, fully apart after a short scroll (~240px), like the reference.
        const progress = Math.min(Math.max(window.scrollY / 240, 0), 1);
        setOffset(progress);
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
    };
  }, []);

  const shift = offset * 48;

  return (
    <div ref={ref}>
      {/* Phones: side by side, swipe left. */}
      <div className="-mx-5 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-2 [scrollbar-width:none] md:hidden [&::-webkit-scrollbar]:hidden">
        <img src={LANDING_IMAGES.heroPhone} alt="Rekordly on a phone" className="h-[420px] w-auto shrink-0 snap-center object-contain" />
        <img src={LANDING_IMAGES.heroDashboard} alt="Rekordly dashboard" className="h-[420px] w-auto max-w-none shrink-0 snap-center object-contain" />
      </div>

      {/* Tablet and desktop: overlapping, sliding apart on scroll. */}
      <div className="relative mx-auto hidden h-[400px] max-w-[1200px] md:block lg:h-[600px]">
        <img
          src={LANDING_IMAGES.heroDashboard}
          alt="Rekordly dashboard"
          className="absolute top-0 right-[2%] h-full w-auto max-w-none object-contain will-change-transform lg:right-[4.8%]"
          style={{ transform: `translateX(${shift}px)` }}
        />
        <img
          src={LANDING_IMAGES.heroPhone}
          alt="Rekordly on a phone"
          className="absolute top-0 left-[3%] z-10 h-full w-auto object-contain will-change-transform lg:left-[3.5%]"
          style={{ transform: `translateX(${-shift}px)` }}
        />
      </div>
    </div>
  );
}
