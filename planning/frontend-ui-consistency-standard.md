# Rekordly UI consistency standard

One way to do each thing, on every screen. A user who learns one page should already know the next one. This builds on the [page standard](frontend-page-standard.md) (lists) and the [form standard](frontend-form-standard.md) (create/edit pages). Where they disagree, this file wins.

Every page must pass the checklist at the end before it ships.

## 1. Words

- **Fewer words.** A title says what the page is. Add a description only when the title alone could mislead. Never more than one short line.
- Field help goes in the **placeholder** ("e.g. Logo design"), not a description under the field. Use a field description only for a rule the user can't guess (e.g. "Only you see this").
- No paragraphs in drawers, cards or empty states. Empty states: a title plus one short next step.
- Sentence case. Buttons are verbs: "Record payment", "Add item", "Save".

## 2. Page header (all pages)

```
← Back link (detail pages only)
Title  [Status]                                [Actions ▾]  [Primary]
One short line (optional)
```

- Use `PageHeader` (lists) or `DocumentShell` (detail pages). Never hand-build a header.
- **At most two controls:** the `ActionsMenu` dropdown, then **one** primary `AppButton`. Use `HeaderActions` from `components/ui/actions-menu.tsx`.
- Edit, print, share, export, import, archive, void, duplicate and "New X from this" all go in **Actions**. Never a row of secondary buttons. Never the three-dot button in a header.
- Every Actions item has an icon (the type requires it). Destructive items are last and use `danger`.

## 3. List pages

Follow the page standard: `KpiRow` with four cards, then `DataView`.

- **Row menu (⋯):** `AppRowActions`, as the last column.
  - Every item has an icon.
  - When the row has a detail page, the **first item is "View <thing>"** with the `Eye` icon and `href` to the page.
  - Then actions in order of how often they're used; destructive actions last.
  - Labels: "View invoice", "Edit", "Record payment", "Void". Not "Open details", "Inspect", or "History & Portal Inbox".
- The record name in the first column links to its detail page as well.

## 4. Detail (ID) pages

Use `DocumentShell` from `components/features/finance/document-page.tsx`.

```
← Customers
Ada Stores  [Active]                           [Actions ▾]  [Record deposit]
0803 000 0000 · ada@example.com
[KPI] [KPI] [KPI] [KPI]
[ main content: tabs / list cards (8 cols) ] [ details, status, linked (4 cols) ]
```

- Back link, title, status pill, one subtitle line (key facts separated by " · ").
- Header: `HeaderActions` (or `DocumentActions`), with one primary button for the main next step (Record payment, Record deposit, Edit). Everything else in Actions.
- Four `KpiCard`s with the figures that matter for this record.
- Main column: `DocumentTabs` or list cards (`CardFrame` + `CardHeader` + `ListItemRow`/`ItemsTable`). Side column (`aside`): `DetailsPanel` with `SummaryRow`s, `StatusTimeline`, `LinkedDocuments`. Leave `aside` out when there's nothing to put there.
- Loading: `DocumentSkeleton`. Error: `DocumentError`.

## 5. Drawers

There are three, and only three:

| Need | Component | Shape |
| --- | --- | --- |
| Choose or add something from a list (customer, supplier, item, template, account, payee) | `PickerDrawer` (form-kit) | Search → "+ New X" row → list. "New X" (or choosing an item that needs details) swaps to a clean form **inside the same drawer**, with a back arrow in the title and the buttons at the bottom: `Back` (ghost, 1/3) + primary (2/3). |
| A short task on this page (record a deposit, mark paid, edit details) | `FormDrawer` | Fields only, footer Cancel + one primary on the right. No intro paragraph. |
| Look at or edit one thing beside the page (bill detail, price change) | `SideSheet` | Footer Cancel + one primary on the right. |

- **Items are always picked the same way.** Sales, invoices, quotations, purchases and expenses use `LineItemsField` (`components/pickers/line-items-field.tsx`). Quotations turn on sections and "Your cost" through props, not a separate editor.
- **Contacts are always picked with `ContactPicker`/`ContactField`.**
- **Payments are always entered with `PaymentFields`** (`components/ui/payment-fields.tsx`): status cards → account → amount paid now, with an optional payment date. Sales, purchases, expenses and bills all use it.
- No drawer inside a drawer. Switch the content and show the back arrow.
- No long descriptions in drawers. Inline forms say nothing above the fields; use placeholders.

## 6. Cards

- Stat figures: `KpiCard` in a `KpiRow` (four columns).
- Content blocks: `CardFrame` + `CardHeader` (icon, title, optional action at the right). Lists inside cards use `ListItemRow`.
- Don't hand-build `rounded-3xl border p-6` boxes.

## 7. Tables

`DataView` everywhere (table on desktop, `RecordCard`/custom card on phones). Same toolbar: search, `FilterDropdown`s, then view/page controls. Money columns right-aligned and `tabular`.

## Checklist (every page)

1. Header has at most Actions ▾ + one primary button. No hand-built header.
2. Every menu item (header or row) has an icon. Rows with a detail page start with "View …".
3. Detail pages use `DocumentShell` with four KPIs.
4. Drawers are one of the three above. Pickers use `PickerDrawer`; items use `LineItemsField`.
5. No description longer than one line; no field descriptions that a placeholder could carry.
6. Cards are `KpiCard` or `CardFrame`. Tables are `DataView`.
