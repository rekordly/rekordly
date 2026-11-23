# Rekordly page standard audit

Source review of signed-in page entries. Browser checks with populated and empty data are outstanding. The route table identifies confirmed gaps and separates them from pages that still need a rendered review.

| Route | Disposition | Evidence or follow-up |
| --- | --- | --- |
| `/accounts` | Review pending | Review header actions, list controls and empty states in the rendered page. [accounts-page](../implementation/web/src/components/features/finance/accounts-page.tsx) |
| `/assets/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [asset-detail-page](../implementation/web/src/components/features/assets/asset-detail-page.tsx) |
| `/assets/new` | Form | Separate form standard. [asset-form](../implementation/web/src/components/features/assets/asset-form.tsx) |
| `/assets` | Redirect | Review the destination route. [assets-page](../implementation/web/src/components/features/assets/assets-page.tsx) |
| `/automation` | Review pending | Review header actions, list controls and empty states in the rendered page. [automation-jobs-page](../implementation/web/src/components/features/automation/automation-jobs-page.tsx) |
| `/billing/checkout` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [page](../implementation/web/src/app/(protected)/billing/checkout/page.tsx) |
| `/billing/documents` | Review pending | Review header actions, list controls and empty states in the rendered page. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/billing/downgrade` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/billing` | Review pending | Review header actions, list controls and empty states in the rendered page. [billing-overview-page](../implementation/web/src/components/features/billing/billing-overview-page.tsx) |
| `/billing/transactions` | Review pending | Review header actions, list controls and empty states in the rendered page. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/bills/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/bills/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/bills` | Review pending | Review header actions, list controls and empty states in the rendered page. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/budgets/[id]/edit` | Form | Separate form standard. [budget-plan-form](../implementation/web/src/components/features/budgets/budget-plan-form.tsx) |
| `/budgets/new` | Form | Separate form standard. [budget-plan-form](../implementation/web/src/components/features/budgets/budget-plan-form.tsx) |
| `/budgets` | Redirect | Review the destination route. [budgets-page](../implementation/web/src/components/features/budgets/budgets-page.tsx) |
| `/capture/drafts/[draftId]` | Form | Separate form standard. [capture-workspace](../implementation/web/src/components/features/capture-workspace.tsx) |
| `/capture` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [ai-capture-workspace](../implementation/web/src/components/features/ai/ai-capture-workspace.tsx) |
| `/cards` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [card-gallery](../implementation/web/src/components/features/design/card-gallery.tsx) |
| `/customers/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [customer-detail-page](../implementation/web/src/components/features/customers/customer-detail-page.tsx) |
| `/customers/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/customers/new/page.tsx) |
| `/customers` | Review pending | Review header actions, list controls and empty states in the rendered page. [contacts-page](../implementation/web/src/components/features/finance/contacts-page.tsx) |
| `/dashboard` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [dashboard](../implementation/web/src/components/features/finance/dashboard.tsx) |
| `/documents` | Review pending | Review header actions, list controls and empty states in the rendered page. [documents-sharing-workspace](../implementation/web/src/components/features/documents/documents-sharing-workspace.tsx) |
| `/expenses/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/expenses/new` | Form | Separate form standard. [shared](../implementation/web/src/components/features/finance/shared.tsx) |
| `/expenses` | Review pending | Review header actions, list controls and empty states in the rendered page. [money-overview-page](../implementation/web/src/components/features/finance/money-overview-page.tsx) |
| `/forbidden` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [page](../implementation/web/src/app/(protected)/forbidden/page.tsx) |
| `/gigs` | Review pending | Review header actions, list controls and empty states in the rendered page. [gigs-page](../implementation/web/src/components/features/people/gigs-page.tsx) |
| `/income/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/income/new` | Form | Separate form standard. [money-capture-form](../implementation/web/src/components/features/money-capture-form.tsx) |
| `/income` | Review pending | Review header actions, list controls and empty states in the rendered page. [money-overview-page](../implementation/web/src/components/features/finance/money-overview-page.tsx) |
| `/inventory` | Review pending | Review header actions, list controls and empty states in the rendered page. [inventory-overview](../implementation/web/src/components/features/products/inventory-overview.tsx) |
| `/investments` | Needs work | The list has neither local search text nor a server search handler. [investments-page](../implementation/web/src/components/features/personal/investments-page.tsx) |
| `/invoices/[id]/edit` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/invoices/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/invoices/new` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/invoices` | Review pending | Review header actions, list controls and empty states in the rendered page. [invoices-page](../implementation/web/src/components/features/finance/invoices-page.tsx) |
| `/jobs/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [job-detail-page](../implementation/web/src/components/features/jobs/job-detail-page.tsx) |
| `/jobs/new` | Form | Separate form standard. [job-new-page](../implementation/web/src/components/features/jobs/job-new-page.tsx) |
| `/jobs` | Needs work | The searchable list uses default selection without a bulk action. [jobs-list-page](../implementation/web/src/components/features/jobs/jobs-list-page.tsx) |
| `/ledger` | Review pending | Review header actions, list controls and empty states in the rendered page. [ledger-workspace](../implementation/web/src/components/features/ledger/ledger-workspace.tsx) |
| `/loans/new` | Form | Separate form standard. [loans-page](../implementation/web/src/components/features/personal/loans-page.tsx) |
| `/loans` | Needs work | The list has neither local search text nor a server search handler. [loans-page](../implementation/web/src/components/features/personal/loans-page.tsx) |
| `/notifications` | Review pending | Review header actions, list controls and empty states in the rendered page. [notification-inbox](../implementation/web/src/components/features/notifications/notification-inbox.tsx) |
| `/owner-transfers` | Review pending | Review header actions, list controls and empty states in the rendered page. [owner-transfers-page](../implementation/web/src/components/features/personal/owner-transfers-page.tsx) |
| `/payments` | Needs work | The list uses server search and a row menu. Default selection has no bulk action. [payments-page](../implementation/web/src/components/features/finance/payments-page.tsx) |
| `/people/contractors/new` | Form | Separate form standard. [contractors-page](../implementation/web/src/components/features/people/contractors-page.tsx) |
| `/people/contractors` | Redirect | Review the destination route. [contractors-page](../implementation/web/src/components/features/people/contractors-page.tsx) |
| `/people/payroll/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [pay-run-form-page](../implementation/web/src/components/features/people/pay-run-form-page.tsx) |
| `/people/payroll/new` | Form | Separate form standard. [pay-run-form-page](../implementation/web/src/components/features/people/pay-run-form-page.tsx) |
| `/people/payroll` | Needs work | The list has search. Default selection has no bulk action. [payroll-list-page](../implementation/web/src/components/features/people/payroll-list-page.tsx) |
| `/people/staff/new` | Form | Separate form standard. [staff-page](../implementation/web/src/components/features/people/staff-page.tsx) |
| `/people/staff` | Needs work | The list has a row menu for staff actions. Default selection has no bulk action. [staff-page](../implementation/web/src/components/features/people/staff-page.tsx) |
| `/periods` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [periods-reconciliation-page](../implementation/web/src/components/features/ledger/periods-reconciliation-page.tsx) |
| `/plans` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [plans-compare-page](../implementation/web/src/components/features/billing/plans-compare-page.tsx) |
| `/privacy` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/procurement/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/procurement/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/procurement` | Review pending | Review header actions, list controls and empty states in the rendered page. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/products/[id]/edit` | Form | Separate form standard. [product-form-page](../implementation/web/src/components/features/products/product-form-page.tsx) |
| `/products/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [product-detail-page](../implementation/web/src/components/features/products/product-detail-page.tsx) |
| `/products/new` | Form | Separate form standard. [product-form-page](../implementation/web/src/components/features/products/product-form-page.tsx) |
| `/products` | Reference | Products has export and price changes for selected rows. Collections uses a searchable table with row actions. Review whether Collections needs selection. [products-page](../implementation/web/src/components/features/products/products-page.tsx) |
| `/purchase-orders/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-orders/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchase-orders` | Review pending | Review header actions, list controls and empty states in the rendered page. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-requests/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-requests/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchase-requests` | Review pending | Review header actions, list controls and empty states in the rendered page. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchases/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchases/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchases` | Review pending | Review header actions, list controls and empty states in the rendered page. [trade-page](../implementation/web/src/components/features/finance/trade-page.tsx) |
| `/quotes/[id]/edit` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/quotes/new` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/reports/accounting` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [accounting-reports-page](../implementation/web/src/components/features/ledger/accounting-reports-page.tsx) |
| `/reports` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [reports-router](../implementation/web/src/components/features/personal/reports-router.tsx) |
| `/reports/tax` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [tax-page](../implementation/web/src/components/features/finance/tax-page.tsx) |
| `/review` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [review-inbox-workspace](../implementation/web/src/components/features/review-inbox-workspace.tsx) |
| `/salary/new` | Form | Separate form standard. [salary-page](../implementation/web/src/components/features/people/salary-page.tsx) |
| `/salary` | Redirect | Review the destination route. [salary-page](../implementation/web/src/components/features/people/salary-page.tsx) |
| `/sales/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [sale-detail-page](../implementation/web/src/components/features/finance/sale-detail-page.tsx) |
| `/sales/[id]/receipt` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [pos-receipt-page](../implementation/web/src/components/features/pos/pos-receipt-page.tsx) |
| `/sales/new` | Form | Separate form standard. [trade-form-page](../implementation/web/src/components/features/finance/trade-form-page.tsx) |
| `/sales` | Review pending | Review header actions, list controls and empty states in the rendered page. [trade-page](../implementation/web/src/components/features/finance/trade-page.tsx) |
| `/sales/payments/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/sales/payments/new/page.tsx) |
| `/settings/entitlements` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/settings` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/split-payments` | Review pending | Review header actions, list controls and empty states in the rendered page. [split-payments-page](../implementation/web/src/components/features/finance/split-payments-page.tsx) |
| `/store/design` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/store/information` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [store-information-page](../implementation/web/src/components/features/store/store-information-page.tsx) |
| `/store/orders/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [storefront-order-page](../implementation/web/src/components/features/store/storefront-order-page.tsx) |
| `/store/orders` | Review pending | Review header actions, list controls and empty states in the rendered page. [storefront-orders-page](../implementation/web/src/components/features/store/storefront-orders-page.tsx) |
| `/store` | Review pending | Review header actions, list controls and empty states in the rendered page. [storefront-overview-page](../implementation/web/src/components/features/store/storefront-overview-page.tsx) |
| `/store/products` | Review pending | Review header actions, list controls and empty states in the rendered page. [storefront-products-page](../implementation/web/src/components/features/store/storefront-products-page.tsx) |
| `/store/settings` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-settings-page](../implementation/web/src/components/features/store/storefront-settings-page.tsx) |
| `/store/templates/customization/[id]` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/store/templates` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/subscriptions/[id]/edit` | Form | Separate form standard. [bill-form](../implementation/web/src/components/features/subscriptions/bill-form.tsx) |
| `/subscriptions/new` | Form | Separate form standard. [bill-form](../implementation/web/src/components/features/subscriptions/bill-form.tsx) |
| `/subscriptions` | Needs work | Search and empty state share the list panel. Default selection has no bulk action. [subscriptions-page](../implementation/web/src/components/features/subscriptions/subscriptions-page.tsx) |
| `/suppliers/[id]` | Detail | Review the header and any embedded lists. Four overview cards are optional here. [shared](../implementation/web/src/components/features/finance/shared.tsx) |
| `/support` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/sync` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [offline-sync-workspace](../implementation/web/src/components/features/offline-sync-workspace.tsx) |
| `/tags` | Needs work | The list has neither local search text nor a server search handler. Archive is a direct row action. [tags-page](../implementation/web/src/components/features/personal/tags-page.tsx) |
| `/targets` | Needs work | Search and the in-panel empty state are already present. The table selects rows without a bulk action. [targets-page](../implementation/web/src/components/features/budgets/targets-page.tsx) |
| `/transactions/import` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [csv-import-workspace](../implementation/web/src/components/features/imports/csv-import-workspace.tsx) |
| `/transactions/new/expense` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/expense/page.tsx) |
| `/transactions/new/income` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/income/page.tsx) |
| `/transactions/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/page.tsx) |
| `/transactions/new/transfer` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/transfer/page.tsx) |
| `/transactions` | Review pending | Review header actions, list controls and empty states in the rendered page. [activity-router](../implementation/web/src/components/features/personal/activity-router.tsx) |
| `/wallets` | Needs work | The list uses server search. Default selection has no bulk action. [wallets-page](../implementation/web/src/components/features/finance/wallets-page.tsx) |
| `/pos` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [pos-page](../implementation/web/src/components/features/pos/pos-page.tsx) |
