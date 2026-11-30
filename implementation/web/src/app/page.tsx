import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Sparkle,
} from "lucide-react";

import { LandingPricing } from "@/components/features/landing/landing-pricing";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export const metadata: Metadata = {
  title: "Rekordly | Know where your money goes",
  description: "Track sales, expenses, stock and personal spending in Rekordly. Built for Nigerian businesses, freelancers and individuals.",
};

const sectionWidth = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const action = "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus";

const workflows = [
  {
    title: "See how sales are doing",
    description: "Record sales at the counter and see what you’ve sold and how much you’ve collected.",
    image: "/landing/sales-preview.webp",
    alt: "Rekordly sales overview showing net revenue and paid sales",
    background: "bg-primary-soft",
  },
  {
    title: "Get paid for your work",
    description: "Send quotations and invoices, record part payments, and see who still owes you.",
    image: "/landing/invoice-preview.webp",
    alt: "Rekordly invoice editor with fields for an item, quantity and rate",
    background: "bg-secondary-soft",
  },
  {
    title: "Know what’s in stock",
    description: "Check quantities before selling, record stock purchases, and track what you owe suppliers.",
    image: "/landing/inventory-preview.webp",
    alt: "Rekordly inventory card showing a product, price and quantity in stock",
    background: "bg-surface-tertiary",
  },
];

const benefits = [
  { title: "See the full picture", text: "Bring sales, expenses, and stock into the same view." },
  { title: "Know what’s still due", text: "See what customers owe and what’s already been paid." },
  { title: "Keep your money separate", text: "Give business and personal records their own spaces." },
];

const audiences = [
  { title: "Retailers", text: "Record a counter sale, check stock, and see the day’s takings." },
  { title: "Freelancers", text: "Send an invoice, record a deposit, and follow up on the balance." },
  { title: "Personal finance", text: "Track salary, spending, and budgets in one place." },
];

const comparisons = [
  ["Sales written down separately from stock", "See sales and stock in one workspace"],
  ["Part payments tracked in messages", "See payments and the remaining invoice balance"],
  ["Personal and business expenses mixed together", "Keep each set of records in its own space"],
];

const questions = [
  { question: "Who is Rekordly for?", answer: "Rekordly is built for Nigerian shop owners, service businesses, freelancers, and individuals who want to track their money." },
  { question: "Can I manage personal and business money separately?", answer: "Yes. Personal and business workspaces keep their own accounts and records. You can switch between the spaces you have access to." },
  { question: "Does AI record transactions automatically?", answer: "Rekordly AI prepares a draft from what you tell it. Review the details, make any changes, and confirm before it becomes a record." },
  { question: "Can I record part payments on an invoice?", answer: "Yes. Record each payment as it comes in and see the balance that’s still due." },
];

function Brand() {
  return (
    <Link href="/" className="inline-flex shrink-0 items-center gap-2.5 font-heading text-xl font-bold tracking-tight" aria-label="Rekordly home">
      <Image src="/logo.png" alt="" width={30} height={30} className="rounded-lg" />
      Rekordly
    </Link>
  );
}

function CapturePreview() {
  return (
    <figure className="min-w-0 rounded-3xl border border-border bg-surface p-5 shadow-sm sm:p-7">
      <figcaption className="flex items-center gap-2.5 border-b border-separator pb-4 font-bold">
        <span className="grid size-9 place-items-center rounded-xl bg-primary-soft text-primary-soft-foreground"><Sparkle size={17} /></span>
        Rekordly AI
      </figcaption>
      <p className="mt-5 ml-auto w-fit rounded-2xl rounded-br-sm bg-surface-tertiary px-4 py-3 text-sm">I paid ₦15,000 for fuel from my bank account.</p>
      <div className="mt-4 rounded-2xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-bold">Expense draft</p>
          <span className="rounded-full bg-secondary-soft px-2.5 py-1 text-xs font-semibold text-secondary-soft-foreground">Needs review</span>
        </div>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-2 text-sm">
          <dt className="text-muted">Description</dt><dd className="text-right">Fuel</dd>
          <dt className="text-muted">Amount</dt><dd className="text-right font-bold tabular-nums">₦15,000</dd>
          <dt className="text-muted">Paid from</dt><dd className="text-right">Bank account</dd>
        </dl>
      </div>
      <p className="mt-4 flex items-center gap-2 text-xs text-muted"><Check size={15} className="text-primary-soft-foreground" /> Review and confirm to record the expense.</p>
    </figure>
  );
}

export default function HomePage() {
  return (
    <>
      <a href="#main-content" className="sr-only z-50 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:bg-surface focus:p-3">Skip to content</a>
      <header className="absolute inset-x-0 top-0 z-10 bg-linear-to-b from-[#07110e]/85 to-transparent text-[#f4f9f5]">
        <div className={`${sectionWidth} flex min-h-20 flex-wrap items-center justify-between gap-x-4 gap-y-0 py-3`}>
          <Brand />
          <nav aria-label="Main navigation" className="order-last flex w-full items-center justify-center gap-4 py-3 text-sm sm:gap-6 font-semibold text-white/75 md:order-0 md:w-auto md:gap-8 md:py-0">
            <a href="#benefits" className="hover:text-white">Benefits</a>
            <a href="#features" className="hover:text-white">Features</a>
            <a href="#pricing" className="hover:text-white">Pricing</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="[&_button]:text-white/90 [&_button:hover]:bg-white/10"><ThemeToggle /></div>
            <Link href="/login" className="inline-flex min-h-10 items-center rounded-full border border-white/25 px-4 text-sm font-bold transition-colors hover:bg-white/10">Sign in</Link>
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1} className="bg-background text-foreground">
        <section id="hero" aria-labelledby="hero-heading" className="relative isolate overflow-hidden bg-[#07110e] text-[#f4f9f5]">
          <Image
            src="/landing/shopkeeper.webp"
            alt="A Nigerian shop owner reviewing a sale on a tablet beside her receipt printer"
            fill
            sizes="100vw"
            className="-z-20 object-cover object-[59%_top] md:object-center"
            preload
          />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-t from-[#07110e] via-[#07110e]/70 to-[#07110e]/15 md:bg-linear-to-r md:from-[#07110e] md:via-[#07110e]/65 md:to-[#07110e]/5" />
          <div className={`${sectionWidth} flex min-h-[max(42rem,100svh)] flex-col justify-end pt-36 pb-7 md:justify-center md:pt-24 md:pb-20`}>
            <div className="max-w-xl md:max-w-[49%]">
              <h1 id="hero-heading" className="text-5xl leading-[0.98] font-bold tracking-[-0.06em] sm:text-6xl lg:text-[5.3rem]">
                Know where your <span className="text-[#b4f4b1]">money goes.</span>
              </h1>
              <p className="mt-5 max-w-md text-base leading-relaxed text-white/85 sm:text-lg">
                Track sales, expenses, and stock in one place. Built for Nigerian businesses, freelancers, and anyone managing their own money.
              </p>
              <Link href="/login" className={`${action} mt-7 bg-[#b4f4b1] text-[#112717] hover:bg-[#d2fbd0]`}>Get started <ArrowUpRight size={17} aria-hidden="true" /></Link>
            </div>
            <a href="#benefits" className="mt-12 inline-flex w-fit items-center gap-2 rounded-full border border-white/25 bg-black/25 px-4 py-2 text-sm font-semibold text-white hover:bg-black/55 md:absolute md:bottom-8">
              Explore Rekordly <ArrowDown size={15} aria-hidden="true" />
            </a>
          </div>
        </section>

        <section id="benefits" aria-labelledby="benefits-heading" className={`${sectionWidth} scroll-mt-6 py-16 sm:py-24`}>
          <h2 id="benefits-heading" className="max-w-2xl text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">Spend less time piecing your records together.</h2>
          <div className="mt-8 grid gap-6 border-y border-border py-7 sm:grid-cols-3">
            {benefits.map(({ title, text }) => (
              <div key={title}>
                <h3 className="text-xl font-bold text-primary-soft-foreground">{title}</h3>
                <p className="mt-2 text-muted">{text}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="features" aria-labelledby="features-heading" className={`${sectionWidth} scroll-mt-6 pb-16 sm:pb-24`}>
          <div className="max-w-2xl">
            <h2 id="features-heading" className="text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">A workspace for the way you earn.</h2>
            <p className="mt-3 text-lg leading-relaxed text-muted">See what came in, what went out, and what still needs your attention.</p>
          </div>
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {workflows.map(({ title, description, image, alt, background }) => (
              <article key={title} className="overflow-hidden rounded-3xl border border-border bg-surface">
                <div className={`relative aspect-[4/3] ${background}`}>
                  <Image src={image} alt={alt} fill sizes="(max-width: 767px) 100vw, 360px" className="object-contain" />
                </div>
                <div className="p-6">
                  <h3 className="text-xl font-bold">{title}</h3>
                  <p className="mt-2 leading-relaxed text-muted">{description}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section id="how-it-works" aria-labelledby="capture-heading" className="scroll-mt-6 border-y border-border bg-surface-secondary">
          <div className={`${sectionWidth} py-16 sm:py-24`}>
            <h2 id="capture-heading" className="max-w-2xl text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">From the first sale to the end of the day.</h2>
            <div className="mt-10 grid gap-6 sm:gap-10">
              <article className="grid items-center gap-7 rounded-3xl border border-border bg-surface p-5 sm:p-8 md:grid-cols-2 md:gap-12">
                <div className="md:order-last">
                  <h3 className="text-3xl font-bold tracking-tight">Record an expense in your own words.</h3>
                  <p className="mt-3 max-w-md leading-relaxed text-muted">Tell Rekordly AI what you bought or sold. It fills in a draft for you to check before anything is recorded.</p>
                  <Link href="/login" className={`${action} mt-5 bg-primary-soft text-primary-soft-foreground hover:ring-1 hover:ring-primary`}>Try Rekordly <ArrowRight size={16} aria-hidden="true" /></Link>
                </div>
                <CapturePreview />
              </article>
              <article className="grid items-center gap-7 rounded-3xl border border-border bg-surface p-5 sm:p-8 md:grid-cols-2 md:gap-12">
                <div>
                  <h3 className="text-3xl font-bold tracking-tight">Turn a finished job into an invoice.</h3>
                  <p className="mt-3 max-w-md leading-relaxed text-muted">Add what you sold, send the invoice, and record each payment as it comes in.</p>
                </div>
                <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-secondary-soft md:aspect-[1.65/1]">
                  <Image src="/landing/invoice-preview.webp" alt="Rekordly’s invoice item editor" fill sizes="(max-width: 767px) 100vw, 500px" className="object-contain" />
                </div>
              </article>
              <article className="grid items-center gap-7 rounded-3xl border border-border bg-surface p-5 sm:p-8 md:grid-cols-2 md:gap-12">
                <div className="md:order-last">
                  <h3 className="text-3xl font-bold tracking-tight">Know what needs restocking.</h3>
                  <p className="mt-3 max-w-md leading-relaxed text-muted">See each product’s price and quantity on hand before you record a sale or order more stock.</p>
                </div>
                <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-primary-soft md:aspect-[1.65/1]">
                  <Image src="/landing/inventory-preview.webp" alt="A Rekordly inventory card with product price and stock quantity" fill sizes="(max-width: 767px) 100vw, 500px" className="object-contain" />
                </div>
              </article>
            </div>
          </div>
        </section>

        <section aria-labelledby="comparison-heading" className={`${sectionWidth} py-16 sm:py-24`}>
          <h2 id="comparison-heading" className="max-w-2xl text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">Keep the details together.</h2>
          <div className="mt-8 overflow-hidden rounded-3xl border border-border bg-surface">
            <table className="w-full table-fixed text-left text-sm sm:text-base">
              <thead className="border-b border-border">
                <tr>
                  <th scope="col" className="w-1/2 p-4 font-bold sm:p-6">Scattered records</th>
                  <th scope="col" className="w-1/2 bg-primary-soft p-4 font-bold text-primary-soft-foreground sm:p-6">With Rekordly</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {comparisons.map(([before, after]) => (
                  <tr key={before}>
                    <td className="p-4 text-muted sm:p-6">{before}</td>
                    <td className="bg-primary-soft p-4 font-semibold text-primary-soft-foreground sm:p-6">{after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="audience-heading" className="border-y border-border bg-surface-secondary">
          <div className={`${sectionWidth} py-16 sm:py-24`}>
            <h2 id="audience-heading" className="text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">Built for your kind of work.</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {audiences.map(({ title, text }) => (
                <article key={title} className="rounded-3xl border border-border bg-surface p-6">
                  <h3 className="text-xl font-bold">{title}</h3>
                  <p className="mt-2 leading-relaxed text-muted">{text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="pricing" aria-labelledby="pricing-heading" className={`${sectionWidth} scroll-mt-6 py-16 text-center sm:py-24`}>
          <h2 id="pricing-heading" className="text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">Start free. Grow at your pace.</h2>
          <LandingPricing />
        </section>

        <section id="faq" aria-labelledby="faq-heading" className={`${sectionWidth} grid scroll-mt-6 gap-7 border-t border-border py-16 md:grid-cols-[1fr_1.7fr] sm:py-24`}>
          <h2 id="faq-heading" className="text-4xl leading-tight font-bold tracking-[-0.045em] sm:text-5xl">Common questions</h2>
          <div className="divide-y divide-border rounded-3xl border border-border bg-surface px-5 sm:px-7">
            {questions.map(({ question, answer }) => (
              <details key={question} className="group py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-sm text-base font-bold focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                  {question} <ChevronDown size={18} className="shrink-0 text-muted transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
                </summary>
                <p className="mt-3 max-w-prose leading-relaxed text-muted">{answer}</p>
              </details>
            ))}
          </div>
        </section>

        <section aria-labelledby="start-heading" className={`${sectionWidth} pb-16`}>
          <div className="flex flex-col items-center justify-center gap-6 rounded-3xl bg-primary-soft px-6 py-12 text-center text-primary-soft-foreground sm:px-10 sm:py-20">
            <h2 id="start-heading" className="text-3xl leading-tight font-bold tracking-tight sm:text-4xl">Put your first record in Rekordly.</h2>
            <Link href="/login" className={`${action} bg-foreground text-background hover:opacity-85`}>Get started <ArrowUpRight size={17} aria-hidden="true" /></Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className={`${sectionWidth} grid gap-7 py-10 sm:grid-cols-[2fr_1fr_1fr]`}>
          <div>
            <Brand />
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted">Money records for Nigerian businesses, freelancers, and individuals.</p>
          </div>
          <nav aria-label="Explore" className="flex flex-col gap-3 text-sm font-semibold text-muted">
            <a href="#benefits" className="hover:text-foreground">Benefits</a>
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>
          <nav aria-label="Account and policies" className="flex flex-col gap-3 text-sm font-semibold text-muted">
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <Link href="/login" className="hover:text-foreground">Sign in</Link>
            <a href="#hero" className="hover:text-foreground">Back to top</a>
          </nav>
        </div>
      </footer>
    </>
  );
}
