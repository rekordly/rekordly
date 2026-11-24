"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Check, Storefront, UserCircle } from "@phosphor-icons/react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

import { onboardingApi, sessionApi, type OnboardingRole, type SpaceChoice } from "@/lib/auth";
import { sessionQueryKey } from "@/components/providers/session-provider";
import { createSubmissionGuard, useAuthStore } from "@/stores/auth-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { createIdempotencyKey } from "@/lib/utils";
import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { DashboardCard } from "@/components/ui/dashboard-card";
import { ChoiceCards } from "@/components/ui/form-kit";
import { BUSINESS_TYPES } from "@/lib/workspace-modules";

const roleOptions: { value: OnboardingRole; label: string; description: string }[] = [
  { value: "personal", label: "Personal finance", description: "Track income, spending, and everyday money." },
  { value: "freelancer", label: "Freelancer", description: "Keep client income and expenses clear." },
  { value: "small_business", label: "Small business", description: "Manage sales, purchases, and business records." },
  { value: "general_business", label: "Growing business", description: "Set up a fuller workspace for your team." },
];

function StepHeader({ step, title, description }: { step: string; title: string; description: string }) {
  return (
    <div className="mb-8 max-w-2xl">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{step}</p>
      <h1 className="mt-3 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
      <p className="mt-3 text-sm leading-6 text-muted-foreground">{description}</p>
    </div>
  );
}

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
      <div className="mx-auto max-w-3xl py-10 sm:py-16">
        <StepHeader step="01 / 02" title="What are you keeping track of?" description="Choose every option that fits. You can add or change workspaces later." />
        {error ? <Alert status="error" description={error} className="mb-5" /> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {roleOptions.map((option) => {
            const selected = roles.includes(option.value);
            return (
              <button key={option.value} type="button" onClick={() => setRoles((current) => selected ? current.filter((item) => item !== option.value) : [...current, option.value])} className={`rounded-2xl border p-5 text-left transition-colors ${selected ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-primary/50"}`}>
                <div className="flex items-start justify-between gap-4"><span className="font-semibold">{option.label}</span><span className={`flex size-6 items-center justify-center rounded-full border ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>{selected ? <Check size={15} weight="bold" /> : null}</span></div>
                <p className="mt-2 text-sm leading-5 text-muted-foreground">{option.description}</p>
              </button>
            );
          })}
        </div>
        <div className="mt-8"><p className="mb-3 text-sm font-semibold">Which spaces should we create?</p><div className="grid gap-3 sm:grid-cols-3">{(["personal", "business", "all"] as SpaceChoice[]).map((choice) => <button key={choice} type="button" onClick={() => setSpaceChoice(choice)} className={`rounded-2xl border px-4 py-4 text-left text-sm font-medium capitalize ${spaceChoice === choice ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface"}`}>{choice === "all" ? "Personal + business" : choice}</button>)}</div></div>
        <div className="mt-8 flex justify-end"><AppButton size="lg" endContent={<ArrowRight />} isDisabled={!canContinue || preferenceMutation.isPending} onPress={() => preferenceMutation.mutate()}>Continue</AppButton></div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl py-10 sm:py-16">
      <StepHeader step="02 / 02" title="Name your spaces" description="These names appear in your workspace switcher. You can edit them later." />
      {error ? <Alert status="error" description={error} className="mb-5" /> : null}
      <DashboardCard className="gap-5">
        {wantsPersonal ? <AppInput label="Personal space" value={personalName} onChange={(event) => setPersonalName(event.target.value)} placeholder="Personal finance" startContent={<UserCircle />} /> : null}
        {wantsBusiness ? <AppInput label="Business name" value={businessName} onChange={(event) => setBusinessName(event.target.value)} placeholder="Your business name" startContent={<Storefront />} isRequired /> : null}
      </DashboardCard>
      {wantsBusiness ? (
        <div className="mt-6">
          <ChoiceCards
            label="What kind of business is it? We switch on the features it needs. You can change them later."
            options={BUSINESS_TYPES.map((type) => ({ key: type.key, label: type.label, description: type.description }))}
            value={businessType}
            onChange={setBusinessType}
          />
        </div>
      ) : null}
      <div className="mt-8 flex items-center justify-between"><AppButton variant="ghost" onPress={() => router.back()}>Back</AppButton><AppButton size="lg" endContent={<ArrowRight />} isDisabled={(wantsPersonal && personalName.trim().length < 2) || (wantsBusiness && (businessName.trim().length < 2 || !businessType)) || workspaceMutation.isPending} onPress={() => workspaceMutation.mutate()}>Create spaces</AppButton></div>
    </div>
  );
}

const purposes = [
  { key: "personal", label: "Personal money", description: "My income and everyday spending." },
  { key: "sole_owner", label: "My own business", description: "A sole-owner business or registered business name." },
  { key: "company", label: "Company or partnership", description: "Books for a limited company or partnership." },
] as const;

const incomeProfiles = [
  { key: "salary", label: "Regular salary" },
  { key: "freelance", label: "Freelance income" },
  { key: "both", label: "Salary and freelance income" },
  { key: "other", label: "Other income" },
];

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
  const [purpose, setPurpose] = useState<string>(initial ?? "");
  const [details, setDetails] = useState(Boolean(initial));
  const [profile, setProfile] = useState(typeof prefs?.profile === "string" ? prefs.profile : "");
  const [name, setName] = useState(typeof prefs?.business_name === "string" ? prefs.business_name : "");
  const personal = purpose === "personal";
  const choice: SpaceChoice = personal ? "personal" : purpose === "sole_owner" ? "all" : "business";
  const [guard] = useState(createSubmissionGuard);
  const attempt = useRef<{ signature: string; key: string; preferencesSaved?: boolean; result?: Awaited<ReturnType<typeof onboardingApi.createInitialWorkspaces>> } | null>(null);
  const creation = useMutation({
    mutationFn: async () => {
      const signature = JSON.stringify([purpose, profile, name.trim()]);
      if (attempt.current?.signature !== signature) {
        attempt.current = { signature, key: createIdempotencyKey("onboarding") };
      }
      const current = attempt.current;
      if (!current.preferencesSaved) {
        const role: OnboardingRole = personal ? (profile === "freelance" ? "freelancer" : "personal")
          : purpose === "sole_owner" ? "small_business" : "general_business";
        await onboardingApi.savePreferences({ flow_version: 2, space_choice: choice,
          selected_roles: personal && profile === "both" ? ["personal", "freelancer"] : [role], preferences: { purpose, profile, ...(!personal && { business_name: name.trim() }) } });
        current.preferencesSaved = true;
      }
      current.result ??= await onboardingApi.createInitialWorkspaces({ space_choice: choice,
        personal: choice !== "business" ? { name: "Personal finance", base_currency: "NGN", timezone: "Africa/Lagos" } : undefined,
        business: !personal ? { name: name.trim(), base_currency: "NGN", timezone: "Africa/Lagos", business_type: profile, country: "NG" } : undefined },
        current.key);
      const user = await sessionApi.getCurrentUser();
      const preferred = current.result.preferred_workspace_id
        ?? current.result.workspaces.find(({ kind }) => kind === (personal ? "personal" : "business"))?.id;
      if (!user.workspaces.some(({ id }) => id === preferred) || preferred === undefined) {
        throw new Error("Your workspace is still being prepared. Try again.");
      }
      useWorkspaceStore.getState().select(user.id, preferred);
      client.setQueryData(sessionQueryKey, user);
      useAuthStore.getState().setAuthenticated(user);
      router.replace("/dashboard");
    },
  });
  if (creation.isPending || creation.isSuccess) return <div role="status" className="mx-auto py-20 text-center text-xl font-semibold">Creating your workspace…</div>;
  return <div className="mx-auto max-w-3xl py-10 sm:py-16">
    <StepHeader step={details ? "2 of 2" : "1 of 2"} title={!details ? "What are you keeping track of?" : personal ? "Where does your income come from?" : "What kind of work do you do?"}
      description={details ? "You can adjust your features later in Settings." : "Choose how you’ll use Rekordly."} />
    {creation.isError && <Alert status="error" description={creation.error.message} className="mb-5" />}
    {details && !personal && <AppInput label="Business name" isRequired value={name} containerClassName="mb-5" onChange={(e) => setName(e.target.value)} />}
    {details ? <ChoiceCards label={personal ? "Income source" : "Business type"} options={personal ? incomeProfiles : BUSINESS_TYPES.map(({key,label}) => ({key,label}))}
      value={profile} onChange={setProfile} /> : <ChoiceCards label="Purpose" options={[...purposes]} value={purpose}
      onChange={(next) => { if (next !== purpose) setProfile(""); setPurpose(next); }} />}
    <div className="mt-8 flex justify-end gap-3">
      {details && <AppButton variant="ghost" onPress={() => { creation.reset(); setDetails(false); }}>Back</AppButton>}
      <AppButton isDisabled={details ? !profile || (!personal && name.trim().length < 2) : !purpose}
        onPress={() => details ? void guard.run(() => creation.mutateAsync()).catch(() => {}) : setDetails(true)}>{details ? "Create workspace" : "Continue"}</AppButton>
    </div>
  </div>;
}
