# Antigravity prompt — Onboarding API and workspace defaults

Copy everything below the line into Antigravity.

---

You are working in `/home/emperortech/Documents/Code/rekordly`. Rekordly uses Go, Gin, pgx and sqlc under `implementation/api`. Deliver the backend for short onboarding while Codex builds the web flow.

**Read first**

1. `AGENT_RULES.md`, then `planning/45-agent-build-standards.md` for engineering conventions. Use the current Linux setup in `planning/48-linux-setup-and-verification.md` and the branch and verification instructions below for this assignment.
2. `planning/52-onboarding-workspaces-and-modules.md` and `planning/53-onboarding-agent-assignments.md`.
3. `planning/55-codex-onboarding-prompt.md` for the matching web contract. Read the three frontend standards linked from plan 53 when reviewing the integrated flow.

**Setup and ownership**

Create branch `work/antigravity-onboarding` from local `master` in a separate checkout. Record the base SHA. Codex already has changes in the shared checkout. Use only API and database files for implementation. Leave commits on the agent branch for integration. If a migration is necessary, coordinate its number with the owner before choosing one.

## 1. Trace the existing request path

Open `implementation/api/internal/auth/handler.go`, `onboarding.go`, and `me.go`. Follow `SaveOnboardingPreferences`, `CreateInitialWorkspaces` and `ensureOwnedWorkspace`. Find the existing transaction, idempotency handling, response fields and workspace selection behavior. Then read `internal/finance/workspace_modules.go` and `workspace_modules_test.go`, `sqlc/queries/workspace_modules.sql` and migrations `000006_sessions_and_onboarding.sql` and `000079_workspace_modules.sql`. Locate the registered module routes and authorization checks before editing.

## 2. Implement and validate the v2 contract

Reuse `PUT /api/v1/me/onboarding/preferences` and `POST /api/v1/me/onboarding/workspaces`. The web client sends the existing workspace creation payload after saving preferences. Validate the submitted creation scope and business type against the saved answers on the server.

| Saved preferences | Existing selected_roles | space_choice | Result |
|---|---|---|---|
| purpose personal, profile salary | personal | personal | Personal with Salary |
| purpose personal, profile freelance | freelancer | personal | Personal with Gigs |
| purpose personal, profile both | personal, freelancer | personal | Personal with Salary and Gigs |
| purpose personal, profile other | personal | personal | Personal with the basic menu |
| purpose sole_owner, profile a business type | small_business | all | Business first, plus the owner's Personal space |
| purpose company, profile a business type | general_business | business | Business first, Personal available later |

For v2 use `flow_version: 2` and a `preferences` object containing `purpose` and `profile`. Preserve optional `business_name` for Business so the client can resume with a saved name. Business profile values are `retail`, `online_seller`, `service`, `maker`, `rental`, `wholesale` and `general_business`. The existing creation payload contains `space_choice` and the selected `personal` and/or `business` configuration. Business sends the matching `business_type`. Preserve v1 requests and the existing success envelope. Share actual response and error examples with Codex.

## 3. Provision workspaces and apply defaults

1. Derive defaults in one server policy. Reuse the existing module store and workspace-type defaults where they match plan 52. Verify the actual persisted and returned values. For new v2 workspaces, general business starts with a basic menu. For a legacy workspace preserve its current behavior. The Personal workspace provisioned alongside Business starts with a basic Personal menu.
2. Inspect how Quotations is exposed today. If it lacks a module key, add a Business quotations capability through the existing module registry and persistence and tell Codex its exact key. Service profiles should see Quotations and Jobs. Ordinary retail should see stock and sales tools and be able to enable Quotations later. Keep linked customer and record workflows usable.
3. Initialize defaults only for spaces created in this operation. Reuse existing owner spaces without overwriting their toggles. Save workspace creation, memberships, defaults and completion atomically. Preserve protection against concurrent submission and retries after a lost response. Return or expose the Business workspace ID as the preferred destination with the contract agreed with Codex.
4. Keep feature toggles workspace-scoped and authorized. Preserve access needed to view, export or settle earlier records. Pricing, checkout, staff and notification changes belong to later assignments.

## 4. Verify and hand off

Use the current local Go and PostgreSQL tooling. Run focused auth and module tests plus `go build ./...` under `implementation/api`. Add regression coverage for the matrix, rejected scope or business-type mismatch, repeated creation, an existing owner's saved toggle, v1 resume, and a Business member attempting to access the owner's Personal workspace. Verify the module response for service, retail and general Business. Regenerate sqlc with the repository version if queries change.

Make one commit for the preference contract and one for provisioning and defaults, with their verification. Report base SHA, commit hashes, migrations, exact API examples, test output, and any mismatch the web agent needs to resolve.
