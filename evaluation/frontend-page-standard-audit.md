# Rekordly page standard audit

Workflow pass across the signed-in route inventory. This pass covers workflow lists and record detail sections. Module overviews and forms were excluded, along with drawer and dialog contents. The local browser opened the sign-in screen, so dispositions describe source changes and signed-in browser verification is outstanding.

| Route | Disposition | Evidence or follow-up |
| --- | --- | --- |
| `/accounts` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [accounts-page](../implementation/web/src/components/features/finance/accounts-page.tsx) |
| `/assets/[id]` | Source inventory | Route classified. Rendered review remains open. [asset-detail-page](../implementation/web/src/components/features/assets/asset-detail-page.tsx) |
| `/assets/new` | Form | Separate form standard. [asset-form](../implementation/web/src/components/features/assets/asset-form.tsx) |
| `/assets` | Out of scope | Overview page. [assets-page](../implementation/web/src/components/features/assets/assets-page.tsx) |
| `/automation` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [automation-jobs-page](../implementation/web/src/components/features/automation/automation-jobs-page.tsx) |
| `/billing/checkout` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [page](../implementation/web/src/app/(protected)/billing/checkout/page.tsx) |
| `/billing/documents` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/billing/downgrade` | Specialized | Retained the plan-change workflow. Shared billing transaction, document, and entitlement lists received separate changes. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/billing` | Out of scope | Overview page. [billing-overview-page](../implementation/web/src/components/features/billing/billing-overview-page.tsx) |
| `/billing/transactions` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/bills/[id]` | Source inventory | Route classified. Rendered review remains open. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/bills/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/bills` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/budgets/[id]/edit` | Form | Separate form standard. [budget-plan-form](../implementation/web/src/components/features/budgets/budget-plan-form.tsx) |
| `/budgets/new` | Form | Separate form standard. [budget-plan-form](../implementation/web/src/components/features/budgets/budget-plan-form.tsx) |
| `/budgets` | Out of scope | Overview page. [budgets-page](../implementation/web/src/components/features/budgets/budgets-page.tsx) |
| `/capture/drafts/[draftId]` | Form | Separate form standard. [capture-workspace](../implementation/web/src/components/features/capture-workspace.tsx) |
| `/capture` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [ai-capture-workspace](../implementation/web/src/components/features/ai/ai-capture-workspace.tsx) |
| `/cards` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [card-gallery](../implementation/web/src/components/features/design/card-gallery.tsx) |
| `/customers/[id]` | Updated | Standardized selection in embedded record lists. [customer-detail-page](../implementation/web/src/components/features/customers/customer-detail-page.tsx) |
| `/customers/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/customers/new/page.tsx) |
| `/customers` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [contacts-page](../implementation/web/src/components/features/finance/contacts-page.tsx) |
| `/dashboard` | Out of scope | Overview page. [dashboard](../implementation/web/src/components/features/finance/dashboard.tsx) |
| `/documents` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [documents-sharing-workspace](../implementation/web/src/components/features/documents/documents-sharing-workspace.tsx) |
| `/expenses/[id]` | Source inventory | Route classified. Rendered review remains open. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/expenses/new` | Form | Separate form standard. [shared](../implementation/web/src/components/features/finance/shared.tsx) |
| `/expenses` | Out of scope | Overview page. [money-overview-page](../implementation/web/src/components/features/finance/money-overview-page.tsx) |
| `/forbidden` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [page](../implementation/web/src/app/(protected)/forbidden/page.tsx) |
| `/gigs` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [gigs-page](../implementation/web/src/components/features/people/gigs-page.tsx) |
| `/income/[id]` | Source inventory | Route classified. Rendered review remains open. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/income/new` | Form | Separate form standard. [money-capture-form](../implementation/web/src/components/features/money-capture-form.tsx) |
| `/income` | Out of scope | Overview page. [money-overview-page](../implementation/web/src/components/features/finance/money-overview-page.tsx) |
| `/inventory` | Out of scope | Overview page. [inventory-overview](../implementation/web/src/components/features/products/inventory-overview.tsx) |
| `/investments` | Updated | Added investment and institution search and removed unused selection. [investments-page](../implementation/web/src/components/features/personal/investments-page.tsx) |
| `/invoices/[id]/edit` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/invoices/[id]` | Updated | Searchable items and payments without bulk selection. The payments panel remains visible when empty. [record-detail-pages](../implementation/web/src/components/features/finance/record-detail-pages.tsx) |
| `/invoices/new` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/invoices` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [invoices-page](../implementation/web/src/components/features/finance/invoices-page.tsx) |
| `/jobs/[id]` | Updated | Searchable tables for deposits, invoices, and linked costs. Existing deposit and cost actions still open their original workflows. [job-detail-page](../implementation/web/src/components/features/jobs/job-detail-page.tsx) |
| `/jobs/new` | Form | Separate form standard. [job-new-page](../implementation/web/src/components/features/jobs/job-new-page.tsx) |
| `/jobs` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [jobs-list-page](../implementation/web/src/components/features/jobs/jobs-list-page.tsx) |
| `/ledger` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [ledger-workspace](../implementation/web/src/components/features/ledger/ledger-workspace.tsx) |
| `/loans/new` | Form | Separate form standard. [loans-page](../implementation/web/src/components/features/personal/loans-page.tsx) |
| `/loans` | Updated | Added counterparty and direction search and removed unused selection. [loans-page](../implementation/web/src/components/features/personal/loans-page.tsx) |
| `/notifications` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [notification-inbox](../implementation/web/src/components/features/notifications/notification-inbox.tsx) |
| `/owner-transfers` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [owner-transfers-page](../implementation/web/src/components/features/personal/owner-transfers-page.tsx) |
| `/payments` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [payments-page](../implementation/web/src/components/features/finance/payments-page.tsx) |
| `/people/contractors/new` | Form | Separate form standard. [contractors-page](../implementation/web/src/components/features/people/contractors-page.tsx) |
| `/people/contractors` | Redirect | Review the destination route. [contractors-page](../implementation/web/src/components/features/people/contractors-page.tsx) |
| `/people/payroll/[id]` | Source inventory | Route classified. Rendered review remains open. [pay-run-form-page](../implementation/web/src/components/features/people/pay-run-form-page.tsx) |
| `/people/payroll/new` | Form | Separate form standard. [pay-run-form-page](../implementation/web/src/components/features/people/pay-run-form-page.tsx) |
| `/people/payroll` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [payroll-list-page](../implementation/web/src/components/features/people/payroll-list-page.tsx) |
| `/people/staff/new` | Form | Separate form standard. [staff-page](../implementation/web/src/components/features/people/staff-page.tsx) |
| `/people/staff` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [staff-page](../implementation/web/src/components/features/people/staff-page.tsx) |
| `/periods` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [periods-reconciliation-page](../implementation/web/src/components/features/ledger/periods-reconciliation-page.tsx) |
| `/plans` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [plans-compare-page](../implementation/web/src/components/features/billing/plans-compare-page.tsx) |
| `/privacy` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/procurement/[id]` | Source inventory | Route classified. Rendered review remains open. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/procurement/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/procurement` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/products/[id]/edit` | Form | Separate form standard. [product-form-page](../implementation/web/src/components/features/products/product-form-page.tsx) |
| `/products/[id]` | Updated | Standardized selection in embedded record lists. [product-detail-page](../implementation/web/src/components/features/products/product-detail-page.tsx) |
| `/products/new` | Form | Separate form standard. [product-form-page](../implementation/web/src/components/features/products/product-form-page.tsx) |
| `/products` | Updated | Products remains the reference. Removed unused selection in its Collections tab only. [products-page](../implementation/web/src/components/features/products/products-page.tsx) |
| `/purchase-orders/[id]` | Source inventory | Route classified. Rendered review remains open. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-orders/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchase-orders` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-requests/[id]` | Source inventory | Route classified. Rendered review remains open. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchase-requests/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchase-requests` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchases/[id]` | Source inventory | Route classified. Rendered review remains open. [procurement-section-pages](../implementation/web/src/components/features/finance/procurement-section-pages.tsx) |
| `/purchases/new` | Form | Separate form standard. [procurement-flow-form](../implementation/web/src/components/features/finance/procurement-flow-form.tsx) |
| `/purchases` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [trade-page](../implementation/web/src/components/features/finance/trade-page.tsx) |
| `/quotes/[id]/edit` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/quotes/new` | Form | Separate form standard. [document-editor-page](../implementation/web/src/components/features/documents-editor/document-editor-page.tsx) |
| `/reports/accounting` | Out of scope | Overview page. [accounting-reports-page](../implementation/web/src/components/features/ledger/accounting-reports-page.tsx) |
| `/reports` | Out of scope | Overview page. [reports-router](../implementation/web/src/components/features/personal/reports-router.tsx) |
| `/reports/tax` | Out of scope | Overview page. [tax-page](../implementation/web/src/components/features/finance/tax-page.tsx) |
| `/review` | Updated | Added search and the standard source dropdown inside the existing review panel. Preserved the split-pane workflow. [review-inbox-workspace](../implementation/web/src/components/features/review-inbox-workspace.tsx) |
| `/salary/new` | Form | Separate form standard. [salary-page](../implementation/web/src/components/features/people/salary-page.tsx) |
| `/salary` | Redirect | Review the destination route. [salary-page](../implementation/web/src/components/features/people/salary-page.tsx) |
| `/sales/[id]` | Source inventory | Route classified. Rendered review remains open. [sale-detail-page](../implementation/web/src/components/features/finance/sale-detail-page.tsx) |
| `/sales/[id]/receipt` | Source inventory | Route classified. Rendered review remains open. [pos-receipt-page](../implementation/web/src/components/features/pos/pos-receipt-page.tsx) |
| `/sales/new` | Form | Separate form standard. [trade-form-page](../implementation/web/src/components/features/finance/trade-form-page.tsx) |
| `/sales` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [trade-page](../implementation/web/src/components/features/finance/trade-page.tsx) |
| `/sales/payments/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/sales/payments/new/page.tsx) |
| `/settings/entitlements` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [billing-records-page](../implementation/web/src/components/features/billing/billing-records-page.tsx) |
| `/settings` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/split-payments` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [split-payments-page](../implementation/web/src/components/features/finance/split-payments-page.tsx) |
| `/store/design` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/store/information` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [store-information-page](../implementation/web/src/components/features/store/store-information-page.tsx) |
| `/store/orders/[id]` | Source inventory | Route classified. Rendered review remains open. [storefront-order-page](../implementation/web/src/components/features/store/storefront-order-page.tsx) |
| `/store/orders` | Updated | Moved status into the table toolbar and added filter-specific empty copy. [storefront-orders-page](../implementation/web/src/components/features/store/storefront-orders-page.tsx) |
| `/store` | Out of scope | Overview page. [storefront-overview-page](../implementation/web/src/components/features/store/storefront-overview-page.tsx) |
| `/store/products` | Updated | Added name search and standard status and collection filters. Preserved bulk product actions. [storefront-products-page](../implementation/web/src/components/features/store/storefront-products-page.tsx) |
| `/store/settings` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-settings-page](../implementation/web/src/components/features/store/storefront-settings-page.tsx) |
| `/store/templates/customization/[id]` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/store/templates` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [storefront-design-page](../implementation/web/src/components/features/store/storefront-design-page.tsx) |
| `/subscriptions/[id]/edit` | Form | Separate form standard. [bill-form](../implementation/web/src/components/features/subscriptions/bill-form.tsx) |
| `/subscriptions/new` | Form | Separate form standard. [bill-form](../implementation/web/src/components/features/subscriptions/bill-form.tsx) |
| `/subscriptions` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [subscriptions-page](../implementation/web/src/components/features/subscriptions/subscriptions-page.tsx) |
| `/suppliers/[id]` | Source inventory | Route classified. Rendered review remains open. [shared](../implementation/web/src/components/features/finance/shared.tsx) |
| `/support` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [bp16-settings-panels](../implementation/web/src/components/features/bp16-settings-panels.tsx) |
| `/sync` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [offline-sync-workspace](../implementation/web/src/components/features/offline-sync-workspace.tsx) |
| `/tags` | Updated | Added tag-name search and removed unused selection. [tags-page](../implementation/web/src/components/features/personal/tags-page.tsx) |
| `/targets` | Updated | Removed unused selection and moved the load-error state into the searchable table panel. [targets-page](../implementation/web/src/components/features/budgets/targets-page.tsx) |
| `/transactions/import` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [csv-import-workspace](../implementation/web/src/components/features/imports/csv-import-workspace.tsx) |
| `/transactions/new/expense` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/expense/page.tsx) |
| `/transactions/new/income` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/income/page.tsx) |
| `/transactions/new` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/page.tsx) |
| `/transactions/new/transfer` | Redirect | Review the destination route. [page](../implementation/web/src/app/(protected)/transactions/new/transfer/page.tsx) |
| `/transactions` | Updated | Added a type dropdown to business Records and search to personal activity and draft lists. Removed unused selection. [activity-router](../implementation/web/src/components/features/personal/activity-router.tsx) |
| `/wallets` | Updated | Standardized applicable table selection, search, filters, or list states in this page component. [wallets-page](../implementation/web/src/components/features/finance/wallets-page.tsx) |
| `/pos` | Specialized | Review the relevant page shell in the browser. The Products overview layout does not determine this workflow. [pos-page](../implementation/web/src/components/features/pos/pos-page.tsx) |
