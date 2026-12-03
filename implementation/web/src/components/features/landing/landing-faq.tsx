// FAQ block shared by the home and pricing pages.

import { CaretRight, Plus } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

import { Highlight } from "./decor";
import { fade, h40 } from "./landing-styles";
import { Reveal } from "./motion";

export const LANDING_FAQS = [
  { q: "What is Rekordly?", a: "Rekordly is one app for your sales, stock, invoices, expenses, payroll and personal money. It keeps the books correct in the background so you don't need to know accounting." },
  { q: "Can I try Rekordly for free?", a: "Yes. The Free plan has 100 records a month with no card needed. Upgrade only when you need more records, staff logins or features like POS and stock." },
  { q: "Can I have personal and business spaces?", a: "Yes. Each space keeps its own accounts and records, and one plan covers your personal money and your businesses." },
  { q: "Which payments do you support?", a: "Cash, transfer, card and POS at the till, plus online payment through Paystack on your store and invoices." },
  { q: "Is my customers' card information stored?", a: "No. Card payments are handled by the payment provider. Rekordly only records that a payment was made." },
];

export function LandingFaq({ items = LANDING_FAQS }: { items?: { q: string; a: string }[] }) {
  return (
    <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-20 bg-gradient-to-b from-surface to-surface-secondary py-28">
      <div className="mx-auto w-full max-w-[680px] px-5">
        <Reveal className="text-center">
          <span className="inline-flex rounded-full border border-border px-3 py-1 text-[12.5px] text-muted">FAQ&apos;s</span>
          <h2 id="faq-heading" className={`mx-auto mt-4 max-w-md ${h40} ${fade}`}>Common questions, <Highlight>simple answers</Highlight></h2>
          <div className="mt-5">
            <Link href="/beta" className="group inline-flex items-center gap-2 text-[14px] font-medium text-foreground">
              Join the beta
              <span className="grid size-5 place-items-center rounded-full bg-primary text-white transition-transform group-hover:translate-x-0.5"><CaretRight size={10} weight="bold" /></span>
            </Link>
          </div>
        </Reveal>
        <Reveal delay={120} className="mt-12 divide-y divide-border border-y border-border">
          {items.map(({ q, a }) => (
            <details key={q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-[16px] focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                {q}
                <Plus size={18} className="shrink-0 transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none" />
              </summary>
              <p className="mt-3 max-w-prose text-[15px] leading-[1.6] text-muted">{a}</p>
            </details>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
