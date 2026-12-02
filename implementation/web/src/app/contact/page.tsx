import type { Metadata } from "next";
import { CaretRight, EnvelopeSimple, InstagramLogo, WhatsappLogo } from "@phosphor-icons/react/dist/ssr";

import { ContactForm } from "@/components/features/landing/contact-form";
import { LandingFooter, SUPPORT_EMAIL } from "@/components/features/landing/landing-footer";
import { LandingNav } from "@/components/features/landing/landing-nav";
import { fade, h40, h60, wrap } from "@/components/features/landing/landing-styles";
import { Reveal } from "@/components/features/landing/motion";

export const metadata: Metadata = {
  title: "Contact | Rekordly",
  description: "Questions about Rekordly? Send us a message and we'll get back to you.",
};

// Replace the WhatsApp number and Instagram handle with your real ones.
const channels = [
  { icon: WhatsappLogo, title: "WhatsApp", text: "Chat with the team for quick answers about your account or a feature.", cta: "Chat with us", href: "https://wa.me/2340000000000" },
  { icon: EnvelopeSimple, title: "Email", text: "Send screenshots or longer questions and we'll reply within a working day.", cta: "Email us", href: `mailto:${SUPPORT_EMAIL}` },
  { icon: InstagramLogo, title: "Instagram", text: "Tips, new features and how other business owners use Rekordly.", cta: "Follow us", href: "#" },
];

export default function ContactPage() {
  return (
    <div className="bg-surface text-foreground antialiased">
      <LandingNav />
      <main id="main-content" tabIndex={-1} className="bg-gradient-to-b from-surface-secondary to-surface pt-36 pb-28 sm:pt-44">
        <div className={wrap}>
          <Reveal className="text-center">
            <span className="inline-flex rounded-full border border-border px-3 py-1 text-[12.5px] text-muted">Contact</span>
            <h1 className={`mt-4 ${h60} ${fade}`}>Let&apos;s connect</h1>
            <p className="mx-auto mt-4 max-w-md text-[20px] leading-[1.3] text-muted sm:text-[22px]">Have a question about Rekordly? Send us a message and we&apos;re happy to help.</p>
          </Reveal>

          <Reveal delay={120} className="mt-14 grid items-center gap-8 rounded-[24px] bg-surface p-5 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_12px_40px_-12px_rgba(0,0,0,0.12)] ring-1 ring-border sm:p-8 md:grid-cols-2 md:gap-12">
            <div className="md:px-6">
              <h2 className={`${h40} ${fade} max-w-sm`}>Fill out the form and we&apos;ll get back to you</h2>
              <p className="mt-4 max-w-sm text-[16px] leading-[1.55] text-muted">We read every message. Most replies go out within one working day, Monday to Saturday.</p>
            </div>
            <ContactForm email={SUPPORT_EMAIL} />
          </Reveal>

          <Reveal delay={200} className="mt-5 grid gap-5 md:grid-cols-3">
            {channels.map(({ icon: Icon, title, text, cta, href }) => (
              <article key={title} className="flex flex-col rounded-[18px] bg-surface p-6 ring-1 ring-border">
                <Icon size={22} className="text-primary" />
                <h3 className="mt-4 text-[17px] font-semibold tracking-[-0.01em]">{title}</h3>
                <p className="mt-1.5 text-[14.5px] leading-[1.55] text-muted">{text}</p>
                <a href={href} className="mt-5 inline-flex w-fit items-center gap-1 rounded-full border border-border px-3.5 py-1.5 text-[13.5px] font-medium transition-colors hover:bg-surface-secondary">
                  {cta} <CaretRight size={12} weight="bold" />
                </a>
              </article>
            ))}
          </Reveal>
        </div>
      </main>
      <LandingFooter current="contact" />
    </div>
  );
}
