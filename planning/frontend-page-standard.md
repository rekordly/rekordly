# Rekordly frontend page standard

The live [Products page implementation](../implementation/web/src/components/features/products/products-page.tsx) is the reference for signed-in overview and list pages. [New Product](../implementation/web/src/components/features/products/product-form-page.tsx) is the reference for creation forms. Use the shared components and theme tokens from those pages so spacing, controls and states stay consistent.

## Overview and list pages

| Area | Standard |
| --- | --- |
| Header | Use `Page` and `PageHeader` with the page title and a short description where it clarifies the page's purpose. |
| Header actions | Place the secondary **Actions** dropdown first and the primary **Add**, **New**, or **Record** button last. Match the Products pill-shaped dropdown and use `AppButton` for the primary action. Put page-wide tasks such as import, export, templates, and history in **Actions**. Show each control only when the user can use it and it has a real action. |
| Summary | Use `KpiRow` with four `KpiCard` components for module overviews. Put the primary metric first with the accent treatment and use the other three for distinct, useful metrics. Keep the existing responsive layout and loading states. Report a gap when four meaningful metrics are unavailable. |
| Table | Use `DataView`. Put selection checkboxes in the first column on selectable lists. Follow with the main record name or identifier and keep row-specific actions at the end using `AppRowActions` where appropriate. Use table-only mode for Collections and other lists explicitly required to stay tables. Preserve supported sorting, pagination, selection and mobile behavior. |
| Search and filters | Keep search inside the same surface as the list. Use a placeholder that tells the user what they can search. Place `FilterDropdown` controls beside search for Status, Type, Collection, or other meaningful filters. Use segmented controls to switch between distinct sections such as Products and Collections. |
| List states | Keep the list panel and its search and filter toolbar visible while loading, on error, when there are zero records, and when search or filters match nothing. Render the state inside the panel. Use a relevant creation CTA for a genuinely empty list when permitted. Preserve the ability to clear filters and to page back from an empty result page. |

## Creation forms

Use a dedicated `/new` route for full creation workflows. Follow New Product with a shared `FormPage` or `RecordFormFlow`, an eight-column content area on large screens, a sticky summary on the right, and navigation and submit controls in the bottom footer. Group fields in `FormSection` and use steps for longer workflows. Use the existing searchable entity drawers for customers, suppliers, products, and jobs. Keep payment on the last step when the form collects payment and reuse the shared payment status control where the workflow supports outstanding balances.

Detail pages, dashboards, settings, POS, and embedded lists have different jobs. Apply the shared header, control and state patterns where they fit. The four-card overview pattern applies to module overviews.

## Page audit checklist

1. Inventory the signed-in routes. Mark each as an overview or list, creation form, detail, or another workflow before applying the checklist.
2. Compare each overview and list against Products. Check the header actions, KPI count and order, table, first-column selection, search, filter control, and list states.
3. Check populated, loading, empty, no-results and error states at desktop and mobile widths. Test the primary action, filtering and row navigation. Test restricted roles or disabled modules where they change available controls.
4. Check each `/new` route against New Product. Verify the back link, field grouping and step order, sticky summary, bottom footer, validation, and destination after saving.
5. Report one row per route with **Pass**, **Needs work**, or **Not applicable**, the specific gap, and the relevant source file. Explain any exception and distinguish source inspection from browser verification. When asked to audit, report findings before changing pages.
