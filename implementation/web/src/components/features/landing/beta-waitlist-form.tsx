"use client";

// "Join the beta" form for /beta. Email first (one field and a button, like
// the reference); optional details open underneath. Sends to
// POST /api/v1/public/beta-waitlist.

import { CaretDown, CheckCircle } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";

import { API_BASE_URL } from "@/lib/api";

const input = "h-12 w-full rounded-full border border-border bg-surface-secondary/70 px-5 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted/80 focus:border-primary focus:bg-surface focus:ring-2 focus:ring-primary/20";
const field = "h-11 w-full rounded-[12px] border border-border bg-surface px-3.5 text-[14.5px] text-foreground outline-none transition-colors placeholder:text-muted/70 focus:border-primary focus:ring-2 focus:ring-primary/20";

type State = { status: "idle" | "sending" | "done" } | { status: "error"; message: string };

export function BetaWaitlistForm() {
  const [state, setState] = useState<State>({ status: "idle" });
  const [more, setMore] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    setState({ status: "sending" });
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/public/beta-waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ email: text("email"), full_name: text("full_name"), phone: text("phone"), business_name: text("business_name"), use_case: text("use_case") }),
      });
      if (response.ok) {
        setState({ status: "done" });
        return;
      }
      const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
      setState({ status: "error", message: response.status === 429 ? "Too many tries from your connection. Please wait a minute." : payload?.error?.message ?? "We couldn't add you just now. Please try again." });
    } catch {
      setState({ status: "error", message: "We couldn't reach Rekordly. Check your connection and try again." });
    }
  };

  if (state.status === "done") {
    return (
      <div role="status" className="mx-auto mt-9 flex max-w-md flex-col items-center text-center">
        <CheckCircle size={40} weight="fill" className="text-primary" />
        <p className="mt-3 text-[20px] font-semibold tracking-[-0.02em]">You&apos;re on the list</p>
        <p className="mt-1.5 text-[15px] text-muted">We&apos;ll email you as soon as your spot opens up.</p>
      </div>
    );
  }

  const sending = state.status === "sending";
  return (
    <form onSubmit={submit} className="mx-auto mt-9 w-full max-w-[460px]">
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <label className="sr-only" htmlFor="beta-email">Email</label>
        <input id="beta-email" name="email" type="email" required autoComplete="email" placeholder="Your email" className={input} />
        <button type="submit" disabled={sending} className="h-12 shrink-0 cursor-pointer rounded-full bg-[#121517] px-7 text-[15px] font-medium text-white transition-all hover:-translate-y-px disabled:cursor-wait disabled:opacity-70 dark:bg-white dark:text-[#121517]">
          {sending ? "Joining…" : "Join the beta"}
        </button>
      </div>

      <button type="button" onClick={() => setMore((value) => !value)} aria-expanded={more} className="mx-auto mt-4 flex cursor-pointer items-center gap-1 text-[13px] text-muted hover:text-foreground">
        Tell us about your business (optional) <CaretDown size={12} className={`transition-transform ${more ? "rotate-180" : ""}`} />
      </button>
      <div className={`grid transition-all duration-300 ${more ? "mt-4 grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`} inert={!more}>
        <div className="overflow-hidden">
          <div className="grid gap-3 text-left sm:grid-cols-2">
            <input name="full_name" autoComplete="name" placeholder="Your name" className={field} />
            <input name="phone" type="tel" autoComplete="tel" placeholder="Phone (WhatsApp)" className={field} />
            <input name="business_name" autoComplete="organization" placeholder="Business name" className={`${field} sm:col-span-2`} />
            <textarea name="use_case" rows={3} placeholder="What do you sell, and what would you like Rekordly to help with?" className={`${field} h-auto resize-y py-3 sm:col-span-2`} />
          </div>
        </div>
      </div>

      {state.status === "error" ? <p role="alert" className="mt-3 text-center text-[13.5px] text-danger">{state.message}</p> : null}
      <p className="mt-4 text-center text-[12.5px] text-muted">Free for early members · no card needed</p>
    </form>
  );
}
