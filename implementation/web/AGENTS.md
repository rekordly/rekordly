<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Rekordly page design

Read [Rekordly frontend page standard](../../planning/frontend-page-standard.md) before creating, changing, or auditing signed-in pages. Use Products as the overview and list reference. Apply the checklist for the page type and record any justified exceptions. The page standard excludes forms and drawers.

## Rekordly form design

Read [Rekordly frontend form standard](../../planning/frontend-form-standard.md) before changing or auditing signed-in create and edit forms. Use the shared Products editor as the reference for the steps, preview, and footer.

## Rekordly UI consistency

Read [Rekordly UI consistency standard](../../planning/frontend-ui-consistency-standard.md) before changing any signed-in page, detail page, drawer, menu or card. It sets the header (Actions ▾ + one primary), row menus (icons, View first), detail pages (`DocumentShell`), the three drawer types, and the word limits. Run its checklist on every page you touch.

