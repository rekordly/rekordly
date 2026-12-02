import type { Metadata } from "next";
import Image from "next/image";
/* eslint-disable @next/next/no-img-element -- remote placeholder images, swapped for local files later */
import Link from "next/link";
import {
  Bank,
  CaretRight,
  ChartPie,
  CloudCheck,
  CurrencyNgn,
  EnvelopeSimple,
  Package,
  Phone,
  Plus,
  Receipt,
  ShoppingCart,
  Sparkle,
  Star,
  UsersThree,
  WhatsappLogo,
} from "@phosphor-icons/react/dist/ssr";

import { FeatureCarousel, FeatureShowcase } from "@/components/features/landing/interactive";
import { LandingNav } from "@/components/features/landing/landing-nav";
import { LandingPricing } from "@/components/features/landing/landing-pricing";
import { HeroShots } from "@/components/features/landing/hero-shots";
import { LANDING_IMAGES } from "@/lib/landing-images";
import { Reveal } from "@/components/features/landing/motion";
import type { PlanVersion } from "@/types/billing";

export const metadata: Metadata = {
  title: "Rekordly | Run your business like a pro",
  description: "Sales, stock, invoices, expenses and payroll in one place. Built for Nigerian businesses, freelancers and individuals.",
};

// Landing page, section for section after the reference (Fano), in Rekordly's
// colours (green accent, deep green dark bands) and font (Urbanist):
// nav → hero shots → business marquee → feature: sales → feature: money →
// dark "built for" + laptop → features carousel → testimonials → integrations →
// dark pricing → FAQ → final CTA → dark footer.

const wrap = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
// Reference type scale: 60px / 40px headings, medium weight, -1.3px tracking, slate.
const h60 = "text-[42px] leading-[1.1] font-semibold tracking-[-1.3px] sm:text-[60px]";
const h40 = "text-[32px] leading-[1.1] font-semibold tracking-[-1.3px] sm:text-[40px]";
const fade = "bg-gradient-to-b from-foreground to-foreground/55 bg-clip-text text-transparent";
const pillDark = "inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-[14px] font-medium text-white transition-all hover:-translate-y-px hover:bg-primary-hover";
const pillLight = "inline-flex h-10 items-center gap-1 rounded-full border border-border bg-surface px-4 text-[14px] font-medium text-foreground transition-transform hover:-translate-y-px";
const pillGreen = "inline-flex h-10 items-center gap-1 rounded-full bg-primary px-4 text-[14px] font-medium text-white transition-transform hover:-translate-y-px";

/** Sample quotes; shown only outside production until real ones are added. */
const TESTIMONIALS_READY = false;
const testimonials = [
  { quote: "From the counter to the end-of-day count, it just works. Clean, fast and built for how we sell.", name: "Customer name", role: "Supermarket owner, Lagos" },
  { quote: "Rekordly is a game changer. We use it every day.", name: "Customer name", role: "Pharmacy, Abuja" },
  { quote: "I finally know who owes me without scrolling through WhatsApp.", name: "Customer name", role: "Tailor, Enugu" },
  { quote: "The till on my phone means I never miss a sale.", name: "Customer name", role: "Provisions store, Ibadan" },
  { quote: "By far the best tool I have used for my business.", name: "Customer name", role: "Fashion brand, Lekki" },
  { quote: "Sleek, simple and full of features. A perfect fit.", name: "Customer name", role: "Freelance designer" },
  { quote: "Sending invoices and recording deposits takes seconds now.", name: "Customer name", role: "Interior designer, Port Harcourt" },
  { quote: "My staff use the till and I check everything from home.", name: "Customer name", role: "Restaurant owner, Kano" },
  { quote: "Payroll with PAYE worked out for me is my favourite part.", name: "Customer name", role: "Logistics business, Lagos" },
];

const businesses = ["Supermarkets", "Pharmacies", "Fashion brands", "Restaurants", "Salons", "Wholesalers", "Online sellers", "Artisans", "Freelancers", "Logistics"];

const integrations = [
  { name: "Paystack", bg: "#0ba4db", text: "P" },
  { name: "WhatsApp", bg: "#25d366", icon: WhatsappLogo },
  { name: "Email", bg: "#ea4335", icon: EnvelopeSimple },
  { name: "Squad", bg: "#2b1a7a", text: "S" },
  { name: "Shipbubble", bg: "#fa8901", text: "Sb" },
  { name: "Banks", bg: "#0a5219", icon: Bank },
  { name: "Google sign-in", bg: "#4285f4", text: "G" },
  { name: "Excel & CSV", bg: "#107c41", text: "X" },
  { name: "Rekordly AI", bg: "#009e10", icon: Sparkle },
  { name: "Naira", bg: "#121517", icon: CurrencyNgn },
  { name: "Cloud backup", bg: "#6366f1", icon: CloudCheck },
  { name: "Receipts", bg: "#dc7801", icon: Receipt },
];
// Where each tile sits around the centre (percent of the card), left and right arcs.
const orbit = [[6, 18], [17, 8], [27, 20], [5, 44], [16, 34], [8, 70], [19, 62], [28, 82], [94, 18], [83, 8], [73, 20], [95, 44]];

const faqs = [
  { q: "What is Rekordly?", a: "Rekordly is one app for your sales, stock, invoices, expenses, payroll and personal money. It keeps the books correct in the background so you don't need to know accounting." },
  { q: "Can I try Rekordly for free?", a: "Yes. The Free plan has 100 records a month with no card needed. Upgrade only when you need more records, staff logins or features like POS and stock." },
  { q: "Can I have personal and business spaces?", a: "Yes. Each space keeps its own accounts and records, and one plan covers your personal money and your businesses." },
  { q: "Which payments do you support?", a: "Cash, transfer, card and POS at the till, plus online payment through Paystack on your store and invoices." },
  { q: "Is my customers' card information stored?", a: "No. Card payments are handled by the payment provider. Rekordly only records that a payment was made." },
];

function TryLink({ dark = false }: { dark?: boolean }) {
  return (
    <Link href="/login" className={`group inline-flex items-center gap-2 text-[14px] font-medium ${dark ? "text-white" : "text-foreground"}`}>
      Try Rekordly free
      <span className="grid size-5 place-items-center rounded-full bg-primary text-white transition-transform group-hover:translate-x-0.5"><CaretRight size={10} weight="bold" /></span>
    </Link>
  );
}

function Tag({ children, dark = false }: { children: React.ReactNode; dark?: boolean }) {
  return <span className={`inline-flex rounded-full border px-3 py-1 text-[12.5px] ${dark ? "border-white/15 text-white/75" : "border-border text-muted"}`}>{children}</span>;
}

/** Plans come from the server so pricing shows even when the browser can't reach the API. */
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
  const showTestimonials = TESTIMONIALS_READY;
  const quoteColumns = [testimonials.slice(0, 3), testimonials.slice(3, 6), testimonials.slice(6, 9)];

  return (
    <div className="bg-surface text-foreground antialiased">
      <a href="#main-content" className="sr-only z-[60] focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:bg-surface focus:p-3">Skip to content</a>
      <LandingNav />

      <main id="main-content" tabIndex={-1}>
        {/* ---------------------------------- Hero ---------------------------------- */}
        <section aria-labelledby="hero-heading" className="relative overflow-hidden bg-gradient-to-b from-surface-secondary to-surface pt-36 sm:pt-44">
          <div className={`${wrap} text-center`}>
            <Reveal>
              <h1 id="hero-heading" className={`mx-auto max-w-3xl ${h60} ${fade}`}>Run your business<br />like a pro</h1>
            </Reveal>
            <Reveal delay={120}>
              <p className="mx-auto mt-4 max-w-md text-[20px] leading-[1.2] tracking-[-0.1px] text-muted sm:text-[24px]">From first sale to final invoice, we&apos;ve got your back.</p>
            </Reveal>
          </div>
          <Reveal delay={240} className={`${wrap} relative mt-14`}>
            <HeroShots />
          </Reveal>
          <div className="relative pt-10 pb-20 text-center">
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link href="/login" className={pillDark}>Try Rekordly free <CaretRight size={13} weight="bold" /></Link>
              <a href="#pricing" className={pillLight}>See pricing <CaretRight size={13} weight="bold" /></a>
            </div>
          </div>
        </section>

        {/* ----------------------------- Business marquee ----------------------------- */}
        <section aria-label="Who uses Rekordly" className="py-20">
          <p className="text-center text-[16px] text-muted">Built for Nigerian businesses of every kind</p>
          <div className="relative mx-auto mt-8 max-w-[1100px] overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_25%,black_75%,transparent)]">
            <div className="landing-marquee-x flex w-max gap-14">
              {[...businesses, ...businesses].map((name, index) => (
                <span key={`${name}-${index}`} className="inline-flex items-center gap-2 text-[22px] font-semibold tracking-[-0.03em] whitespace-nowrap text-foreground/45">
                  <span className="size-2 rounded-full bg-primary/60" aria-hidden="true" />{name}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* ----------------------------- Feature: sales ----------------------------- */}
        <section id="product" aria-labelledby="sales-heading" className={`${wrap} scroll-mt-24 pt-12 pb-24`}>
          <Reveal className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-xl">
              <h2 id="sales-heading" className={h40}>Keep every sale moving forward</h2>
              <p className="mt-4 text-[18px] leading-[1.5] text-muted"><span className="font-semibold text-foreground">Sell, track and restock</span> from one place. With a till, live stock and real-time totals, you stay organised and customers stay confident.</p>
              <div className="mt-6"><TryLink /></div>
            </div>
            <Tag>Sales & stock</Tag>
          </Reveal>
          <Reveal delay={120} className="mt-12">
            <FeatureShowcase
              tabs={[
                { label: "Sales", icon: <ShoppingCart size={15} />, ui: <img src={LANDING_IMAGES.salesTab} alt="Recent sales in Rekordly" className="h-full w-full object-cover object-left-bottom" /> },
                { label: "Stock", icon: <Package size={15} />, ui: <img src={LANDING_IMAGES.stockTab} alt="Stock levels in Rekordly" className="h-full w-full object-cover object-left-bottom" /> },
              ]}
              caption="Know what's in stock before you sell, and what you sold before you close."
              captionBy="Sales, till and stock in one place"
            />
          </Reveal>
        </section>

        {/* ----------------------------- Feature: money ----------------------------- */}
        <section aria-labelledby="money-heading" className={`${wrap} pb-28`}>
          <Reveal className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-xl">
              <h2 id="money-heading" className={h40}>Track income, get paid, stress less</h2>
              <p className="mt-4 text-[18px] leading-[1.5] text-muted"><span className="font-semibold text-foreground">Send branded invoices</span>, record expenses and keep tabs on what you earn. Whether you sell by the item or by the job, the totals are worked out for you.</p>
              <div className="mt-6"><TryLink /></div>
            </div>
            <Tag>Money management</Tag>
          </Reveal>
          <Reveal delay={120} className="mt-12">
            <FeatureShowcase
              tabs={[
                { label: "Payment tracker", icon: <Receipt size={15} />, ui: <img src={LANDING_IMAGES.paymentsTab} alt="Payments tracker in Rekordly" className="h-full w-full object-cover object-left-bottom" /> },
                { label: "Budget", icon: <ChartPie size={15} />, ui: <img src={LANDING_IMAGES.budgetTab} alt="Monthly budget in Rekordly" className="h-full w-full object-cover object-left-bottom" /> },
              ]}
              caption="Invoices, payments and expenses in one place, so you always know who owes you."
              captionBy="Invoices, payments and budgets"
            />
          </Reveal>
        </section>

        {/* ------------------------- Dark band: built for ------------------------- */}
        <section data-nav="dark" aria-labelledby="built-heading" className="dark overflow-hidden bg-[#063d18] pt-24 text-white">
          <div className={`${wrap} text-center`}>
            <Reveal>
              <h2 id="built-heading" className={`mx-auto max-w-xl ${h40} bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent`}>Built for business owners, powered by simplicity</h2>
              <p className="mx-auto mt-4 max-w-md text-[18px] leading-[1.4] text-white/70">From the first sale to the last payment, your whole day in one app.</p>
              <Link href="/login" className={`${pillGreen} mt-7 hover:bg-primary-hover`}>Try Rekordly free <CaretRight size={13} weight="bold" /></Link>
            </Reveal>
            <Reveal delay={120} className="mx-auto mt-14 grid max-w-4xl grid-cols-2 gap-8 md:grid-cols-4">
              {[[UsersThree, "Your team", "Staff logins with their own roles"], [CurrencyNgn, "Naira first", "Built for how Nigerians sell"], [CloudCheck, "Works offline", "Keeps selling when data drops"], [Sparkle, "Rekordly AI", "Say it and it's recorded"]].map(([Icon, title, text]) => {
                const I = Icon as typeof Sparkle;
                return (
                  <div key={title as string} className="text-center">
                    <I size={22} className="mx-auto text-white/80" />
                    <p className="mt-3 text-[15px] font-medium">{title as string}</p>
                    <p className="mt-1 text-[13px] text-white/55">{text as string}</p>
                  </div>
                );
              })}
            </Reveal>
            <Reveal delay={200} className="mt-16"><img src={LANDING_IMAGES.tablet} alt="Rekordly dashboard on a tablet" className="mx-auto -mb-1 w-full max-w-[1080px]" /></Reveal>
          </div>
        </section>

        {/* ---------------------------- Features carousel ---------------------------- */}
        <section aria-labelledby="carousel-heading" className={`${wrap} py-28`}>
          <Reveal className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <Tag>App features</Tag>
              <h2 id="carousel-heading" className={`mt-4 max-w-md ${h40} ${fade}`}>Sell anywhere, stay in sync</h2>
            </div>
            <TryLink />
          </Reveal>
          <Reveal delay={120} className="mt-12">
            <FeatureCarousel
              cards={[
                { title: "Till on your phone", text: "Ring up sales on the go with the Rekordly till. Cash, transfer or card.", ui: <img src={LANDING_IMAGES.carouselTill} alt="Rekordly till on a phone" className="h-full w-full object-cover" /> },
                { title: "Bookings & orders", text: "See today's orders and deliveries at a glance, and act on them in one tap.", ui: <img src={LANDING_IMAGES.carouselStore} alt="Orders in Rekordly" className="h-full w-full object-cover" /> },
                { title: "Your brand", text: "Your logo and colours on invoices, receipts and your online store.", ui: <img src={LANDING_IMAGES.carouselBrand} alt="Branding settings in Rekordly" className="h-full w-full object-cover" /> },
                { title: "Staff & tasks", text: "Give staff their own login and see who sold what, from anywhere.", ui: <img src={LANDING_IMAGES.carouselTasks} alt="Staff in Rekordly" className="h-full w-full object-cover" /> },
              ]}
            />
          </Reveal>
        </section>

        {/* ------------------------------- Testimonials ------------------------------- */}
        {showTestimonials ? (
          <section aria-labelledby="quotes-heading" className={`${wrap} pb-28`}>
            <Reveal className="text-center">
              <div className="flex justify-center gap-0.5 text-[#fa8901]">{[0, 1, 2, 3, 4].map((star) => <Star key={star} size={18} weight="fill" />)}</div>
              <h2 id="quotes-heading" className={`mx-auto mt-4 max-w-md ${h40} ${fade}`}>What people are saying about Rekordly</h2>
              {!TESTIMONIALS_READY ? <p className="mx-auto mt-4 w-fit rounded-full bg-secondary-soft px-3 py-1 text-[12px] font-medium text-secondary-soft-foreground">Sample quotes: hidden in production until real ones are added</p> : null}
            </Reveal>
            <div className="relative mt-12 grid gap-4 md:grid-cols-3">
              {quoteColumns.map((column, columnIndex) => (
                <div key={columnIndex} className={`space-y-4 ${columnIndex === 1 ? "md:pt-0" : ""}`}>
                  {column.map((item, index) => (
                    <Reveal key={item.role} delay={(columnIndex + index) * 80}>
                      <figure className="rounded-2xl border border-border bg-surface p-5">
                        <div className="flex gap-0.5 text-[#fa8901]">{[0, 1, 2, 3, 4].map((star) => <Star key={star} size={13} weight="fill" />)}</div>
                        <blockquote className="mt-3 text-[15px] leading-[1.5]">“{item.quote}”</blockquote>
                        <figcaption className="mt-4 flex items-center gap-2.5">
                          {/* Placeholder avatar: replace with the customer's photo (160×160). */}
                          <span className="grid size-8 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">{item.role.charAt(0)}</span>
                          <span><span className="block text-[13px] font-medium">{item.name}</span><span className="block text-[12px] text-muted">{item.role}</span></span>
                        </figcaption>
                      </figure>
                    </Reveal>
                  ))}
                </div>
              ))}
              <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-surface to-transparent" />
            </div>
          </section>
        ) : null}

        {/* ------------------------------- Integrations ------------------------------- */}
        <section aria-labelledby="stack-heading" className={`${wrap} pb-28`}>
          <Reveal className="relative overflow-hidden rounded-[28px] border border-border bg-surface">
            <div className="relative h-[460px] sm:h-[520px]">
              {integrations.map((item, index) => {
                const [left, top] = orbit[index];
                const ItemIcon = item.icon;
                return (
                  <span key={item.name} title={item.name} className="absolute grid size-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-border bg-surface shadow-sm max-sm:size-11"
                    style={{ left: `${left}%`, top: `${top}%` }}>
                    <span className="grid size-9 place-items-center rounded-full text-[13px] font-bold text-white max-sm:size-7" style={{ background: item.bg }}>
                      {ItemIcon ? <ItemIcon size={17} weight="fill" /> : item.text}
                    </span>
                  </span>
                );
              })}
              <div className="absolute inset-0 grid place-items-center px-6 text-center">
                <div>
                  <h2 id="stack-heading" className={`${h60} ${fade}`}>Connects to<br />what you use</h2>
                  <Link href="/login" className={`${pillDark} mt-7`}>Try Rekordly free <CaretRight size={13} weight="bold" /></Link>
                </div>
              </div>
            </div>
          </Reveal>
        </section>

        {/* --------------------------- Dark band: pricing --------------------------- */}
        <section data-nav="dark" id="pricing" aria-labelledby="pricing-heading" className="dark scroll-mt-20 bg-[#063d18] py-24 text-foreground">
          <div className={wrap}>
            <Reveal className="flex flex-wrap items-end justify-between gap-6">
              <div>
                <Tag dark>Pricing</Tag>
                <h2 id="pricing-heading" className={`mt-4 max-w-md ${h40} bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent`}>Start free, grow when you&apos;re ready</h2>
              </div>
              <Link href="/plans" className="group inline-flex items-center gap-2 text-[14px] font-medium text-white">
                Compare all plans <span className="grid size-5 place-items-center rounded-full bg-[#fa8901] text-white"><CaretRight size={10} weight="bold" /></span>
              </Link>
            </Reveal>
            <Reveal delay={120}><LandingPricing initialPlans={plans} /></Reveal>
          </div>
        </section>

        {/* ----------------------------------- FAQ ----------------------------------- */}
        <section id="faq" aria-labelledby="faq-heading" className="scroll-mt-20 bg-gradient-to-b from-surface to-surface-secondary py-28">
          <div className="mx-auto w-full max-w-[680px] px-5">
            <Reveal className="text-center">
              <Tag>FAQ&apos;s</Tag>
              <h2 id="faq-heading" className={`mx-auto mt-4 max-w-md ${h40} ${fade}`}>Common questions, simple answers</h2>
              <div className="mt-5"><TryLink /></div>
            </Reveal>
            <Reveal delay={120} className="mt-12 divide-y divide-border border-y border-border">
              {faqs.map(({ q, a }) => (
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

        {/* -------------------------------- Final CTA -------------------------------- */}
        <section aria-labelledby="start-heading" className="py-28 text-center">
          <Reveal>
            <h2 id="start-heading" className={`mx-auto max-w-sm ${h60} ${fade}`}>Ready to<br />get started</h2>
            <p className="mt-4 text-[22px] tracking-[-0.1px] text-muted">No card required.</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Link href="/login" className={pillDark}>Try Rekordly free <CaretRight size={13} weight="bold" /></Link>
              <a href="#pricing" className={pillLight}>See pricing <CaretRight size={13} weight="bold" /></a>
            </div>
          </Reveal>
        </section>
      </main>

      {/* --------------------------------- Footer --------------------------------- */}
      <footer data-nav="dark" className="dark bg-[#063d18] text-foreground">
        <div className={`${wrap} grid gap-12 pt-20 pb-14 md:grid-cols-[1.4fr_auto_auto] md:gap-24`}>
          <div>
            <span className="inline-flex items-center gap-2 text-[26px] font-semibold tracking-[-0.03em] text-white"><Image src="/logo.png" alt="" width={30} height={30} className="rounded-md" />Rekordly</span>
            <p className="mt-6 text-[22px] tracking-[-0.02em] text-white">The money app for your business</p>
            {/* Replace with your real support line and inbox. */}
            <p className="mt-6 flex items-center gap-2 text-[14px] text-white/80"><Phone size={16} />+234 000 000 0000</p>
            <p className="mt-3 flex items-center gap-2 text-[14px] text-white/80"><EnvelopeSimple size={16} />hello@rekordly.app</p>
          </div>
          <nav aria-label="Pages" className="space-y-3 text-[14px]">
            <p className="text-white/50">Pages</p>
            <Link href="/" className="block text-[#fa8901]">Home</Link>
            <a href="#product" className="block text-white/85 hover:text-white">Product</a>
            <a href="#pricing" className="block text-white/85 hover:text-white">Pricing</a>
            <a href="#faq" className="block text-white/85 hover:text-white">FAQ</a>
          </nav>
          <nav aria-label="Information" className="space-y-3 text-[14px]">
            <p className="text-white/50">Information</p>
            <Link href="/support" className="block text-white/85 hover:text-white">Contact</Link>
            <Link href="/privacy" className="block text-white/85 hover:text-white">Privacy policy</Link>
            <Link href="/login" className="block text-white/85 hover:text-white">Sign in</Link>
          </nav>
        </div>
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 border-t border-white/10 py-7 text-[13.5px] text-white/70`}>
          <p>© {new Date().getFullYear()} Rekordly. All rights reserved.</p>
          {/* Replace with your real profile links. */}
          <div className="flex gap-6"><a href="#" className="hover:text-white">LinkedIn</a><a href="#" className="hover:text-white">Instagram</a><a href="#" className="hover:text-white">X</a><a href="#" className="hover:text-white">TikTok</a></div>
        </div>
      </footer>
    </div>
  );
}

