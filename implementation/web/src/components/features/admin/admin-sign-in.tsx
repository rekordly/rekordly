"use client";

// Admin sign-in (admin.rekordly.com/login → /admin/login). Password only: no
// Google, magic link or sign-up. After signing in it confirms the account is a
// platform admin before opening the portal; other accounts are told plainly
// and signed straight back out.

import { ArrowRight, EnvelopeSimple, LockKey, ShieldCheck } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { adminApi, adminKeys, errorStatus } from "@/lib/admin-ops";
import { authApi, sessionApi } from "@/lib/auth";

/** Only same-site admin paths are allowed as a return address. */
function safeReturnTo(value: string | null) {
  return value && value.startsWith("/admin") && !value.startsWith("//") && !value.startsWith("/admin/login") ? value : "/admin";
}

export function AdminSignIn() {
  const router = useRouter();
  const params = useSearchParams();
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await authApi.signInWithPassword({ email: email.trim().toLowerCase(), password });
    } catch (err: unknown) {
      setPassword("");
      setError(errorStatus(err) === 429 ? "Too many attempts. Wait a minute and try again." : "Email or password is incorrect.");
      setBusy(false);
      return;
    }
    try {
      const me = await adminApi.me();
      if (!me.is_platform_admin) throw Object.assign(new Error("forbidden"), { status: 403 });
      queryClient.setQueryData(adminKeys.me(), me);
      router.replace(safeReturnTo(params.get("return_to")));
    } catch (err: unknown) {
      // Signed in, but not an admin: don't leave a session behind on the admin host.
      await sessionApi.logout().catch(() => undefined);
      setPassword("");
      setError(errorStatus(err) === 403 ? "This account doesn't have platform admin access." : "Signed in, but the admin portal couldn't confirm your access. Try again.");
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-dvh place-items-center bg-background px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex items-center justify-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
          <img src="/logo.png" alt="" className="size-8 rounded-lg" />
          <span className="text-[19px] font-bold tracking-tight">Rekordly</span>
          <span className="rounded-md bg-danger/10 px-1.5 py-0.5 text-[10.5px] font-semibold tracking-[0.04em] text-danger uppercase">Admin</span>
        </div>

        <div className="rounded-3xl border border-border bg-surface p-7 sm:p-8">
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">Sign in to the admin portal</h1>
          <p className="mt-1 text-[13px] text-muted">For Rekordly platform admins only.</p>

          {error ? <Alert className="mt-5" status="error" description={error} onDismiss={() => setError(null)} /> : null}

          <form onSubmit={submit} noValidate className="mt-5 flex flex-col gap-4">
            <AppInput label="Email" type="email" autoComplete="username" inputMode="email" placeholder="you@rekordly.com" startContent={<EnvelopeSimple />} value={email} onChange={(event) => setEmail(event.target.value)} isDisabled={busy} isRequired />
            <AppInput label="Password" type="password" autoComplete="current-password" placeholder="Your password" startContent={<LockKey />} value={password} onChange={(event) => setPassword(event.target.value)} isDisabled={busy} isRequired />
            <AppButton type="submit" fullWidth isLoading={busy} endContent={busy ? undefined : <ArrowRight weight="bold" />} label={busy ? "Checking…" : "Sign in"} />
          </form>

          <div className="mt-5 flex items-center justify-between text-[13px]">
            <Link href="/forgot-password" className="font-medium text-link hover:underline">Forgot password?</Link>
            <span className="inline-flex items-center gap-1 text-muted"><ShieldCheck size={14} />Restricted area</span>
          </div>
        </div>
      </div>
    </div>
  );
}
