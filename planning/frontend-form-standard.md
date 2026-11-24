# Rekordly form standard

Use the [product editor](../implementation/web/src/components/features/products/product-form-page.tsx) as the reference for signed-in create and edit pages. It powers `/products/new` and `/products/[id]/edit`. Use the [page standard](frontend-page-standard.md) for lists and overviews.

## Layout and navigation

- Use `FormPage` from [the form kit](../implementation/web/src/components/ui/form-kit.tsx). At large widths, fields occupy eight grid columns and a sticky preview occupies four. On phones, the preview follows the current step. Keep the action footer at the bottom.
- Use two or three actual steps for record forms. Render the active step only. For itemized sales, purchases, expenses, invoices, and quotations, start with items and total, then ask for the contact and dates. Other records normally start with the record basics. Finish with payment, review, or terms as applicable. Use separate `FormSection` cards for distinct groups inside a step. Keep short, specialized single-action flows compact.
- If the form records a payment, put payment status, method, account, and amount paid in step three. Capture the full sale, purchase, or expense value before that step. A requested deposit on a quote is a term, not a collection.
- Use `StepNav`, `FormStepBack`, and `FormStepNext` or the equivalent `RecordFormFlow` controls. Validate before moving forward. Keep entered values when going back. Place draft, save, and send actions in the footer. Prevent duplicate submits.
- Use the same structure for create and edit. Preload the saved values, allow direct access to steps on edit, and reopen the earliest invalid step on save. Keep the existing API and permission rules for each record.

## Item entry

Sales is the reference for item entry on Sales and Invoices. Both use the Sales catalogue picker, item rows, and a single summary card. Place outlet selection in its own card. Quotations may group items by materials, workmanship, or other sections. When converting a quotation to an invoice, keep customer-funded classification for accounting and show a flat list to the customer.

## Preview and fields

- Preview the information that helps the user verify the record. Use `SummaryPanel` or a record-specific preview. Format monetary amounts with the document currency and exponent, including paid, due, and totals. Keep counts, quantities, and dates in their own formats.
- For choices that change how the form works, use the Product Type picker pattern from “What are you selling?” Use the visible choice cards with icons and short descriptions. Use the shared component when the choice needs that explanation. Keep ordinary selects, search pickers, and entity drawers where those patterns fit.
- Keep payment method before the account field. Cash uses its cash account automatically; other methods show the appropriate bank account choices.

## Verification

Open both create and edit when the module supports editing. Check forward validation, backward navigation, value retention, prefilled edit values, footer placement, currency display, and final submission. Check that payment controls only appear in step three. Use representative records and a narrow viewport when browser access is available.
