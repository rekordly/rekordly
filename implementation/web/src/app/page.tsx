import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  CaretDown,
  CashRegister,
  Check,
  ChartLineUp,
  FileText,
  Package,
  Sparkle,
  Storefront,
  UsersThree,
  Wallet,
  X,
} from "@phosphor-icons/react/dist/ssr";

import { LandingPricing } from "@/components/features/landing/landing-pricing";
import { ThemeToggle } from "@/components/ui/theme-toggle";

export const metadata: Metadata = {
  title: "Rekordly | Know where your money goes",
  description: "Track sales, expenses, stock and personal spending in Rekordly. Built for Nigerian businesses, freelancers and individuals.",
};

// Landing page. The hero is always dark (it sits inside `.dark`, so theme
// tokens resolve to their dark values); every section after it follows the
// visitor's light or dark theme. Rhythm: small label → big headline → content.

const width = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const cta = "inline-flex h-12 items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold transition-all focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus";

const stats = [
  { value: "₦0", label: "to start", text: "Record sales, expenses and invoices free. Upgrade only when you need more." },
  { value: "60s", label: "to set up", text: "Tell us what you do and Rekordly switches on only what you need." },
  { value: "4", label: "ways to record", text: "Type it to AI, ring it up at the till, fill a form, or import a CSV." },
];

const shifts = [
  { icon: Sparkle, title: "Say it, it's recorded", text: "Tell Rekordly AI “I paid ₦15,000 for fuel”. It drafts the record; you confirm." },
  { icon: ChartLineUp, title: "Know where you stand", text: "Cash, sales, what you owe and what you're owed, on one screen every morning." },
  { icon: FileText, title: "Get paid faster", text: "Send invoices on WhatsApp, record part payments and see every balance due." },
];

const showcase = [
  {
    label: "Sales",
    title: "See how today is going.",
    text: "Record counter sales, card and transfer payments, and see what you've sold and collected, as it happens.",
    image: "/landing/sales-preview.webp",
    alt: "Rekordly sales overview showing net revenue and paid sales",
  },
  {
    label: "Invoices",
    title: "Turn a finished job into money.",
    text: "Quote the job, convert it to an invoice, send it, and record each payment as it lands.",
    image: "/landing/invoice-preview.webp",
    alt: "Rekordly invoice editor with item, quantity and rate",
  },
  {
    label: "Stock",
    title: "Know what to restock before you run out.",
    text: "Quantities per outlet, purchases from suppliers and what you still owe them, all in one place.",
    image: "/landing/inventory-preview.webp",
    alt: "Rekordly inventory card with product price and stock quantity",
  },
];

const capabilities = [
  { icon: CashRegister, title: "Point of sale", text: "A fast till for the counter, with receipts and cash count." },
  { icon: Storefront, title: "Online store", text: "Your own store link with delivery, pickup and online payment." },
  { icon: Package, title: "Products & stock", text: "Variants, outlets, stock counts and low-stock alerts." },
  { icon: FileText, title: "Quotes & invoices", text: "Professional documents your customers can pay from." },
  { icon: UsersThree, title: "Staff & payroll", text: "Pay staff with PAYE, pension and deductions worked out." },
  { icon: Wallet, title: "Personal money", text: "Salary, spending, budgets and loans in their own space." },
];

const comparison = {
  before: ["Sales in one notebook, stock in another", "Part payments buried in WhatsApp chats", "Personal and business money mixed up", "No idea of profit until month end", "Invoices typed again and again"],
  after: ["Sales and stock update together", "Every payment and balance in one place", "Separate spaces for you and your business", "Profit and cash on the dashboard daily", "Invoices sent in a few taps"],
};

const audiences = [
  { title: "Shops & retail", text: "Ring up sales, watch stock and see the day's takings." },
  { title: "Online sellers", text: "Take orders from your store link and track delivery." },
  { title: "Services & artisans", text: "Quote, invoice and follow up on what's still owed." },
  { title: "Personal finance", text: "Track salary, spending and budgets for yourself." },
];

const faqs = [
  { q: "Who is Rekordly for?", a: "Nigerian shop owners, online sellers, service businesses, freelancers and anyone who wants to keep track of their own money." },
  { q: "Do I need to know accounting?", a: "No. You record sales and expenses in plain words; Rekordly keeps the books correct in the background." },
  { q: "Can I keep personal and business money separate?", a: "Yes. Each has its own space with its own accounts and records, and one plan covers both." },
  { q: "Does the AI record things on its own?", a: "No. Rekordly AI prepares a draft from what you tell it. Nothing is saved until you confirm." },
  { q: "Can my staff use it?", a: "Yes. Give staff their own login and choose exactly what each role can see and do." },
  { q: "How does pricing work?", a: "Start free. When you need more records, staff logins or features like POS and stock, pick a plan. Cancel any time." },
];

function Brand({ className = "" }: { className?: string }) {
  return (
    <Link href="/" aria-label="Rekordly home" className={`inline-flex shrink-0 items-center gap-2.5 font-heading text-[19px] font-bold tracking-tight ${className}`}>
      <Image src="/logo.png" alt="" width={28} height={28} className="rounded-lg" />
      Rekordly
    </Link>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-[12.5px] font-medium text-muted">
      <span className="size-1.5 rounded-full bg-primary" aria-hidden="true" />
      {children}
    </span>
  );
}

function SectionHead({ label, title, text, center = false }: { label: string; title: string; text?: string; center?: boolean }) {
  return (
    <div className={center ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <Eyebrow>{label}</Eyebrow>
      <h2 className="mt-4 text-[34px] leading-[1.08] font-semibold tracking-[-0.035em] text-balance sm:text-[46px]">{title}</h2>
      {text ? <p className="mt-4 text-[16px] leading-relaxed text-muted sm:text-[17px]">{text}</p> : null}
    </div>
  );
}

/** The product shot in the hero: the sales screen in a window frame, with an AI draft floating over it. */
function HeroMockup() {
  return (
    <div className="relative mx-auto mt-16 w-full max-w-5xl sm:mt-20">
      <div aria-hidden="true" className="absolute -inset-x-10 -top-10 bottom-0 -z-10 rounded-[48px] bg-[radial-gradient(ellipse_at_top,rgba(74,222,128,0.28),transparent_65%)] blur-2xl" />
      <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/[0.04] p-2 shadow-[0_40px_120px_-30px_rgba(0,0,0,0.8)] backdrop-blur sm:rounded-3xl sm:p-3">
        <div className="flex items-center gap-1.5 px-2 pb-2.5 sm:px-3">
          {[0, 1, 2].map((dot) => <span key={dot} className="size-2.5 rounded-full bg-white/15" />)}
          <span className="ml-3 h-5 flex-1 max-w-[240px] rounded-full bg-white/[0.06]" />
        </div>
        <div className="relative aspect-[16/9] overflow-hidden rounded-xl bg-[#0d1712] sm:rounded-2xl">
          <Image src="/landing/sales-preview.webp" alt="Rekordly dashboard showing sales and payments" fill sizes="(max-width: 1024px) 100vw, 1000px" className="object-contain" priority />
        </div>
      </div>
      <figure className="absolute -bottom-8 left-3 w-[min(300px,72%)] rounded-2xl border border-white/10 bg-[#101c16]/95 p-4 text-left shadow-2xl backdrop-blur sm:-left-6 sm:bottom-10">
        <figcaption className="flex items-center gap-2 text-[12.5px] font-semibold text-white/80">
          <span className="grid size-6 place-items-center rounded-full bg-primary/20 text-primary"><Sparkle size={13} weight="fill" /></span>
          Rekordly AI
        </figcaption>
        <p className="mt-3 ml-auto w-fit rounded-2xl rounded-br-sm bg-white/10 px-3 py-2 text-[13px] text-white">Sold 3 bags of rice for ₦96,000, paid by transfer</p>
        <div className="mt-2.5 rounded-xl border border-white/10 px-3 py-2.5 text-[12.5px]">
          <div className="flex items-center justify-between font-semibold text-white"><span>Sale draft</span><span className="tabular-nums">₦96,000</span></div>
          <p className="mt-1 text-white/55">Rice × 3 · Transfer · Today</p>
        </div>
      </figure>
    </div>
  );
}

export default function HomePage() {
  return (
    <>
      <a href="#main-content" className="sr-only z-50 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:bg-surface focus:p-3">Skip to content</a>

      <main id="main-content" tabIndex={-1} className="bg-background text-foreground">
        {/* ------------------------------ Hero (always dark) ------------------------------ */}
        <section id="hero" aria-labelledby="hero-heading" className="dark relative isolate overflow-hidden bg-[#060b08] pb-24 text-foreground sm:pb-32">
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgba(255,255,255,0.045)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.045)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_75%)]" />
          <div aria-hidden="true" className="absolute top-[-20%] left-1/2 -z-10 h-[620px] w-[920px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(34,197,94,0.32),transparent)] blur-3xl" />

          <header className={`${width} flex h-20 items-center justify-between gap-4`}>
            <Brand className="text-white" />
            <nav aria-label="Main navigation" className="hidden items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 text-[13.5px] font-medium text-white/70 backdrop-blur md:flex">
              {[["#features", "Features"], ["#how-it-works", "How it works"], ["#pricing", "Pricing"], ["#faq", "FAQ"]].map(([href, label]) => (
                <a key={href} href={href} className="rounded-full px-4 py-1.5 transition-colors hover:bg-white/10 hover:text-white">{label}</a>
              ))}
            </nav>
            <div className="flex items-center gap-2">
              <div className="[&_button]:text-white/80 [&_button:hover]:bg-white/10"><ThemeToggle /></div>
              <Link href="/login" className="inline-flex h-10 items-center rounded-full bg-white px-4 text-[13.5px] font-semibold text-[#06110a] transition-opacity hover:opacity-90">Sign in</Link>
            </div>
          </header>

          <div className={`${width} pt-14 text-center sm:pt-20`}>
            <span className="animate-fade-up inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-3.5 py-1.5 text-[12.5px] font-medium text-white/80 backdrop-blur">
              <Sparkle size={13} weight="fill" className="text-primary" /> New: record anything by just typing it
            </span>
            <h1 id="hero-heading" className="animate-fade-up mx-auto mt-6 max-w-4xl text-[46px] leading-[1.02] font-semibold tracking-[-0.045em] text-white text-balance sm:text-[68px] lg:text-[82px]">
              Every naira, recorded.
              <span className="block bg-gradient-to-r from-[#86efac] via-[#4ade80] to-[#bbf7d0] bg-clip-text text-transparent">Without the bookkeeping.</span>
            </h1>
            <p className="animate-fade-up mx-auto mt-6 max-w-xl text-[16px] leading-relaxed text-white/65 sm:text-[18px]">
              Sales, expenses, stock and invoices in one place. Built for Nigerian businesses, freelancers and anyone running their own money.
            </p>
            <div className="animate-fade-up mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link href="/login" className={`${cta} bg-primary text-white shadow-[0_0_40px_-8px_rgba(34,197,94,0.7)] hover:bg-primary-hover`}>Start free <ArrowUpRight size={17} weight="bold" /></Link>
              <a href="#features" className={`${cta} border border-white/15 text-white hover:bg-white/10`}>See how it works <ArrowDown size={16} /></a>
            </div>
            <p className="mt-5 text-[12.5px] text-white/45">Free to start · No card needed · Personal and business in one plan</p>
            <HeroMockup />
          </div>
        </section>

        {/* ------------------------------ Stats ------------------------------ */}
        <section aria-labelledby="stats-heading" className={`${width} py-20 sm:py-28`}>
          <h2 id="stats-heading" className="max-w-3xl text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] text-balance sm:text-[38px]">
            Running a business shouldn&apos;t mean living in notebooks. <span className="text-muted">Rekordly keeps the records so you can keep selling.</span>
          </h2>
          <div className="mt-12 grid gap-px overflow-hidden rounded-3xl border border-border bg-border sm:grid-cols-3">
            {stats.map((stat) => (
              <div key={stat.label} className="bg-surface p-7 sm:p-8">
                <p className="flex items-baseline gap-2">
                  <span className="bg-gradient-to-br from-primary to-[#16a34a] bg-clip-text font-heading text-[52px] leading-none font-semibold tracking-[-0.04em] text-transparent">{stat.value}</span>
                  <span className="text-[14px] font-medium text-muted">{stat.label}</span>
                </p>
                <p className="mt-4 text-[14.5px] leading-relaxed text-muted">{stat.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* ------------------------------ What it does ------------------------------ */}
        <section id="features" aria-labelledby="features-heading" className="scroll-mt-6 border-y border-border bg-surface-secondary">
          <div className={`${width} py-20 sm:py-28`}>
            <SectionHead label="What Rekordly does" title="Three shifts in how you run your money." />
            <h2 id="features-heading" className="sr-only">Features</h2>
            <div className="mt-12 grid gap-4 md:grid-cols-3">
              {shifts.map(({ icon: Icon, title, text }) => (
                <article key={title} className="group rounded-3xl border border-border bg-surface p-7 transition-transform hover:-translate-y-1">
                  <span className="grid size-11 place-items-center rounded-2xl bg-primary-soft text-primary"><Icon size={22} weight="duotone" /></span>
                  <h3 className="mt-6 text-[19px] font-semibold tracking-[-0.01em]">{title}</h3>
                  <p className="mt-2 text-[14.5px] leading-relaxed text-muted">{text}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------ Showcase ------------------------------ */}
        <section id="how-it-works" aria-labelledby="showcase-heading" className={`${width} scroll-mt-6 py-20 sm:py-28`}>
          <SectionHead label="Built for every part of the day" title="One app for everything your business records." text="From the first sale in the morning to the last expense at night." />
          <h2 id="showcase-heading" className="sr-only">How it works</h2>
          <div className="mt-14 space-y-6 sm:space-y-8">
            {showcase.map((item, index) => (
              <article key={item.label} className="grid items-center gap-8 overflow-hidden rounded-[28px] border border-border bg-surface p-6 sm:p-10 md:grid-cols-2 md:gap-14">
                <div className={index % 2 === 1 ? "md:order-last" : ""}>
                  <p className="text-[13px] font-semibold text-primary">{item.label}</p>
                  <h3 className="mt-2 text-[28px] leading-[1.12] font-semibold tracking-[-0.03em] sm:text-[34px]">{item.title}</h3>
                  <p className="mt-4 max-w-md text-[15.5px] leading-relaxed text-muted">{item.text}</p>
                  <Link href="/login" className="mt-7 inline-flex items-center gap-1.5 text-[14.5px] font-semibold text-foreground hover:gap-2.5 transition-all">
                    Get started <ArrowRight size={16} weight="bold" />
                  </Link>
                </div>
                <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-surface-secondary ring-1 ring-border">
                  <Image src={item.image} alt={item.alt} fill sizes="(max-width: 767px) 100vw, 520px" className="object-contain p-4" />
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* ------------------------------ Capability grid ------------------------------ */}
        <section aria-labelledby="capabilities-heading" className="border-y border-border bg-surface-secondary">
          <div className={`${width} py-20 sm:py-28`}>
            <div className="flex flex-wrap items-end justify-between gap-6">
              <SectionHead label="Everything in one place" title="One app. Everything you need." />
              <Link href="/login" className={`${cta} bg-foreground text-background hover:opacity-90`}>Start free <ArrowUpRight size={17} weight="bold" /></Link>
            </div>
            <h2 id="capabilities-heading" className="sr-only">Capabilities</h2>
            <div className="mt-12 grid gap-px overflow-hidden rounded-3xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
              {capabilities.map(({ icon: Icon, title, text }) => (
                <div key={title} className="bg-surface p-7">
                  <Icon size={24} weight="duotone" className="text-primary" />
                  <h3 className="mt-5 text-[17px] font-semibold">{title}</h3>
                  <p className="mt-1.5 text-[14.5px] leading-relaxed text-muted">{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------ Comparison ------------------------------ */}
        <section aria-labelledby="compare-heading" className={`${width} py-20 sm:py-28`}>
          <SectionHead center label="Why Rekordly" title="Notebooks and spreadsheets fall short." />
          <h2 id="compare-heading" className="sr-only">Comparison</h2>
          <div className="mx-auto mt-12 grid max-w-4xl gap-4 md:grid-cols-2">
            <div className="rounded-3xl border border-border bg-surface p-7">
              <p className="text-[15px] font-semibold text-muted">Notebooks & spreadsheets</p>
              <ul className="mt-5 space-y-3.5">
                {comparison.before.map((line) => (
                  <li key={line} className="flex gap-3 text-[14.5px] text-muted">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-danger/10 text-danger"><X size={11} weight="bold" /></span>{line}
                  </li>
                ))}
              </ul>
            </div>
            <div className="relative overflow-hidden rounded-3xl border border-primary/40 bg-primary-soft/60 p-7">
              <div aria-hidden="true" className="absolute -top-20 -right-20 size-56 rounded-full bg-primary/20 blur-3xl" />
              <p className="flex items-center gap-2 text-[15px] font-semibold"><Image src="/logo.png" alt="" width={20} height={20} className="rounded-md" />Rekordly</p>
              <ul className="mt-5 space-y-3.5">
                {comparison.after.map((line) => (
                  <li key={line} className="flex gap-3 text-[14.5px] font-medium">
                    <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-primary text-white"><Check size={11} weight="bold" /></span>{line}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* ------------------------------ Who it's for ------------------------------ */}
        <section aria-labelledby="audience-heading" className="border-y border-border bg-surface-secondary">
          <div className={`${width} grid items-center gap-10 py-20 sm:py-28 lg:grid-cols-[1.05fr_1fr]`}>
            <div>
              <SectionHead label="Who it's for" title="Built for your kind of work." />
              <h2 id="audience-heading" className="sr-only">Who it is for</h2>
              <div className="mt-10 grid gap-3 sm:grid-cols-2">
                {audiences.map(({ title, text }) => (
                  <article key={title} className="rounded-2xl border border-border bg-surface p-5">
                    <h3 className="text-[16px] font-semibold">{title}</h3>
                    <p className="mt-1.5 text-[14px] leading-relaxed text-muted">{text}</p>
                  </article>
                ))}
              </div>
            </div>
            <div className="relative aspect-[4/5] overflow-hidden rounded-[28px] sm:aspect-[5/4] lg:aspect-[4/5]">
              <Image src="/landing/shopkeeper.webp" alt="A Nigerian shop owner reviewing a sale on a tablet beside her receipt printer" fill sizes="(max-width: 1024px) 100vw, 520px" className="object-cover" />
              <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent" />
              <p className="absolute right-5 bottom-5 left-5 text-[15px] font-medium text-white">From the counter to the end-of-day count, all in one place.</p>
            </div>
          </div>
        </section>

        {/* ------------------------------ Pricing ------------------------------ */}
        <section id="pricing" aria-labelledby="pricing-heading" className={`${width} scroll-mt-6 py-20 sm:py-28`}>
          <SectionHead center label="Pricing" title="Start free. Grow at your pace." text="One plan covers your personal money and your business." />
          <h2 id="pricing-heading" className="sr-only">Pricing</h2>
          <LandingPricing />
        </section>

        {/* ------------------------------ FAQ ------------------------------ */}
        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-6 border-t border-border">
          <div className={`${width} grid gap-10 py-20 sm:py-28 md:grid-cols-[1fr_1.6fr]`}>
            <div>
              <SectionHead label="FAQ" title="You have questions. Here are answers." />
              <h2 id="faq-heading" className="sr-only">Frequently asked questions</h2>
            </div>
            <div className="space-y-2.5">
              {faqs.map(({ q, a }) => (
                <details key={q} className="group rounded-2xl border border-border bg-surface px-5 py-4 open:bg-surface-secondary/60">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[15.5px] font-semibold focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                    {q}
                    <span className="grid size-7 shrink-0 place-items-center rounded-full border border-border transition-transform group-open:rotate-180 motion-reduce:transition-none"><CaretDown size={13} /></span>
                  </summary>
                  <p className="mt-3 max-w-prose text-[14.5px] leading-relaxed text-muted">{a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ------------------------------ Closing CTA (dark) ------------------------------ */}
        <section aria-labelledby="start-heading" className={`${width} pb-20`}>
          <div className="dark relative isolate overflow-hidden rounded-[32px] bg-[#060b08] px-6 py-16 text-center sm:px-12 sm:py-24">
            <div aria-hidden="true" className="absolute inset-0 -z-10 bg-[linear-gradient(to_right,rgba(255,255,255,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(255,255,255,0.05)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_70%)]" />
            <div aria-hidden="true" className="absolute top-1/2 left-1/2 -z-10 h-80 w-[640px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(34,197,94,0.35),transparent)] blur-2xl" />
            <h2 id="start-heading" className="mx-auto max-w-2xl text-[34px] leading-[1.08] font-semibold tracking-[-0.035em] text-white text-balance sm:text-[50px]">The selling doesn&apos;t stop. Neither do your records.</h2>
            <p className="mx-auto mt-4 max-w-md text-[16px] text-white/60">Put your first record in Rekordly today. It takes a minute.</p>
            <Link href="/login" className={`${cta} mt-9 bg-primary text-white shadow-[0_0_40px_-8px_rgba(34,197,94,0.7)] hover:bg-primary-hover`}>Start free <ArrowUpRight size={17} weight="bold" /></Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className={`${width} grid gap-8 py-12 sm:grid-cols-[2fr_1fr_1fr]`}>
          <div>
            <Brand />
            <p className="mt-3 max-w-xs text-[14px] leading-relaxed text-muted">Money records for Nigerian businesses, freelancers and individuals.</p>
          </div>
          <nav aria-label="Explore" className="flex flex-col gap-3 text-[14px] font-medium text-muted">
            <a href="#features" className="hover:text-foreground">Features</a>
            <a href="#how-it-works" className="hover:text-foreground">How it works</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>
          <nav aria-label="Account and policies" className="flex flex-col gap-3 text-[14px] font-medium text-muted">
            <Link href="/login" className="hover:text-foreground">Sign in</Link>
            <Link href="/privacy" className="hover:text-foreground">Privacy</Link>
            <a href="#hero" className="hover:text-foreground">Back to top</a>
          </nav>
        </div>
        <div className={`${width} border-t border-border py-6 text-[12.5px] text-muted`}>© {new Date().getFullYear()} Rekordly. Made in Nigeria.</div>
      </footer>
    </>
  );
}
