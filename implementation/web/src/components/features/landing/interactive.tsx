"use client";

// The two interactive landing pieces from the reference:
// - FeatureShowcase: a big grey UI card beside a photo card, with tabs under
//   them that switch the UI (auto-advancing, with a progress bar).
// - FeatureCarousel: a horizontal row of feature cards with prev/next arrows.

import { CaretLeft, CaretRight } from "@phosphor-icons/react";
import Image from "next/image";
/* eslint-disable @next/next/no-img-element -- remote placeholder images, swapped for local files later */
import { useEffect, useRef, useState, type ReactNode } from "react";

export interface ShowcaseTab {
  label: string;
  /** A rendered icon, e.g. <ShoppingCart size={15} /> (components can't cross to the client). */
  icon: ReactNode;
  ui: ReactNode;
}

export function FeatureShowcase({ tabs, photo, photoAlt, caption, captionBy }: { tabs: ShowcaseTab[]; photo?: string; photoAlt?: string; caption: string; captionBy: string }) {
  const [active, setActive] = useState(0);
  // Auto-advance like the reference; a click resets the timer.
  useEffect(() => {
    if (tabs.length < 2) return;
    const timer = window.setTimeout(() => setActive((current) => (current + 1) % tabs.length), 6000);
    return () => window.clearTimeout(timer);
  }, [active, tabs.length]);

  return (
    <div>
      <div className="grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="relative h-[420px] overflow-hidden rounded-[22px] bg-surface-tertiary sm:h-[480px] lg:h-[560px]">
          {tabs.map((tab, index) => (
            <div
              key={tab.label}
              aria-hidden={index !== active}
              className={`absolute inset-0 flex items-end justify-center transition-all duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${index === active ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 opacity-0"}`}
            >
              {tab.ui}
            </div>
          ))}
        </div>
        <figure className="relative h-[420px] overflow-hidden rounded-[22px] bg-[#063d18] sm:h-[480px] lg:h-[560px]">
          {photo ? (
            <>
              <img src={photo} alt={photoAlt ?? ""} className="absolute inset-0 h-full w-full object-cover" />
              <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
            </>
          ) : (
            // No photo: a plain brand-green card with a soft glow.
            <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(120%_80%_at_100%_0%,rgba(0,158,16,0.45),transparent_60%)]" />
          )}
          <span className="absolute top-6 left-6 inline-flex items-center gap-2 text-[22px] font-semibold tracking-[-0.03em] text-white">
            <Image src="/logo.png" alt="" width={26} height={26} className="rounded-md" />Rekordly
          </span>
          <figcaption className="absolute right-6 bottom-6 left-6 text-white">
            <p className="text-[22px] leading-[1.25] tracking-[-0.01em] sm:text-[24px]">{caption}</p>
            <p className="mt-4 text-[14px] text-white/70">{captionBy}</p>
          </figcaption>
        </figure>
      </div>
      <div className="mt-5 flex items-center justify-between gap-4">
        <div role="tablist" aria-label="Features" className="flex items-center gap-5">
          {tabs.map((tab, index) => {
            return (
              <button key={tab.label} type="button" role="tab" aria-selected={index === active} onClick={() => setActive(index)}
                className={`inline-flex cursor-pointer items-center gap-1.5 text-[14px] transition-colors ${index === active ? "text-primary" : "text-muted hover:text-foreground"}`}>
                {tab.icon}{tab.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-1.5" aria-hidden="true">
          {tabs.map((tab, index) => (
            <span key={tab.label} className={`relative h-1.5 overflow-hidden rounded-full bg-border transition-all ${index === active ? "w-10" : "w-5"}`}>
              {index === active ? <span key={active} className="absolute inset-y-0 left-0 rounded-full bg-primary [animation:landing-progress_6s_linear_forwards]" /> : null}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export interface CarouselCard {
  title: string;
  text: string;
  ui: ReactNode;
}

export function FeatureCarousel({ cards }: { cards: CarouselCard[] }) {
  const track = useRef<HTMLDivElement>(null);
  const scroll = (direction: 1 | -1) => {
    const element = track.current;
    if (!element) return;
    const card = element.querySelector<HTMLElement>("[data-card]");
    element.scrollBy({ left: direction * ((card?.offsetWidth ?? 320) + 20), behavior: "smooth" });
  };
  return (
    <div>
      <div ref={track} className="-mx-5 flex snap-x snap-mandatory gap-5 overflow-x-auto scroll-smooth scroll-px-5 px-5 pb-2 [scrollbar-width:none] sm:-mx-8 sm:scroll-px-8 sm:px-8 [&::-webkit-scrollbar]:hidden">
        {cards.map((card) => (
          <article key={card.title} data-card className="w-[300px] shrink-0 snap-start sm:w-[340px]">
            <div className="flex h-[260px] items-end justify-center overflow-hidden rounded-[18px] bg-surface-tertiary">{card.ui}</div>
            <h3 className="mt-5 text-[18px] font-medium tracking-[-0.02em]">{card.title}</h3>
            <p className="mt-1.5 text-[15px] leading-relaxed text-muted">{card.text}</p>
          </article>
        ))}
      </div>
      <div className="mt-8 flex gap-2">
        <button type="button" aria-label="Previous" onClick={() => scroll(-1)} className="grid size-10 cursor-pointer place-items-center rounded-full bg-surface-tertiary text-foreground transition-colors hover:bg-border"><CaretLeft size={16} /></button>
        <button type="button" aria-label="Next" onClick={() => scroll(1)} className="grid size-10 cursor-pointer place-items-center rounded-full bg-surface-tertiary text-foreground transition-colors hover:bg-border"><CaretRight size={16} /></button>
      </div>
    </div>
  );
}
