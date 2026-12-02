"use client";

// Contact form. There is no public contact endpoint yet, so sending opens the
// visitor's email app with the message filled in, addressed to support.

import { CaretRight } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";

const field = "h-11 w-full rounded-[10px] border border-border bg-surface px-3.5 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted/70 focus:border-primary focus:ring-2 focus:ring-primary/20";

export function ContactForm({ email }: { email: string }) {
  const [sent, setSent] = useState(false);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const from = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    const subject = encodeURIComponent(`Question from ${name}`);
    const body = encodeURIComponent(`${message}\n\n${name}\n${from}`);
    window.location.href = `mailto:${email}?subject=${subject}&body=${body}`;
    setSent(true);
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-[18px] bg-surface-secondary p-5 ring-1 ring-border sm:p-6">
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">Name*</span>
        <input name="name" required autoComplete="name" placeholder="Ada Okafor" className={field} />
      </label>
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">Email*</span>
        <input name="email" type="email" required autoComplete="email" placeholder="ada@yourshop.com" className={field} />
      </label>
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">How can we help you?*</span>
        <textarea name="message" required rows={4} placeholder="Tell us what you need help with" className={`${field} h-auto resize-y py-3`} />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-full bg-primary px-5 text-[14px] font-medium text-white transition-all hover:-translate-y-px hover:bg-primary-hover">
          Send message <CaretRight size={13} weight="bold" />
        </button>
        {sent ? <p role="status" className="text-[13.5px] text-muted">Your email app should open with the message ready to send.</p> : null}
      </div>
    </form>
  );
}
