"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Briefcase, Buildings, Check, DotsThreeCircle, Hammer, Key, Laptop, Money, ShoppingCartSimple, Stack, Storefront, Truck, UserCircle, Wrench, type Icon as PhosphorIcon } from "@phosphor-icons/react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState, type ReactNode } from "react";

import { buildOnboardingRequests, onboardingApi, sessionApi, type OnboardingPurpose, type OnboardingRole, type SpaceChoice } from "@/lib/auth";
import { sessionQueryKey } from "@/components/providers/session-provider";
import { createSubmissionGuard, useAuthStore } from "@/stores/auth-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { createIdempotencyKey } from "@/lib/utils";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { ChoiceCards } from "@/components/ui/form-kit";
import { BUSINESS_TYPES } from "@/lib/workspace-modules";
import { billingApi, billingKeys } from "@/lib/billing";
import { isFree, planName, tierOf } from "@/lib/billing-plans";
import { formatMinorAmount } from "@/lib/money";
import type { PlanVersion } from "@/types/billing";

const roleOptions: { value: OnboardingRole; label: string; description: string }[] = [
  { value: "personal", label: "Personal finance", description: "Track income, spending, and everyday money." },
  { value: "freelancer", label: "Freelancer", description: "Keep client income and expenses clear." },
  { value: "small_business", label: "Small business", description: "Manage sales, purchases, and business records." },
  { value: "general_business", label: "Growing business", description: "Set up a fuller workspace for your team." },
];

function StepHeader({ step, total = 2, title, description }: { step: number; total?: number; title: string; description?: string }) {
  return (
    <div className="mb-7">
      <div className="flex items-center gap-1.5" aria-label={`Step ${step} of ${total}`}>
        {Array.from({ length: total }).map((_, index) => (
          <span key={index} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${index < step ? "bg-primary" : "bg-default"}`} />
        ))}
      </div>
      <p className="mt-5 text-[13px] font-medium text-muted">Step {step} of {total}</p>
      <h1 className="mt-1 text-[26px] font-semibold tracking-[-0.02em] sm:text-[30px]">{title}</h1>
      {description ? <p className="mt-2 text-[15px] text-muted">{description}</p> : null}
    </div>
  );
}

/** The onboarding card: header, the step's fields, then Back on the left and the main button on the right. */
function StepCard({ children, footer }: { children: ReactNode; footer: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-xl py-6 sm:py-10">
      <div className="rounded-3xl border border-border bg-surface p-6 sm:p-8 md:border-0 md:bg-transparent md:p-0">
        {children}
        <div className="mt-8 flex items-center justify-between gap-3 border-t border-separator pt-5">{footer}</div>
      </div>
    </div>
  );
}

const BUSINESS_ICONS: Record<string, PhosphorIcon> = {
  retail: Storefront,
  online_seller: ShoppingCartSimple,
  service: Wrench,
  maker: Hammer,
  rental: Key,
  wholesale: Truck,
  general_business: Briefcase,
};

function LegacyOnboardingScreen() {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const user = useAuthStore((state) => state.user);
  const [roles, setRoles] = useState<OnboardingRole[]>(
    (user?.onboarding?.selected_roles ?? []) as OnboardingRole[],
  );
  const [spaceChoice, setSpaceChoice] = useState<SpaceChoice>(
    (user?.onboarding?.space_choice as SpaceChoice | undefined) ?? "all",
  );
  const [error, setError] = useState<string | null>(null);
  const [personalName, setPersonalName] = useState("Personal finance");
  const [businessName, setBusinessName] = useState("");
  // Decides which features the business starts with; they can be changed later in Settings → Features.
  const [businessType, setBusinessType] = useState<string>("");

  const isUseCase = pathname.endsWith("/use-case");
  const wantsPersonal = spaceChoice === "personal" || spaceChoice === "all";
  const wantsBusiness = spaceChoice === "business" || spaceChoice === "all";

  const preferenceMutation = useMutation({
    mutationFn: () => onboardingApi.savePreferences({ flow_version: 1, selected_roles: roles, space_choice: spaceChoice, preferences: {} }),
    onSuccess: () => router.push("/onboarding/spaces"),
    onError: (mutationError: Error) => setError(mutationError.message),
  });
  const workspaceMutation = useMutation({
    mutationFn: () => onboardingApi.createInitialWorkspaces({
      space_choice: spaceChoice,
      personal: wantsPersonal ? { name: personalName.trim(), base_currency: "NGN", timezone: "Africa/Lagos" } : undefined,
      business: wantsBusiness ? { name: businessName.trim(), base_currency: "NGN", timezone: "Africa/Lagos", business_type: businessType || "general_business", country: "NG" } : undefined,
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: sessionQueryKey });
      router.replace("/dashboard");
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  const canContinue = useMemo(() => roles.length > 0 && Boolean(spaceChoice), [roles.length, spaceChoice]);
  if (isUseCase) {
    return (
      <StepCard footer={<><span /><AppButton size="lg" endContent={<ArrowRight />} isDisabled={!canContinue || preferenceMutation.isPending} onPress={() => preferenceMutation.mutate()}>Continue</AppButton></>}>
        <StepHeader step={1} title="What are you keeping track of?" description="Choose all that fit." />
        {error ? <Alert status="error" description={error} className="mb-5" /> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {roleOptions.map((option) => {
            const selected = roles.includes(option.value);
            return (
              <button key={option.value} type="button" onClick={() => setRoles((current) => selected ? current.filter((item) => item !== option.value) : [...current, option.value])} className={`rounded-2xl border p-5 text-left transition-colors ${selected ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-primary/50"}`}>
                <div className="flex items-start justify-between gap-4"><span className="font-semibold">{option.label}</span><span className={`flex size-6 items-center justify-center rounded-full border ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{selected ? <Check size={15} weight="bold" /> : null}</span></div>
                <p className="mt-2 text-sm leading-5 text-muted">{option.description}</p>
              </button>
            );
          })}
        </div>
        <div className="mt-8"><p className="mb-3 text-sm font-semibold">Which spaces should we create?</p><div className="grid gap-3 sm:grid-cols-3">{(["personal", "business", "all"] as SpaceChoice[]).map((choice) => <button key={choice} type="button" onClick={() => setSpaceChoice(choice)} className={`rounded-2xl border px-4 py-4 text-left text-sm font-medium capitalize ${spaceChoice === choice ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface"}`}>{choice === "all" ? "Personal + business" : choice}</button>)}</div></div>
      </StepCard>
    );
  }

  return (
    <StepCard footer={<><AppButton variant="ghost" onPress={() => router.back()}>Back</AppButton><AppButton size="lg" endContent={<ArrowRight />} isDisabled={(wantsPersonal && personalName.trim().length < 2) || (wantsBusiness && (businessName.trim().length < 2 || !businessType)) || workspaceMutation.isPending} isLoading={workspaceMutation.isPending} onPress={() => workspaceMutation.mutate()}>Create spaces</AppButton></>}>
      <StepHeader step={2} title="Name your spaces" description="You can change these later." />
      {error ? <Alert status="error" description={error} className="mb-5" /> : null}
      <div className="space-y-4">
        {wantsPersonal ? <AppInput label="Personal space" value={personalName} onChange={(event) => setPersonalName(event.target.value)} placeholder="Personal finance" startContent={<UserCircle />} /> : null}
        {wantsBusiness ? <AppInput label="Business name" value={businessName} onChange={(event) => setBusinessName(event.target.value)} placeholder="Your business name" startContent={<Storefront />} isRequired /> : null}
      </div>
      {wantsBusiness ? (
        <div className="mt-6">
          <ChoiceCards
            label="What kind of business is it?"
            options={BUSINESS_TYPES.map((type) => ({ key: type.key, label: type.label, description: type.description, icon: BUSINESS_ICONS[type.key] }))}
            value={businessType}
            onChange={setBusinessType}
          />
        </div>
      ) : null}
    </StepCard>
  );
}

const purposes = [
  { key: "personal", label: "Personal money", description: "My income and everyday spending.", icon: UserCircle },
  { key: "sole_owner", label: "My own business", description: "A business I run on my own.", icon: Storefront },
  { key: "company", label: "Company or partnership", description: "Books for a company or partnership.", icon: Buildings },
] as const;

const incomeProfiles = [
  { key: "salary", label: "Regular salary", description: "A monthly or weekly wage.", icon: Money },
  { key: "freelance", label: "Freelance or gigs", description: "Paid per job or project.", icon: Laptop },
  { key: "both", label: "Both", description: "A salary plus side work.", icon: Stack },
  { key: "other", label: "Something else", description: "Allowances, support or other income.", icon: DotsThreeCircle },
];

/** Last step: one plan for the whole account. Free during beta; paid plans go to checkout after setup. */
function PlanChoice({ value, onChange }: { value: string; onChange: (tier: string) => void }) {
  const plans = useQuery({ queryKey: billingKeys.plans(), queryFn: () => billingApi.listPlans({ is_addon: false }) });
  const mode = useQuery({ queryKey: billingKeys.commercialMode(), queryFn: () => billingApi.getCommercialMode() });
  const tiers = (plans.data ?? [])
    .filter((plan) => !plan.is_addon && plan.is_available !== false && (isFree(plan) || plan.billing_interval === "monthly"))
    .filter((plan, index, list) => list.findIndex((other) => tierOf(other) === tierOf(plan)) === index)
    .sort((left, right) => (left.tier_rank ?? 99) - (right.tier_rank ?? 99));
  const beta = mode.data ? !mode.data.checkout_enabled : false;
  const highlight = (plan: PlanVersion) => {
    const value = (key: string) => plan.limits?.[key];
    const records = value("records.confirmed.monthly");
    const staff = value("business.staff.active.max");
    return [
      records === undefined ? null : records < 0 ? "Unlimited records" : `${records.toLocaleString()} records a month`,
      staff === undefined ? null : staff <= 0 ? "Just you" : `${staff} staff ${staff === 1 ? "login" : "logins"}`,
    ].filter(Boolean).join(" · ");
  };

  if (plans.isPending) return <div className="space-y-2">{[0, 1, 2, 3].map((item) => <div key={item} className="h-[72px] animate-pulse rounded-2xl bg-surface-secondary" />)}</div>;
  if (plans.isError) return <Alert status="error" description="Couldn't load plans. You can choose one later in Settings." />;
  return (
    <div className="space-y-3">
      {beta ? <Alert status="success" title="Free during beta" description="Pick the plan you'd want. You won't be charged while Rekordly is in beta." /> : null}
      <div role="radiogroup" aria-label="Plan" className="space-y-2">
        {tiers.map((plan) => {
          const tier = tierOf(plan);
          const active = tier === value;
          return (
            <button key={plan.id} type="button" role="radio" aria-checked={active} onClick={() => onChange(tier)}
              className={`flex w-full cursor-pointer items-center gap-3 rounded-2xl border px-4 py-3.5 text-left transition-colors ${active ? "border-primary bg-primary-soft/50" : "border-border bg-surface hover:bg-surface-secondary"}`}>
              <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${active ? "border-primary bg-primary text-white" : "border-border"}`}>
                {active ? <Check size={11} weight="bold" /> : null}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[14.5px] font-semibold">
                  {planName(plan)}
                  {plan.is_popular ? <span className="rounded-md bg-primary-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-primary">Popular</span> : null}
                </span>
                <span className="block truncate text-[12.5px] text-muted">{plan.description || highlight(plan)}</span>
                {plan.description && highlight(plan) ? <span className="block truncate text-[12px] text-muted">{highlight(plan)}</span> : null}
              </span>
              <span className="shrink-0 text-right">
                <span className="block text-[15px] font-semibold tabular">{isFree(plan) ? "Free" : formatMinorAmount(plan.price_minor, plan.currency, 0)}</span>
                {!isFree(plan) ? <span className="text-[11.5px] text-muted">{beta ? "free in beta" : "/month"}</span> : null}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function OnboardingScreen() {
  const path = usePathname();
  const onboarding = useAuthStore((state) => state.user?.onboarding);
  if (path.endsWith("/spaces") && onboarding?.flow_version !== 2) return <LegacyOnboardingScreen />;
  return <GuidedOnboarding />;
}

function GuidedOnboarding() {
  const router = useRouter();
  const client = useQueryClient();
  const progress = useAuthStore((state) => state.user?.onboarding);
  const prefs = progress?.preferences;
  const initial = purposes.find((item) => item.key === prefs?.purpose)?.key;
  const [purpose, setPurpose] = useState<OnboardingPurpose | "">(initial ?? "");
  const [stage, setStage] = useState<1 | 2 | 3>(initial ? 2 : 1);
  const details = stage >= 2;
  const choosingPlan = stage === 3;
  const [planDraft, setPlan] = useState<string | null>(typeof prefs?.plan_choice === "string" ? prefs.plan_choice : null);
  const mode = useQuery({ queryKey: billingKeys.commercialMode(), queryFn: () => billingApi.getCommercialMode() });
  const plans = useQuery({ queryKey: billingKeys.plans(), queryFn: () => billingApi.listPlans({ is_addon: false }) });
  const [profile, setProfile] = useState(typeof prefs?.profile === "string" ? prefs.profile : "");
  const [name, setName] = useState(typeof prefs?.business_name === "string" ? prefs.business_name : "");
  const personal = purpose === "personal";
  const plan = planDraft ?? (personal ? "free" : "business");
  const [guard] = useState(createSubmissionGuard);
  const attempt = useRef<{ signature: string; key: string; preferencesSaved?: boolean; result?: Awaited<ReturnType<typeof onboardingApi.createInitialWorkspaces>> } | null>(null);
  const creation = useMutation({
    mutationFn: async () => {
      const signature = JSON.stringify([purpose, profile, name.trim(), plan]);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, key: createIdempotencyKey("onboarding") };
      }
      const current = attempt.current;
      if (!purpose) throw new Error("Choose what you want to track.");
      const requests = buildOnboardingRequests(purpose, profile, name, plan);
      if (!current.preferencesSaved) {
        await onboardingApi.savePreferences(requests.preferences);
        current.preferencesSaved = true;
      }
      current.result ??= await onboardingApi.createInitialWorkspaces(requests.workspaces, current.key);
      const user = await sessionApi.getCurrentUser();
      const preferred = current.result.preferred_workspace_id
        ?? current.result.workspaces.find(({ kind }) => kind === (personal ? "personal" : "business"))?.id;
      if (!user.workspaces.some(({ id }) => id === preferred) || preferred === undefined) {
        throw new Error("Your workspace is still being prepared. Try again.");
      }
      useWorkspaceStore.getState().select(user.id, preferred);
      client.setQueryData(sessionQueryKey, user);
      useAuthStore.getState().setAuthenticated(user);
      // A paid plan chosen while checkout is open goes straight to payment.
      const chosen = (plans.data ?? []).find((item) => tierOf(item) === plan && item.billing_interval === "monthly" && !isFree(item));
      if (mode.data?.checkout_enabled && chosen) {
        try {
          const subject = await billingApi.getWorkspaceBillingSubject(preferred);
          const intent = await billingApi.createCheckoutIntent(subject.subject.id, chosen.id, `onboarding-${current.key}`, Boolean(chosen.auto_renew_available));
          if (intent.authorization_url) {
            window.location.href = intent.authorization_url;
            return;
          }
          router.replace(`/billing/checkout?intentId=${intent.id}`);
          return;
        } catch {
          router.replace("/plans");
          return;
        }
      }
      router.replace("/dashboard");
    },
  });
  if (creation.isPending || creation.isSuccess) {
    return (
      <div role="status" className="mx-auto flex max-w-md flex-col items-center py-24 text-center">
        <span className="size-10 animate-spin rounded-full border-[3px] border-primary border-t-transparent" aria-hidden="true" />
        <p className="mt-6 text-[20px] font-semibold tracking-[-0.01em]">Setting up your workspace</p>
        <p className="mt-1.5 text-[14px] text-muted">This only takes a moment.</p>
      </div>
    );
  }
  const canContinue = choosingPlan ? Boolean(plan) : details ? Boolean(profile) && (personal || name.trim().length >= 2) : Boolean(purpose);
  const paidChoice = (plans.data ?? []).some((item) => tierOf(item) === plan && !isFree(item));
  const finishLabel = mode.data?.checkout_enabled && paidChoice ? "Continue to payment" : "Create workspace";
  return (
    <StepCard
      footer={<>
        {details ? <AppButton variant="ghost" startContent={<ArrowLeft />} onPress={() => { creation.reset(); setStage(choosingPlan ? 2 : 1); }}>Back</AppButton> : <span />}
        <AppButton size="lg" endContent={choosingPlan ? undefined : <ArrowRight />} isDisabled={!canContinue}
          onPress={() => (choosingPlan ? void guard.run(() => creation.mutateAsync()).catch(() => {}) : setStage(details ? 3 : 2))}>
          {choosingPlan ? finishLabel : "Continue"}
        </AppButton>
      </>}
    >
      <StepHeader step={stage} total={3}
        title={choosingPlan ? "Choose your plan" : !details ? "What do you want to keep track of?" : personal ? "Where does your money come from?" : "Tell us about your business"}
        description={choosingPlan ? "One plan covers your personal money and your business." : details ? "We'll switch on what you need. You can change it later." : undefined} />
      {creation.isError ? <Alert status="error" description={creation.error.message} className="mb-5" /> : null}
      {choosingPlan ? <PlanChoice value={plan} onChange={setPlan} /> : null}
      {details && !choosingPlan && !personal ? (
        <AppInput label="Business name" isRequired autoFocus placeholder="e.g. Kola Ventures" value={name} containerClassName="mb-5" startContent={<Storefront />} onChange={(e) => setName(e.target.value)} />
      ) : null}
      {choosingPlan ? null : details ? (
        <ChoiceCards
          label={personal ? "Main income" : "Business type"}
          options={personal ? incomeProfiles : BUSINESS_TYPES.map(({ key, label, description }) => ({ key, label, description, icon: BUSINESS_ICONS[key] }))}
          value={profile}
          onChange={setProfile}
        />
      ) : (
        <ChoiceCards label="Choose one" options={[...purposes]} value={purpose} onChange={(next) => { if (next !== purpose) setProfile(""); setPurpose(next); }} />
      )}
    </StepCard>
  );
}
