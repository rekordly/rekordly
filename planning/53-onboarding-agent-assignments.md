# Codex and Antigravity assignments

Start with the workspace and module policy in [planning document 52](52-onboarding-workspaces-and-modules.md). Deliver onboarding before enabling paid checkout. Use separate branches from the same master commit.

## First joint deliverable

Agree on stable workspace and module identifiers, dependencies, the onboarding answer schema, recommendation response, save operation and workspace-specific capabilities response. Include selected, included, purchasable and permission-denied examples. Agree on how an existing record can be viewed or settled after its module is disabled. The server owns these decisions. The web app consumes them. Keep proposed prices and module classifications configurable until approved.

## Codex owns the web experience

- Trace the existing onboarding use-case and spaces routes, shared onboarding screen, workspace switcher and sidebar. Reuse the existing onboarding flow.
- Build the two choices in document 52 with conditional profiles, back navigation and immediate creation after submission. Make adding another workspace later use the same rules.
- Build Manage features, navigation filtering and unavailable-route handling using the server response. Show dependencies, existing work and paid terms before the relevant action.
- In the billing phase, connect usage and upgrade displays to the authoritative allowance. Start with AI drafts and show remaining credits, reset date and manual entry when the allowance is exhausted.

## Antigravity owns the API and persistence

- Inventory existing onboarding endpoints, workspace creation, memberships, entitlement resolution and existing feature switches. Implement the agreed contract and a single recommendation policy.
- Save workspace selections, module preferences and onboarding completion consistently on retries. Scope updates to the authorized workspace manager. Preserve existing owners, memberships and financial history.
- Enforce module availability, plan entitlements and role permissions across entry points. Test personal privacy, mixed workflows, linked dependencies, historical access, and migration of existing accounts.
- In the billing phase, make beta grants explicit, connect AI credit reservations to plan allowances, and verify paid activation, renewal and downgrade with Paystack test mode. Codex owns the corresponding user-facing states.

## Frontend standards for both agents

Both agents must review [UI consistency](frontend-ui-consistency-standard.md), [page standards](frontend-page-standard.md) and [form standards](frontend-form-standard.md). Codex applies them to implementation. Antigravity reviews the resulting flows and supplies the data and error states they need. Any frontend change by either agent follows the same standards.

Use the Products editor pattern for steps, grouped choices, preview and footer where applicable. Retain the onboarding shell before a workspace exists. Use the shared pickers, inputs and buttons. Use Products-style search, filters and empty states for list pages. Show KPI cards only when they communicate useful figures. Check keyboard navigation, light and dark themes, desktop and 375px layouts.

## Integration and sign-off

Antigravity supplies API examples and migration tests. Codex runs the corresponding UI journeys against the real local API. Each agent reviews the other's changes against document 52. Run API integration tests and web type-check, lint, tests and build on the combined changes. Demonstrate the welder, retailer, freelancer and limited-company owner journeys, retrying a save, switching workspaces, and enabling an included module later. Record any unverified journey before merge.
