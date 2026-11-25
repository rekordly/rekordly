# Codex prompt — Two-step onboarding and workspace navigation

Copy everything below the line into Codex.

---

You are working in `/home/emperortech/Documents/Code/rekordly`. The web app uses Next.js 16, HeroUI v3 and Tailwind v4 under `implementation/web`. Deliver the onboarding UI and navigation behavior while Antigravity implements the API.

**Read first**

1. `AGENT_RULES.md`, `implementation/web/AGENTS.md` and the relevant installed Next.js guide.
2. `planning/frontend-form-standard.md`, `planning/frontend-page-standard.md` and `planning/frontend-ui-consistency-standard.md`.
3. `planning/52-onboarding-workspaces-and-modules.md`, `planning/53-onboarding-agent-assignments.md` and the v2 contract table in `planning/54-antigravity-onboarding-prompt.md`.

**Setup and ownership**

Use a dedicated Codex branch based on the same local `master` SHA as Antigravity. Carry over the existing changes in `onboarding-screen.tsx`. Own web changes. Keep both agents in separate checkouts and leave commits ready for integration.

## 1. Finish the onboarding flow

Open `src/app/onboarding/{use-case,spaces}/page.tsx` and `layout.tsx`, `src/components/auth/{onboarding-screen,onboarding-route}.tsx`, `src/lib/auth.ts`, and the session provider. The existing guided screen is the starting point.

1. Show purpose first with three choices. Then show four income choices for Personal, or a business name and one business profile choice for Business. Use the existing onboarding shell, `ChoiceCards`, `AppInput` and `AppButton`. Back keeps relevant answers. A change of purpose clears an incompatible profile.
2. Submit once from the final step using the existing API functions with the exact v2 payload in plan 54. Let the API provision the recommended spaces and defaults. Keep answers after errors. Show “Creating your workspace…” from submission until session and workspace selection are ready. Block duplicate clicks without disabling retry after a failure.
3. Refresh session state, select the API-preferred workspace and open its dashboard. Trace `src/components/layout/workspace-switcher.tsx` and the workspace store to reuse the selection path. Verify v1 users already on the spaces route can finish and that a user resuming v2 can recover the answers they saved.

## 2. Wire navigation and feature settings

Trace `src/lib/workspace-modules.ts` and `src/components/layout/use-navigation.ts` to the current feature settings entry. Use per-workspace module responses and existing permission checks for menu visibility. Hide empty groups. Verify a stock-focused retailer and a service business receive different menus, including Quotations where enabled. Keep contextual entry points for historical records. On workspace switch, route to the destination dashboard when the current route is unavailable there.

Reuse the existing feature settings controls for enable and disable. Show selected state and permission errors from the API. Follow the page standard for the settings list and the form standard for onboarding. Keep choices short and use the existing layout and shared components. Check keyboard operation, desktop and 375px widths, and both themes.

## 3. Verify and hand off

Run `npm run type-check`, `npm run lint`, `npm test` and `npm run build` from `implementation/web`. With the integrated API, complete each row of the plan 54 matrix. Check the first dashboard, actual menu, a workspace switch, later feature enablement, a failed submission and retry, and v1 resume. Report the base SHA, commits, exact checks, and any journey that could not be verified. Commit the onboarding flow and navigation work separately.
