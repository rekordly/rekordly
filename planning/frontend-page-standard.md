# Rekordly frontend page standard

The live [Products page implementation](../implementation/web/src/components/features/products/products-page.tsx) is the reference for signed-in overview and list pages. Use the shared components and theme tokens from those pages so spacing, controls and states stay consistent.

## Overview and list pages

| Area | Standard |
| --- | --- |
| Header | Use `Page` and `PageHeader` with the page title and a short description where it clarifies the page's purpose. |
| Header actions | Place the secondary **Actions** dropdown first and the primary **Add**, **New**, or **Record** button last. Match the Products pill-shaped dropdown and use `AppButton` for the primary action. Put page-wide tasks such as import, export, templates, and history in **Actions**. Show each control only when the user can use it and it has a real action. |
| Summary | Use `KpiRow` with four `KpiCard` components for module overviews. Put the primary metric first with the accent treatment and use the other three for distinct, useful metrics. Keep the existing responsive layout and loading states. Report a gap when four meaningful metrics are unavailable. |
| Table | Use `DataView`. Use selection only when a supported bulk workflow uses the selected rows. If present, put the checkboxes first. Make the record name or identifier easy to find. Use a trailing three-dot `AppRowActions` menu only when it holds useful row-specific actions. A direct row link or button is enough when it covers the available action. Tables can have neither, either, or both controls. Use table-only mode for Collections and other lists explicitly required to stay tables. Preserve supported sorting, pagination, selection and mobile behavior. |
| Search and filters | Keep search inside the same surface as the list. Use a placeholder that tells the user what they can search. Use the Products-style `FilterDropdown` for table dropdowns, including page size. The trigger shows the filter name and selected value together, such as **Status: All**. Use `AppSelect` for ordinary select fields outside table controls. Use segmented controls to switch between distinct sections such as Products and Collections. |
| List states | Keep the list panel and its search and filter toolbar visible while loading, on error, when there are zero records, and when search or filters match nothing. Render the state inside the panel. Use a relevant creation CTA for a genuinely empty list when permitted. Preserve the ability to clear filters and to page back from an empty result page. |

## Page scope

Use the full overview standard for signed-in module overviews. Apply the relevant header, list, and state rules to secondary lists and detail pages. Dashboards, settings, POS, and other specialized pages use their own layout where the task calls for it. Creation and edit forms, drawers, and dialogs have their own standards.

## Page audit checklist

1. Inventory the signed-in routes and classify each as an overview, list, detail, specialized page, redirect, or form. Inspect the route and the component it renders.
2. Compare applicable pages with Products. Check header actions, four meaningful KPI cards on module overviews, the table and search, filter style, and list states. Check the first and last columns only when selection or row actions serve an actual workflow.
3. Where browser access is available, check desktop and mobile layouts with populated and empty data. Check loading, error, and no-results states, and verify controls and access rules with suitable fixture data.
4. Report each route's disposition and supporting source. Mark source findings and browser verification separately. For an audit-only request, report gaps before changing pages.
