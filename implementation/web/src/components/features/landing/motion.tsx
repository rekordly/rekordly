"use client";

// Landing motion, matching the reference: sections fade up out of a soft blur
// as they scroll in, the hero headline reveals word by word, and stat numbers
// count up. Respects prefers-reduced-motion (everything shows at once).

import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from "react";

function useInView<T extends Element>(threshold = 0.18) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === "undefined" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const frame = requestAnimationFrame(() => setSeen(true));
      return () => cancelAnimationFrame(frame);
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setSeen(true);
        observer.disconnect();
      }
    }, { threshold, rootMargin: "0px 0px -8% 0px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [threshold]);
  return { ref, seen };
}

const hidden: CSSProperties = { opacity: 0, transform: "translateY(28px)", filter: "blur(10px)" };
const shown: CSSProperties = { opacity: 1, transform: "translateY(0)", filter: "blur(0)" };

/** Fade up from a soft blur when scrolled into view. */
export function Reveal({ children, delay = 0, as: Tag = "div", className = "" }: { children: ReactNode; delay?: number; as?: ElementType; className?: string }) {
  const { ref, seen } = useInView<HTMLDivElement>();
  return (
    <Tag
      ref={ref}
      className={className}
      style={{ ...(seen ? shown : hidden), transition: `opacity 0.9s cubic-bezier(0.22,1,0.36,1) ${delay}ms, transform 0.9s cubic-bezier(0.22,1,0.36,1) ${delay}ms, filter 0.9s cubic-bezier(0.22,1,0.36,1) ${delay}ms` }}
    >
      {children}
    </Tag>
  );
}

/** Each word rises out of a blur in turn (hero and big headings). */
export function WordReveal({ lines, className = "", start = 0, step = 70 }: { lines: string[]; className?: string; start?: number; step?: number }) {
  const { ref, seen } = useInView<HTMLHeadingElement>(0.1);
  let index = 0;
  return (
    <span ref={ref} className={className} aria-label={lines.join(" ")}>
      {lines.map((line) => (
        <span key={line} className="block" aria-hidden="true">
          {line.split(" ").map((word, wordIndex) => {
            const delay = start + index++ * step;
            return (
              <span key={`${word}-${wordIndex}`} className="inline-block whitespace-pre"
                style={{ ...(seen ? shown : { opacity: 0, transform: "translateY(0.4em)", filter: "blur(12px)" }), transition: `opacity 0.8s ease ${delay}ms, transform 0.8s cubic-bezier(0.22,1,0.36,1) ${delay}ms, filter 0.8s ease ${delay}ms` }}>
                {word}{wordIndex < line.split(" ").length - 1 ? " " : ""}
              </span>
            );
          })}
        </span>
      ))}
    </span>
  );
}

/** Counts from 0 to the value when it scrolls into view ("47%", "3.2x", "₦0"). */
export function CountUp({ value, prefix = "", suffix = "", decimals = 0, duration = 1600 }: { value: number; prefix?: string; suffix?: string; decimals?: number; duration?: number }) {
  const { ref, seen } = useInView<HTMLSpanElement>(0.4);
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (!seen) return;
    let frame = 0;
    const startAt = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - startAt) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setCurrent(value * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [seen, value, duration]);
  return (
    <span ref={ref} className="tabular-nums" aria-label={`${prefix}${value.toFixed(decimals)}${suffix}`}>
      {prefix}{current.toFixed(decimals)}{suffix}
    </span>
  );
}
