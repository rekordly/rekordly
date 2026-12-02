// Landing visuals in the reference style: a cinematic photo (scene) with a
// frosted-glass product widget floating on it. Scenes are placeholders until
// real photos arrive: swap the path in SCENES (one line each).

import Image from "next/image";
import type { ReactNode } from "react";

/** Every photo slot on the landing page. Replace each placeholder .svg with a real image. */
export const SCENES = {
  hero: "/landing/scenes/hero.svg",
  cta: "/landing/scenes/cta.svg",
  feature1: "/landing/scenes/feature-1.svg",
  feature2: "/landing/scenes/feature-2.svg",
  feature3: "/landing/scenes/feature-3.svg",
  showcase1: "/landing/scenes/showcase-1.svg",
  showcase2: "/landing/scenes/showcase-2.svg",
  showcase3: "/landing/scenes/showcase-3.svg",
  team: "/landing/scenes/team.svg",
  compare: "/landing/scenes/compare.svg",
} as const;

export function Scene({ src, alt = "", className = "", children, priority = false }: { src: string; alt?: string; className?: string; children?: ReactNode; priority?: boolean }) {
  return (
    <div className={`relative isolate overflow-hidden ${className}`}>
      <Image src={src} alt={alt} fill sizes="(max-width: 768px) 100vw, 640px" className="-z-10 object-cover" priority={priority} unoptimized={src.endsWith(".svg")} />
      {children}
    </div>
  );
}

const glass = "rounded-[22px] border border-white/12 bg-[#0c1426]/55 text-white shadow-[0_24px_60px_-20px_rgba(0,0,0,0.6)] backdrop-blur-xl";

/* ---------------------------- small feature widgets --------------------------- */

export function SalesWidget() {
  const bars = [62, 44, 78, 36, 70, 54, 88];
  return (
    <div className={`${glass} flex w-[86%] items-end justify-between gap-4 p-5`}>
      <div>
        <p className="text-[15px] font-medium">Today&apos;s sales</p>
        <div className="mt-6 flex gap-6">
          <div><span className="block size-2.5 rounded-full bg-white/50" /><p className="mt-1.5 text-[11px] text-white/60">Cash</p><p className="text-[22px] font-medium tracking-[-0.02em]">₦184k</p></div>
          <div><span className="block size-2.5 rounded-full bg-white" /><p className="mt-1.5 text-[11px] text-white/60">Transfer</p><p className="text-[22px] font-medium tracking-[-0.02em]">₦312k</p></div>
        </div>
      </div>
      <div className="flex h-24 items-end gap-1.5">
        {bars.map((height, index) => (
          <span key={index} className="relative w-1.5 overflow-hidden rounded-full bg-white/15" style={{ height: "100%" }}>
            <span className="absolute inset-x-0 bottom-0 rounded-full bg-white" style={{ height: `${height}%` }} />
          </span>
        ))}
      </div>
    </div>
  );
}

export function TargetWidget() {
  return (
    <div className={`${glass} w-[80%] p-5`}>
      <div className="flex items-center justify-between">
        <p className="text-[15px] font-medium">Monthly target</p>
        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px]">Nov</span>
      </div>
      <p className="mt-5 text-[30px] leading-none font-medium tracking-[-0.03em]">₦2.4M <span className="text-[14px] text-white/55">of ₦3M</span></p>
      <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-white/15"><div className="h-full w-[80%] rounded-full bg-white" /></div>
      <div className="mt-3 flex justify-between text-[11.5px] text-white/60"><span>80% reached</span><span>6 days left</span></div>
    </div>
  );
}

export function SpendWidget() {
  const rows = [["Stock", 48], ["Rent", 22], ["Fuel", 14], ["Data", 9]] as const;
  return (
    <div className={`${glass} w-[80%] p-5`}>
      <p className="text-[15px] font-medium">Where money went</p>
      <div className="mt-4 space-y-3">
        {rows.map(([label, share]) => (
          <div key={label}>
            <div className="flex justify-between text-[12px]"><span className="text-white/75">{label}</span><span>{share}%</span></div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-white" style={{ width: `${share * 1.8}%` }} /></div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------ showcase widgets ------------------------------ */

export function WeekSalesWidget() {
  const days = [["SUN", 28], ["MON", 46], ["TUE", 68], ["WED", 72], ["THU", 88], ["FRI", 60], ["SAT", 60]] as const;
  return (
    <div className={`${glass} w-[66%] p-6`}>
      <div className="flex items-center justify-between">
        <p className="text-[17px] font-medium">Sales</p>
        <span className="grid size-8 place-items-center rounded-full border border-white/25 text-[13px]">···</span>
      </div>
      <div className="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-white/10 p-1 text-center text-[12px]">
        {["1W", "1M", "3M", "1Y"].map((period, index) => (
          <span key={period} className={`rounded-lg py-1.5 ${index === 0 ? "bg-white text-[#0c1426]" : "text-white/70"}`}>{period}</span>
        ))}
      </div>
      <p className="mt-5 text-[12px] text-white/60">This week</p>
      <div className="mt-1 flex items-end justify-between">
        <p className="text-[38px] leading-none font-medium tracking-[-0.03em]">₦1.24M</p>
        <span className="rounded-full bg-white/12 px-3 py-1 text-[12px]">+14%</span>
      </div>
      <div className="mt-5 flex h-24 items-end gap-2 border-t border-dashed border-white/20 pt-2">
        {days.map(([day, height], index) => (
          <div key={day} className="flex flex-1 flex-col items-center gap-1.5">
            <span className={`w-full rounded-md ${index === 2 ? "bg-white" : "bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.18)_0_3px,rgba(255,255,255,0.06)_3px_7px)]"}`} style={{ height: `${height}px` }} />
            <span className="text-[9.5px] text-white/55">{day}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DocumentFlowWidget() {
  const steps = [["Quote", "QT-0042", "Sent"], ["Invoice", "INV-0118", "Part paid"], ["Receipt", "RC-0231", "Paid"]] as const;
  return (
    <div className={`${glass} w-[66%] p-6`}>
      <div className="flex items-center justify-between">
        <p className="text-[17px] font-medium">Ada Stores</p>
        <span className="grid size-8 place-items-center rounded-full border border-white/25 text-[13px]">···</span>
      </div>
      <p className="mt-5 text-[12px] text-white/60">Job total</p>
      <p className="mt-1 text-[36px] leading-none font-medium tracking-[-0.03em]">₦450,000</p>
      <div className="mt-6 space-y-2">
        {steps.map(([kind, number, status], index) => (
          <div key={kind} className={`flex items-center justify-between rounded-xl px-3.5 py-2.5 text-[13px] ${index === 2 ? "bg-white text-[#0c1426]" : "bg-white/10"}`}>
            <span className="font-medium">{kind} <span className={index === 2 ? "text-[#0c1426]/55" : "text-white/50"}>{number}</span></span>
            <span className="text-[12px]">{status}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimeSavedWidget() {
  return (
    <div className={`${glass} w-[66%] p-6`}>
      <div className="flex items-center justify-between">
        <p className="text-[17px] font-medium">To record a sale</p>
        <span className="grid size-8 place-items-center rounded-full border border-white/25 text-[13px]">···</span>
      </div>
      <p className="mt-5 text-[54px] leading-none font-medium tracking-[-0.04em]">1 tap</p>
      <p className="mt-2 max-w-[200px] text-[13px] text-white/65">Type what happened, then confirm the draft.</p>
      <div className="mt-6 grid grid-cols-2 items-end gap-3">
        <div className="rounded-2xl bg-white/10 p-2">
          <p className="py-1.5 text-center text-[12px] text-white/70">Notebook</p>
          <div className="h-32 rounded-xl bg-white/35" />
        </div>
        <div className="rounded-2xl bg-white/10 p-2">
          <p className="py-1.5 text-center text-[12px] text-white/70">Rekordly</p>
          <div className="h-8 rounded-xl bg-white" />
        </div>
      </div>
    </div>
  );
}
