"use client";

// The dark-band screenshot leans back and straightens as it scrolls into view,
// as on the reference. Respects prefers-reduced-motion (stays flat).

import { useEffect, useRef, useState, type ReactNode } from "react";

export function TiltOnScroll({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState(1);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const element = ref.current;
        if (!element) return;
        // 0 when the top edge enters at the bottom of the screen, 1 once it reaches ~40% from the top.
        const top = element.getBoundingClientRect().top;
        const height = window.innerHeight;
        setProgress(Math.min(Math.max((height - top) / (height * 0.6), 0), 1));
      });
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  const rest = 1 - progress;
  return (
    <div ref={ref} className={className} style={{ perspective: "1400px" }}>
      <div
        className="will-change-transform"
        style={{ transform: `rotateX(${rest * 24}deg) scale(${0.92 + progress * 0.08})`, transformOrigin: "50% 100%" }}
      >
        {children}
      </div>
    </div>
  );
}
