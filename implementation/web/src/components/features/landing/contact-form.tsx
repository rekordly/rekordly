"use client";

// Contact form: sends the message to the API (POST /api/v1/public/contact),
// where it is saved for the Rekordly team. A hidden "website" field catches
// bots. If the API can't be reached, the visitor can still email us.

import { CaretRight, CheckCircle } from "@phosphor-icons/react";
import { useState, type FormEvent } from "react";

import { API_BASE_URL } from "@/lib/api";

const field = "h-11 w-full rounded-[10px] border bg-surface px-3.5 text-[15px] text-foreground outline-none transition-colors placeholder:text-muted/70 focus:border-primary focus:ring-2 focus:ring-primary/20";

type Field = "name" | "email" | "message";
type State = { status: "idle" | "sending" | "sent" } | { status: "error"; message: string; field?: Field };

export function ContactForm({ email }: { email: string }) {
  const [state, setState] = useState<State>({ status: "idle" });

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // full_name/source match the admin inquiries contract; name stays for the current endpoint.
    const body = {
      full_name: String(data.get("name") ?? ""),
      source: "contact_page",
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      message: String(data.get("message") ?? ""),
      website: String(data.get("website") ?? ""),
    };
    setState({ status: "sending" });
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/public/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body),
      });
      if (response.ok) {
        form.reset();
        setState({ status: "sent" });
        return;
      }
      const payload = (await response.json().catch(() => null)) as { error?: { message?: string; field?: string } } | null;
      const fieldName = payload?.error?.field;
      setState({
        status: "error",
        message: response.status === 429 ? "Too many messages from your connection. Please wait a minute and try again." : payload?.error?.message ?? "We couldn't send your message. Please try again.",
        field: fieldName === "name" || fieldName === "email" || fieldName === "message" ? fieldName : undefined,
      });
    } catch {
      setState({ status: "error", message: "We couldn't reach Rekordly. Check your connection and try again." });
    }
  };

  if (state.status === "sent") {
    return (
      <div role="status" className="flex min-h-[360px] flex-col items-center justify-center rounded-[18px] bg-surface-secondary p-6 text-center ring-1 ring-border">
        <CheckCircle size={40} weight="fill" className="text-primary" />
        <p className="mt-4 text-[20px] font-semibold tracking-[-0.02em]">Message sent</p>
        <p className="mt-2 max-w-xs text-[15px] text-muted">Thanks for reaching out. We&apos;ll reply to your email within one working day.</p>
        <button type="button" onClick={() => setState({ status: "idle" })} className="mt-6 cursor-pointer text-[14px] font-medium text-primary hover:underline">Send another message</button>
      </div>
    );
  }

  const errorFor = (name: Field) => (state.status === "error" && state.field === name ? state.message : null);
  const border = (name: Field) => (errorFor(name) ? "border-danger" : "border-border");
  const sending = state.status === "sending";

  return (
    <form onSubmit={submit} className="relative space-y-5 rounded-[18px] bg-surface-secondary p-5 ring-1 ring-border sm:p-6">
      {/* Honeypot: hidden from people and screen readers. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label>Website<input name="website" type="text" tabIndex={-1} autoComplete="off" /></label>
      </div>
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">Name*</span>
        <input name="name" required maxLength={120} autoComplete="name" placeholder="Ada Okafor" aria-invalid={Boolean(errorFor("name"))} className={`${field} ${border("name")}`} />
        {errorFor("name") ? <span className="mt-1.5 block text-[13px] text-danger">{errorFor("name")}</span> : null}
      </label>
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">Email*</span>
        <input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="ada@yourshop.com" aria-invalid={Boolean(errorFor("email"))} className={`${field} ${border("email")}`} />
        {errorFor("email") ? <span className="mt-1.5 block text-[13px] text-danger">{errorFor("email")}</span> : null}
      </label>
      <label className="block">
        <span className="mb-2 block text-[14px] font-medium">How can we help you?*</span>
        <textarea name="message" required maxLength={5000} rows={4} placeholder="Tell us what you need help with" aria-invalid={Boolean(errorFor("message"))} className={`${field} ${border("message")} h-auto resize-y py-3`} />
        {errorFor("message") ? <span className="mt-1.5 block text-[13px] text-danger">{errorFor("message")}</span> : null}
      </label>
      {state.status === "error" && !state.field ? (
        <p role="alert" className="rounded-[10px] bg-danger/10 px-3.5 py-2.5 text-[13.5px] text-danger">
          {state.message} You can also email us at <a href={`mailto:${email}`} className="font-medium underline">{email}</a>.
        </p>
      ) : null}
      <button type="submit" disabled={sending} className="inline-flex h-10 cursor-pointer items-center gap-1 rounded-full bg-primary px-5 text-[14px] font-medium text-white transition-all hover:-translate-y-px hover:bg-primary-hover disabled:cursor-wait disabled:opacity-70">
        {sending ? "Sending…" : "Send message"} {sending ? null : <CaretRight size={13} weight="bold" />}
      </button>
    </form>
  );
}
