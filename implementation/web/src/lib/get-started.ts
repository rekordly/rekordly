// "Get started": the first things to do in a new space, in the order that
// suits it. An online seller starts with their store, a shop with products and
// the till, a service business with quotes and invoices, and a personal space
// with accounts and everyday money. Each step opens its page and spotlights the
// button to press (see TourSpotlight).

import type { ModuleKey } from "@/lib/workspace-modules";

export type ChecklistFlags = Record<string, boolean | undefined>;

export interface GetStartedStep {
  key: string;
  title: string;
  /** One short line shown in the list and in the spotlight tip. */
  tip: string;
  href: string;
  /** Checklist flag that marks it done. */
  done: string;
  /** Only when this feature is on. */
  module?: ModuleKey;
}

const S = {
  accounts: { key: "accounts", title: "Add where you keep money", tip: "Add your bank, cash or POS accounts so balances add up.", href: "/accounts", done: "has_account" },
  store: { key: "store", title: "Create your online store", tip: "Pick a name and link for your store.", href: "/store", done: "has_store", module: "store" },
  storeBrand: { key: "store-brand", title: "Add your logo and colours", tip: "Make the store look like your brand.", href: "/store/settings", done: "store_branded", module: "store" },
  storeDelivery: { key: "store-delivery", title: "Set delivery areas", tip: "Tell shoppers where you deliver and what it costs.", href: "/store/settings", done: "store_delivery", module: "store" },
  storePublish: { key: "store-publish", title: "Publish your store", tip: "Go live so customers can order.", href: "/store", done: "store_published", module: "store" },
  products: { key: "products", title: "Add your products", tip: "Add what you sell with prices and stock.", href: "/products", done: "has_product", module: "stock" },
  pos: { key: "pos", title: "Make a sale at the till", tip: "Open the register and ring up your first sale.", href: "/pos", done: "has_pos_sale", module: "pos" },
  customer: { key: "customer", title: "Add a customer", tip: "Save the people you sell to.", href: "/customers", done: "has_customer" },
  quote: { key: "quote", title: "Send a quotation", tip: "Price a job before you start it.", href: "/quotes", done: "has_quotation", module: "quotations" },
  job: { key: "job", title: "Start a job", tip: "Track a job from deposit to profit.", href: "/jobs", done: "has_job", module: "jobs" },
  invoice: { key: "invoice", title: "Send an invoice", tip: "Bill a customer and get paid faster.", href: "/invoices", done: "has_invoice" },
  sale: { key: "sale", title: "Record a sale", tip: "Record money you made from a customer.", href: "/sales", done: "has_income" },
  supplier: { key: "supplier", title: "Add a supplier", tip: "Save who you buy from.", href: "/suppliers", done: "has_supplier", module: "purchases" },
  purchase: { key: "purchase", title: "Record a stock purchase", tip: "Record stock you bought to sell.", href: "/purchases", done: "has_purchase", module: "purchases" },
  expense: { key: "expense", title: "Record an expense", tip: "Fuel, rent, data: anything you paid for.", href: "/expenses", done: "has_expense" },
  staff: { key: "staff", title: "Add your staff", tip: "Add the people you pay. Payroll staff are free.", href: "/people/staff", done: "has_staff", module: "payroll" },
  // Personal
  income: { key: "income", title: "Record money you received", tip: "Salary, gifts, sales: any money in.", href: "/income", done: "has_income" },
  spend: { key: "spend", title: "Record something you spent", tip: "Food, transport, data: any money out.", href: "/expenses", done: "has_expense" },
  salary: { key: "salary", title: "Add your salary", tip: "Record your payslip to see tax and deductions.", href: "/salary", done: "has_salary", module: "salary" },
  gig: { key: "gig", title: "Track a gig", tip: "Follow a side job from promised to paid.", href: "/gigs", done: "has_gig", module: "gigs" },
  budget: { key: "budget", title: "Set a budget", tip: "Plan your spending and see what's left.", href: "/budgets", done: "has_budget", module: "budgets" },
  bill: { key: "bill", title: "Add a bill that repeats", tip: "Rent, internet, power: get reminded before it's due.", href: "/subscriptions", done: "has_recurring_bill", module: "subscriptions" },
  loan: { key: "loan", title: "Record a loan", tip: "Money you borrowed or lent, with repayments.", href: "/loans", done: "has_loan", module: "loans" },
} satisfies Record<string, GetStartedStep>;

const BUSINESS_FLOWS: Record<string, GetStartedStep[]> = {
  online_seller: [S.store, S.products, S.storeBrand, S.storeDelivery, S.storePublish, S.accounts, S.customer, S.expense],
  retail: [S.products, S.accounts, S.pos, S.supplier, S.purchase, S.customer, S.expense, S.staff],
  wholesale: [S.products, S.supplier, S.purchase, S.accounts, S.customer, S.invoice, S.expense, S.staff],
  maker: [S.products, S.accounts, S.supplier, S.purchase, S.customer, S.quote, S.invoice, S.expense],
  service: [S.accounts, S.customer, S.quote, S.job, S.invoice, S.expense],
  rental: [S.accounts, S.customer, S.quote, S.job, S.invoice, S.expense],
  general_business: [S.accounts, S.customer, S.sale, S.invoice, S.expense, S.supplier],
};

const PERSONAL_FLOW: GetStartedStep[] = [S.accounts, S.income, S.spend, S.salary, S.gig, S.budget, S.bill, S.loan];

/** The steps for a space, filtered to the features it has on. */
export function getStartedSteps(kind: "personal" | "business", businessType: string | undefined, isOn: (key: ModuleKey) => boolean): GetStartedStep[] {
  const flow = kind === "personal" ? PERSONAL_FLOW : BUSINESS_FLOWS[businessType ?? ""] ?? BUSINESS_FLOWS.general_business;
  const steps = flow.filter((step) => !step.module || isOn(step.module));
  // A store needs products too, even for types that don't list them first.
  if (kind === "business" && isOn("store") && !steps.some((step) => step.key === "store")) {
    steps.unshift(S.store, S.storePublish);
  }
  return steps;
}

export function findStep(key: string | null): GetStartedStep | undefined {
  if (!key) return undefined;
  return Object.values(S).find((step) => step.key === key);
}
