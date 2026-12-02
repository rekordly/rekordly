import type { Metadata } from "next";
import { Onest } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowRight, Check, Plus, X } from "@phosphor-icons/react/dist/ssr";

import { CountUp, Reveal, WordReveal } from "@/components/features/landing/motion";
import { LandingPricing } from "@/components/features/landing/landing-pricing";
import {
  DocumentFlowWidget,
  SalesWidget,
  SCENES,
  Scene,
  SpendWidget,
  TargetWidget,
  TimeSavedWidget,
  WeekSalesWidget,
} from "@/components/features/landing/scenes";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import type { PlanVersion } from "@/types/billing";

export const metadata: Metadata = {
  title: "Rekordly | Know where your money goes",
  description: "Track sales, expenses, stock and personal spending in Rekordly. Built for Nigerian businesses, freelancers and individuals.",
};

const onest = Onest({ subsets: ["latin"], weight: ["400", "500", "600"], display: "swap" });

// Landing page, section for section after the reference layout:
// hero → stats → what it does → showcase → built for teams → comparison →
// testimonials → pricing → FAQ → closing CTA → footer.
// Hero, closing CTA and the highlighted comparison card stay dark (they sit on
// cinematic scenes); every other section follows the visitor's light/dark theme.

const wrap = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
const section = "py-24 sm:py-32";
const heading = "text-[36px] leading-[1.08] font-medium tracking-[-0.04em] text-balance sm:text-[48px]";
const button = "inline-flex h-10 items-center justify-center gap-1.5 rounded-[10px] px-4 text-[14px] font-medium transition-all hover:-translate-y-px";

/**
 * Customer quotes. Show these only when they are real: until then the section
 * renders in development (so you can see the layout) and is hidden in production.
 */
const TESTIMONIALS_READY = false;
const testimonials = [
  { quote: "I used to count the day's sales from a notebook. Now I see them before I close the shop.", name: "Customer name", role: "Shop owner, Lagos" },
  { quote: "I send the invoice on WhatsApp and record the deposit the moment it lands.", name: "Customer name", role: "Interior designer, Abuja" },
  { quote: "Knowing what is left in stock before I sell saved me from so many apologies.", name: "Customer name", role: "Provisions store, Ibadan" },
  { quote: "My personal money and my business money finally live in different places.", name: "Customer name", role: "Freelance developer" },
  { quote: "My staff ring up sales at the till and I check everything from my phone.", name: "Customer name", role: "Supermarket owner, Port Harcourt" },
  { quote: "Typing 'paid 15k for diesel' and confirming is faster than writing it down.", name: "Customer name", role: "Logistics business, Kano" },
  { quote: "I can see who still owes me without scrolling through old chats.", name: "Customer name", role: "Tailor, Enugu" },
  { quote: "Paying staff with PAYE worked out for me is the best part of my month.", name: "Customer name", role: "Restaurant owner, Lekki" },
  { quote: "My online store and my shop sales finally add up in one place.", name: "Customer name", role: "Fashion brand, Lagos" },
];

const stats = [
  { value: 100, suffix: "", text: "Free records every month on the Free plan, with no card needed.", emphasis: "Start today, pay only when you outgrow it." },
  { value: 60, suffix: "s", text: "Tell us what you do and Rekordly switches on", emphasis: "only the features your business needs." },
  { value: 4, suffix: "", text: "Type it to AI, ring it up at the till, fill a form, or import a file.", emphasis: "Record it whichever way is fastest." },
];

const shifts = [
  { scene: SCENES.feature1, widget: <SalesWidget />, title: "See every sale", text: "Cash, transfer and card sales add up on their own, so the day's takings are always one glance away." },
  { scene: SCENES.feature2, widget: <TargetWidget />, title: "Stay ahead of your targets", text: "Set a monthly goal and watch progress move with every sale you record." },
  { scene: SCENES.feature3, widget: <SpendWidget />, title: "Know where money goes", text: "Every expense lands in a category, so you know exactly what is eating into profit." },
];

const showcase = [
  { scene: SCENES.showcase1, widget: <WeekSalesWidget />, title: "Your sales, growing every day", text: "Rekordly tracks what you sell daily, weekly and monthly, and shows you exactly where you stand." },
  { scene: SCENES.showcase2, widget: <DocumentFlowWidget />, title: "From one quote, every document you need", text: "Quote the job, turn it into an invoice, record each payment and send the receipt, without typing anything twice." },
  { scene: SCENES.showcase3, widget: <TimeSavedWidget />, title: "Record in seconds what took minutes", text: "Tell Rekordly what happened in your own words. It fills in the record and waits for you to confirm." },
];

const capabilities = [
  { title: "Point of sale", text: "A fast till for the counter, with receipts and an end-of-day cash count." },
  { title: "Online store", text: "Your own store link with delivery areas, pickup and online payment." },
  { title: "Products & stock", text: "Variants, outlets and stock counts, with alerts before you run out." },
  { title: "Quotes & invoices", text: "Professional documents customers can pay, with part payments tracked." },
  { title: "Staff & payroll", text: "Pay staff with PAYE, pension and deductions worked out for you." },
  { title: "Personal money", text: "Salary, spending, budgets and loans in a space of their own." },
];

const comparison = {
  other: ["Sales in one notebook, stock in another", "Part payments buried in WhatsApp chats", "Personal and business money mixed up", "No idea of profit until month end", "Invoices typed out again and again", "Hours lost adding things up"],
  rekordly: ["Sales and stock update together", "Every payment and balance in one place", "A separate space for you and your business", "Profit and cash on your dashboard daily", "Invoices sent in a few taps", "Totals worked out the moment you record"],
};

const faqs = [
  { q: "Is Rekordly different from a spreadsheet?", a: "Yes. Sales, stock, invoices and payments are connected, so recording one updates the others. There are no formulas to keep fixing." },
  { q: "Do I need to know accounting?", a: "No. You record sales and expenses in plain words; Rekordly keeps the books correct in the background." },
  { q: "Can I keep personal and business money separate?", a: "Yes. Each has its own space with its own accounts and records, and one plan covers both." },
  { q: "Does the AI record things on its own?", a: "No. Rekordly AI prepares a draft from what you tell it. Nothing is saved until you confirm." },
  { q: "Can I cancel any time?", a: "Yes. No contracts and no cancellation fees. Your records stay yours, and you can export them whenever you like." },
  { q: "Is my data private?", a: "Yes. Your records are encrypted, never sold and only visible to the people you invite." },
];

function Brand({ className = "" }: { className?: string }) {
  return (
    <Link href="/" aria-label="Rekordly home" className={`inline-flex shrink-0 items-center gap-2 text-[18px] font-medium tracking-[-0.02em] ${className}`}>
      <Image src="/logo.png" alt="" width={24} height={24} className="rounded-md" />
      Rekordly
    </Link>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-[14px] font-medium text-primary">{children}</p>;
}

/** Eyebrow + two-line heading, the rhythm of every section. */
function Head({ label, lines, center = false, sub }: { label: string; lines: [string, string]; center?: boolean; sub?: string }) {
  return (
    <Reveal className={center ? "mx-auto max-w-3xl text-center" : "max-w-3xl"}>
      <Eyebrow>{label}</Eyebrow>
      <h2 className={`mt-4 ${heading}`}>
        {lines[0]}
        <span className="block text-muted">{lines[1]}</span>
      </h2>
      {sub ? <p className="mt-5 text-[17px] leading-relaxed text-muted">{sub}</p> : null}
    </Reveal>
  );
}

function QuoteCard({ quote, name, role }: (typeof testimonials)[number]) {
  return (
    <figure className="rounded-2xl border border-border bg-surface p-6">
      <blockquote className="text-[15.5px] leading-relaxed">“{quote}”</blockquote>
      <figcaption className="mt-6 flex items-center gap-3">
        {/* Placeholder avatar: replace with the customer's photo (square, 160×160). */}
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-[#0f6a22] to-[#fa8901] text-[13px] font-medium text-white" aria-hidden="true">
          {role.charAt(0)}
        </span>
        <span>
          <span className="block text-[14px] font-medium">{name}</span>
          <span className="block text-[13px] text-muted">{role}</span>
        </span>
      </figcaption>
    </figure>
  );
}

/**
 * Plans are fetched on the server so pricing shows even when the browser can't
 * reach the API directly (e.g. a dev server on another port, or CORS). Cached 5 minutes.
 */
async function loadPlans(): Promise<PlanVersion[]> {
  const base = (process.env.API_INTERNAL_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080").replace(/\/$/, "");
  try {
    const response = await fetch(`${base}/api/v1/plans?subject_type=account&is_addon=false`, { next: { revalidate: 300 } });
    if (!response.ok) return [];
    const body = (await response.json()) as { data?: PlanVersion[] };
    return body.data ?? [];
  } catch {
    return [];
  }
}

export default async function HomePage() {
  const plans = await loadPlans();
  const showTestimonials = TESTIMONIALS_READY || process.env.NODE_ENV !== "production";
  const columns = [testimonials.slice(0, 3), testimonials.slice(3, 6), testimonials.slice(6, 9)];

  return (
    <div className={`${onest.className} bg-background text-foreground antialiased`}>
      <a href="#main-content" className="sr-only z-50 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:bg-surface focus:p-3">Skip to content</a>

      {/* --------------------------------- Hero --------------------------------- */}
      <section id="hero" aria-labelledby="hero-heading" className="dark p-3 sm:p-4">
        <Scene src={SCENES.hero} priority className="flex min-h-[calc(100svh-24px)] flex-col rounded-[24px] text-white sm:min-h-[calc(100svh-32px)] sm:rounded-[28px]">
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-black/25 via-transparent to-black/40" />
          <header className="relative flex h-20 items-center justify-between gap-4 px-5 sm:px-8">
            <Brand className="text-white" />
            <nav aria-label="Main navigation" className="absolute left-1/2 hidden -translate-x-1/2 items-center gap-8 text-[14px] text-white/85 md:flex">
              <a href="#benefits" className="transition-colors hover:text-white">Benefits</a>
              <a href="#features" className="transition-colors hover:text-white">Features</a>
              <a href="#pricing" className="transition-colors hover:text-white">Pricing</a>
              <a href="#faq" className="transition-colors hover:text-white">FAQ</a>
              <Link href="/login" className="transition-colors hover:text-white">Sign in</Link>
            </nav>
            <div className="flex items-center gap-2">
              <div className="[&_button]:text-white/80 [&_button:hover]:bg-white/10"><ThemeToggle /></div>
              <Link href="/login" className={`${button} border border-white/40 text-white hover:bg-white/10`}>Try Rekordly</Link>
            </div>
          </header>

          <div className="flex flex-1 flex-col items-center justify-center px-5 pb-24 text-center">
            <h1 id="hero-heading" className="text-[44px] leading-[1.05] font-medium tracking-[-0.04em] sm:text-[60px]">
              <WordReveal lines={["Every naira, recorded.", "Every single day."]} />
            </h1>
            <Reveal delay={650}>
              <p className="mx-auto mt-5 max-w-md text-[16px] leading-relaxed text-white/80 sm:text-[17px]">
                Sales, expenses, stock and invoices in one place, for Nigerian businesses and anyone running their own money.
              </p>
            </Reveal>
            <Reveal delay={800}>
              <Link href="/login" className={`${button} mt-8 bg-primary text-white shadow-[0_8px_30px_-6px_rgba(0,158,16,0.6)] hover:bg-primary-hover`}>Start for free</Link>
            </Reveal>
          </div>
          <a href="#benefits" className="absolute bottom-6 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 text-[13px] text-white/70 transition-colors hover:text-white">
            Scroll to discover <ArrowDown size={13} className="animate-bounce" />
          </a>
        </Scene>
      </section>

      <main id="main-content" tabIndex={-1}>
        {/* --------------------------------- Stats --------------------------------- */}
        <section id="benefits" aria-labelledby="stats-heading" className={`${wrap} ${section} scroll-mt-4`}>
          <Reveal>
            <h2 id="stats-heading" className={`mx-auto max-w-3xl text-center ${heading}`}>
              The way Nigerian businesses keep records is changing. <span className="text-muted">Most are still writing in notebooks.</span>
            </h2>
          </Reveal>
          <div className="mx-auto mt-16 grid max-w-5xl items-start gap-5 md:grid-cols-3">
            {stats.map((stat, index) => (
              <Reveal key={stat.emphasis} delay={index * 120} className={index === 1 ? "md:mt-16" : ""}>
                <article className="flex min-h-[340px] flex-col justify-between rounded-2xl border border-border bg-surface p-8 sm:min-h-[400px]">
                  <p className="text-[48px] leading-none font-normal tracking-[-0.03em] sm:text-[56px]"><CountUp value={stat.value} suffix={stat.suffix} /></p>
                  <p className="mt-10 text-[16px] leading-relaxed text-muted">
                    {stat.text} <span className="text-foreground">{stat.emphasis}</span>
                  </p>
                </article>
              </Reveal>
            ))}
          </div>
        </section>

        {/* ----------------------------- What it does ----------------------------- */}
        <section id="features" aria-labelledby="features-heading" className={`${wrap} pb-24 sm:pb-32 scroll-mt-4`}>
          <h2 id="features-heading" className="sr-only">What Rekordly does</h2>
          <Head center label="What Rekordly does" lines={["Three shifts that change", "how you run your money."]} />
          <div className="mt-16 grid gap-6 md:grid-cols-3">
            {shifts.map((item, index) => (
              <Reveal key={item.title} delay={index * 120}>
                <Scene src={item.scene} className="grid aspect-square place-items-center rounded-2xl">{item.widget}</Scene>
                <h3 className="mt-6 text-[22px] font-medium tracking-[-0.02em]">{item.title}</h3>
                <p className="mt-2 text-[15.5px] leading-relaxed text-muted">{item.text}</p>
              </Reveal>
            ))}
          </div>
        </section>

        {/* -------------------------------- Showcase -------------------------------- */}
        <section aria-labelledby="showcase-heading" className="border-y border-border bg-surface-secondary">
          <div className={`${wrap} ${section}`}>
            <h2 id="showcase-heading" className="sr-only">Built for every part of the day</h2>
            <Head label="Built for every part of the day" lines={["One app that handles", "everything your business records."]} />
            {/* Cards stick and stack on top of each other as you scroll. */}
            <div className="mt-16 space-y-6 pb-8">
              {showcase.map((item, index) => (
                <article
                  key={item.title}
                  className="sticky grid items-center gap-6 rounded-[24px] border border-border bg-surface p-4 shadow-[0_-12px_40px_-24px_rgba(0,0,0,0.35)] sm:p-5 md:grid-cols-2 md:gap-10"
                  style={{ top: `${88 + index * 28}px` }}
                >
                  <Scene src={item.scene} className={`grid aspect-[5/4] place-items-center rounded-[18px] md:aspect-square md:max-h-[440px] ${index % 2 === 1 ? "md:order-last" : ""}`}>{item.widget}</Scene>
                  <div className="px-2 pb-4 md:px-6 md:pb-0">
                    <p className="text-[14px] font-medium text-primary">0{index + 1}</p>
                    <h3 className="mt-3 max-w-md text-[28px] leading-[1.12] font-medium tracking-[-0.03em] sm:text-[34px]">{item.title}</h3>
                    <p className="mt-4 max-w-md text-[16px] leading-relaxed text-muted">{item.text}</p>
                    <Link href="/login" className={`${button} mt-7 bg-primary text-white hover:bg-primary-hover`}>Get started</Link>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ----------------------------- Built for teams ----------------------------- */}
        <section aria-labelledby="teams-heading" className={`${wrap} ${section}`}>
          <h2 id="teams-heading" className="sr-only">Everything in one place</h2>
          <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <Reveal>
              <Scene src={SCENES.team} className="flex aspect-[3/4] flex-col justify-end rounded-2xl p-7 text-white lg:sticky lg:top-8">
                <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-t from-black/60 via-transparent" />
                <p className="text-[26px] leading-tight font-medium tracking-[-0.03em]">Your whole business.<br />One app.</p>
                <Link href="/login" className={`${button} mt-6 w-fit bg-primary text-white hover:bg-primary-hover`}>Get started free</Link>
              </Scene>
            </Reveal>
            <div>
              <Head label="Built for every kind of business" lines={["One app,", "endless possibilities."]} />
              <div className="mt-12 grid gap-x-10 gap-y-10 sm:grid-cols-2">
                {capabilities.map((item, index) => (
                  <Reveal key={item.title} delay={(index % 2) * 100} className="border-t border-border pt-6">
                    <h3 className="text-[19px] font-medium tracking-[-0.02em]">{item.title}</h3>
                    <p className="mt-2 text-[15px] leading-relaxed text-muted">{item.text}</p>
                  </Reveal>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------- Comparison ------------------------------- */}
        <section aria-labelledby="compare-heading" className="border-y border-border bg-surface-secondary">
          <div className={`${wrap} ${section}`}>
            <h2 id="compare-heading" className="sr-only">Why Rekordly</h2>
            <Head center label="Why Rekordly" lines={["Notebooks fall short.", "Here's why businesses switch."]} />
            <div className="mx-auto mt-16 grid max-w-5xl gap-5 md:grid-cols-2">
              <Reveal className="rounded-2xl border border-border bg-surface p-8">
                <p className="text-[19px] font-medium">Notebooks & spreadsheets</p>
                <ul className="mt-7 space-y-4">
                  {comparison.other.map((line) => (
                    <li key={line} className="flex items-start gap-3 text-[15px] text-muted">
                      <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-surface-tertiary"><X size={10} weight="bold" /></span>{line}
                    </li>
                  ))}
                </ul>
              </Reveal>
              <Reveal delay={120} className="dark">
                <Scene src={SCENES.compare} className="h-full rounded-2xl p-8 text-white">
                  <div aria-hidden="true" className="absolute inset-0 -z-10 bg-black/35" />
                  <p className="flex items-center gap-2 text-[19px] font-medium"><Image src="/logo.png" alt="" width={22} height={22} className="rounded-md" />Rekordly</p>
                  <ul className="mt-7 space-y-4">
                    {comparison.rekordly.map((line) => (
                      <li key={line} className="flex items-start gap-3 text-[15px]">
                        <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-white text-[#06150b]"><Check size={10} weight="bold" /></span>{line}
                      </li>
                    ))}
                  </ul>
                </Scene>
              </Reveal>
            </div>
          </div>
        </section>

        {/* ------------------------------ Testimonials ------------------------------ */}
        {showTestimonials ? (
          <section aria-labelledby="results-heading" className={`${wrap} ${section}`}>
            <h2 id="results-heading" className="sr-only">Real results</h2>
            <Head center label="Real results" lines={["Businesses who", "never looked back."]} />
            {!TESTIMONIALS_READY ? (
              <p className="mx-auto mt-4 w-fit rounded-full bg-secondary-soft px-3 py-1 text-[12px] font-medium text-secondary-soft-foreground">Sample quotes: hidden in production until real ones are added</p>
            ) : null}
            <div className="landing-marquee relative mt-16 grid h-[640px] gap-5 overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_88%,transparent)] md:grid-cols-3">
              {columns.map((column, index) => (
                <div key={index} className={`${index === 1 ? "landing-marquee-down" : "landing-marquee-up"} space-y-5 ${index > 0 ? "hidden md:block" : ""}`}>
                  {[...column, ...column].map((item, itemIndex) => <QuoteCard key={`${item.role}-${itemIndex}`} {...item} />)}
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* --------------------------------- Pricing --------------------------------- */}
        <section id="pricing" aria-labelledby="pricing-heading" className={`${showTestimonials ? "border-t border-border" : ""} scroll-mt-4`}>
          <div className={`${wrap} ${section}`}>
            <h2 id="pricing-heading" className="sr-only">Pricing</h2>
            <Head center label="Pricing" lines={["Start free,", "grow when ready."]} />
            <LandingPricing initialPlans={plans} />
            <p className="mt-10 text-center text-[14px] text-muted">One plan covers your personal money and your business.</p>
          </div>
        </section>

        {/* ----------------------------------- FAQ ----------------------------------- */}
        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-4 border-t border-border">
          <div className={`${wrap} ${section} grid gap-12 md:grid-cols-[0.9fr_1.1fr]`}>
            <div>
              <h2 id="faq-heading" className="sr-only">Frequently asked questions</h2>
              <Head label="FAQ" lines={["You have questions.", "We have answers."]} />
            </div>
            <Reveal className="divide-y divide-border border-y border-border">
              {faqs.map(({ q, a }) => (
                <details key={q} className="group py-6">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-[17px] font-medium tracking-[-0.01em] focus-visible:outline-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
                    {q}
                    <Plus size={18} className="shrink-0 text-muted transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none" />
                  </summary>
                  <p className="mt-4 max-w-prose text-[15.5px] leading-relaxed text-muted">{a}</p>
                </details>
              ))}
            </Reveal>
          </div>
        </section>

        {/* ------------------------------- Closing CTA ------------------------------- */}
        <section aria-labelledby="start-heading" className="dark p-3 sm:p-4">
          <Scene src={SCENES.cta} className="flex min-h-[560px] flex-col items-center justify-center rounded-[24px] px-6 py-24 text-center text-white sm:rounded-[28px]">
            <div aria-hidden="true" className="absolute inset-0 -z-10 bg-black/25" />
            <h2 id="start-heading" className="text-[38px] leading-[1.06] font-medium tracking-[-0.04em] sm:text-[56px]">
              <WordReveal lines={["The selling doesn't stop.", "Neither does Rekordly."]} />
            </h2>
            <Reveal delay={500}>
              <p className="mx-auto mt-5 max-w-md text-[16.5px] leading-relaxed text-white/80">From your first sale to your whole team&apos;s day, Rekordly grows with you.</p>
            </Reveal>
            <Reveal delay={650}>
              <Link href="/login" className={`${button} mt-8 bg-primary text-white shadow-[0_8px_30px_-6px_rgba(0,158,16,0.6)] hover:bg-primary-hover`}>Get started free <ArrowRight size={15} /></Link>
            </Reveal>
          </Scene>
        </section>
      </main>

      {/* --------------------------------- Footer --------------------------------- */}
      <footer className={`${wrap} pt-16 pb-10`}>
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <div>
            <Brand />
            <p className="mt-4 max-w-xs text-[15px] leading-relaxed text-muted">The money app that helps Nigerian businesses record, sell and grow.</p>
          </div>
          <nav aria-label="Navigation" className="space-y-3 text-[14.5px]">
            <p className="font-medium">Navigation</p>
            {[["#benefits", "Why it matters"], ["#features", "Features"], ["#pricing", "Pricing"], ["#faq", "FAQ"]].map(([href, label]) => (
              <a key={href} href={href} className="block text-muted transition-colors hover:text-foreground">{label}</a>
            ))}
          </nav>
          <nav aria-label="Information" className="space-y-3 text-[14.5px]">
            <p className="font-medium">Information</p>
            <Link href="/support" className="block text-muted transition-colors hover:text-foreground">Contact</Link>
            <Link href="/privacy" className="block text-muted transition-colors hover:text-foreground">Privacy policy</Link>
            <Link href="/login" className="block text-muted transition-colors hover:text-foreground">Sign in</Link>
          </nav>
          <nav aria-label="Socials" className="space-y-3 text-[14.5px]">
            <p className="font-medium">Socials</p>
            {/* Replace with your real profile links. */}
            <a href="#" className="block text-muted transition-colors hover:text-foreground">X (Twitter)</a>
            <a href="#" className="block text-muted transition-colors hover:text-foreground">Instagram</a>
            <a href="#" className="block text-muted transition-colors hover:text-foreground">LinkedIn</a>
          </nav>
        </div>
        <p className="mt-14 border-t border-border pt-6 text-[13px] text-muted">© {new Date().getFullYear()} Rekordly. Made in Nigeria.</p>
      </footer>
    </div>
  );
}
