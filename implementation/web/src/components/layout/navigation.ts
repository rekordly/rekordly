// The single source for navigation and "add" actions, shared by the sidebar,
// the add menu and the command menu.

import {
  Armchair,
  ArrowDownLeft,
  ArrowsLeftRight,
  ArrowUpRight,
  Bell,
  Buildings,
  CashRegister,
  ChartLineUp,
  CreditCard,
  FileText,
  FolderSimple,
  GearSix,
  UserCircle,
  HandCoins,
  House,
  IdentificationBadge,
  Lifebuoy,
  LockKey,
  Package,
  Receipt,
  ShieldCheck,
  ShoppingCart,
  Sparkle,
  UsersFour,
  UsersThree,
  SquaresFour,
  Storefront as StorefrontIcon,
  Wallet,
  type Icon as PhosphorIcon,
} from "@phosphor-icons/react";

import { PERMISSIONS } from "@/lib/permissions-catalog";
import type { ModuleKey } from "@/lib/workspace-modules";
import type { ShellMode } from "@/stores/workspace-store";
import type { Permission } from "@/types/auth";

export interface NavLink {
  label: string;
  href: string;
  permission?: Permission;
  /** Shown only when this feature is on for the workspace. */
  module?: ModuleKey;
}

export interface NavItem {
  label: string;
  icon: PhosphorIcon;
  /** Leaf items link here. Parents use their first visible child. */
  href: string;
  permission?: Permission;
  /** Shown only when this feature is on for the workspace. */
  module?: ModuleKey;
  /** Pages grouped under this item; the sidebar shows them when it is expanded. */
  children?: NavLink[];
}

export interface NavGroup {
  title: string;
  items: NavItem[];
}

/** A tile in "What happened?": opens the money form in a direction, or the page for that kind of record. */
export interface AddAction {
  key: string;
  label: string;
  description: string;
  icon: PhosphorIcon;
  href?: string;
  permission?: Permission;
  module?: ModuleKey;
}

const NAVIGATION: Readonly<Record<ShellMode, NavGroup[]>> = {
  personal: [
    {
      title: "Main",
      items: [
        { label: "Home", href: "/dashboard", icon: House },
        { label: "Rekordly AI", href: "/capture", icon: Sparkle, permission: PERMISSIONS.AI_USE, module: "ai_capture" },
        { label: "Activity", href: "/transactions", icon: Receipt },
        {
          label: "Expenses",
          href: "/expenses",
          icon: ArrowUpRight,
          children: [
            { label: "Overview", href: "/expenses", permission: PERMISSIONS.MONEY_VIEW },
            { label: "Bills & subscriptions", href: "/subscriptions", permission: PERMISSIONS.MONEY_VIEW, module: "subscriptions" },
          ],
        },
        {
          label: "Income",
          href: "/income",
          icon: ArrowDownLeft,
          children: [
            { label: "Overview", href: "/income", permission: PERMISSIONS.MONEY_VIEW },
            { label: "Salary", href: "/salary", module: "salary" },
            { label: "Gigs", href: "/gigs", module: "gigs" },
          ],
        },
        {
          label: "Plan & track",
          href: "/budgets",
          icon: SquaresFour,
          children: [
            { label: "Budgets", href: "/budgets", module: "budgets" },
            { label: "Accounts", href: "/accounts" },
            { label: "Tags", href: "/tags" },
          ],
        },
        { label: "Reports", href: "/reports", icon: ChartLineUp },
        {
          label: "Wealth",
          href: "/loans",
          icon: HandCoins,
          children: [
            { label: "Loans", href: "/loans", module: "loans" },
            { label: "Investments", href: "/investments", module: "investments" },
            { label: "Assets", href: "/assets", module: "assets" },
            { label: "Owner transfer", href: "/owner-transfers" },
          ],
        },
      ],
    },
  ],
  business: [
    {
      title: "Main",
      items: [
        { label: "Dashboard", href: "/dashboard", icon: House },
        {
          label: "Sales",
          href: "/sales",
          icon: Receipt,
          children: [
            { label: "Sales", href: "/sales", permission: PERMISSIONS.SALES_VIEW },
            { label: "Returns & refunds", href: "/sales/returns", permission: PERMISSIONS.SALES_VIEW },
            { label: "Invoices", href: "/invoices" },
            { label: "Quotations", href: "/quotes", module: "quotations" },
            { label: "Jobs", href: "/jobs", module: "jobs" },
            { label: "Payments", href: "/payments" },
          ],
        },
        { label: "Point of sale", href: "/pos", icon: CashRegister, permission: PERMISSIONS.SALES_CREATE, module: "pos" },
        { label: "Customers", href: "/customers", icon: UsersThree },
        {
          label: "Purchasing",
          href: "/bills",
          icon: ShoppingCart,
          children: [
            { label: "Stock purchases", href: "/purchases", permission: PERMISSIONS.PURCHASES_VIEW, module: "purchases" },
            { label: "Supplier bills", href: "/bills", permission: PERMISSIONS.PURCHASES_VIEW, module: "purchases" },
            { label: "Purchase requests", href: "/purchase-requests", permission: PERMISSIONS.PURCHASES_VIEW, module: "procurement" },
            { label: "Purchase orders", href: "/purchase-orders", permission: PERMISSIONS.PURCHASES_VIEW, module: "procurement" },
            { label: "Stock receipts", href: "/procurement", permission: PERMISSIONS.PURCHASES_VIEW, module: "procurement" },
          ],
        },
        {
          label: "Expenses",
          href: "/expenses",
          icon: ArrowUpRight,
          children: [
            { label: "Overview", href: "/expenses", permission: PERMISSIONS.MONEY_VIEW },
            { label: "Bills & subscriptions", href: "/subscriptions", permission: PERMISSIONS.MONEY_VIEW, module: "subscriptions" },
          ],
        },
        { label: "Income", href: "/income", icon: ArrowDownLeft, permission: PERMISSIONS.MONEY_VIEW },
        { label: "Assets", href: "/assets", icon: Armchair, permission: PERMISSIONS.MONEY_VIEW, module: "assets" },
        {
          label: "Money",
          href: "/transactions",
          icon: Wallet,
          children: [
            { label: "Records", href: "/transactions", permission: PERMISSIONS.MONEY_VIEW },
            { label: "Accounts", href: "/accounts" },
            { label: "Wallets", href: "/wallets", module: "wallets" },
            { label: "Budgets", href: "/budgets", module: "budgets" },
            { label: "Targets", href: "/targets", module: "budgets" },
            { label: "CSV imports", href: "/transactions/import", permission: PERMISSIONS.IMPORTS_CREATE },
          ],
        },
        {
          label: "Operations",
          href: "/products",
          icon: Package,
          children: [
            { label: "Products", href: "/products" },
            { label: "Inventory", href: "/inventory", permission: PERMISSIONS.INVENTORY_VIEW_QUANTITY, module: "stock" },
          ],
        },
        {
          label: "Store",
          href: "/store",
          icon: StorefrontIcon,
          permission: PERMISSIONS.STOREFRONT_VIEW,
          module: "store",
          children: [
            { label: "Overview", href: "/store" },
            { label: "Orders", href: "/store/orders" },
            { label: "Products", href: "/store/products" },
            { label: "Templates", href: "/store/templates" },
            { label: "Settings", href: "/store/settings" },
          ],
        },
        {
          label: "Reports",
          href: "/reports",
          icon: ChartLineUp,
          children: [
            { label: "Overview", href: "/reports", permission: PERMISSIONS.REPORTS_VIEW_BASIC },
            { label: "Accounting reports", href: "/reports/accounting", permission: PERMISSIONS.REPORTS_VIEW_ACCOUNTING, module: "accounting" },
            { label: "Tax readiness", href: "/reports/tax", permission: PERMISSIONS.REPORTS_VIEW_BASIC },
            { label: "Ledger & chart", href: "/ledger", permission: PERMISSIONS.LEDGER_VIEW, module: "accounting" },
            { label: "Periods & close", href: "/periods", permission: PERMISSIONS.RECONCILIATION_VIEW, module: "accounting" },
          ],
        },
        { label: "Rekordly AI", href: "/capture", icon: Sparkle, permission: PERMISSIONS.AI_USE, module: "ai_capture" },
        {
          label: "Files & automation",
          href: "/documents",
          icon: FolderSimple,
          children: [
            { label: "Documents & files", href: "/documents", permission: PERMISSIONS.DOCUMENTS_VIEW_ARTIFACTS },
            { label: "Automation & jobs", href: "/automation", permission: PERMISSIONS.AUTOMATION_MANAGE, module: "automation" },
          ],
        },
        {
          label: "People",
          href: "/people/payroll",
          icon: UsersFour,
          children: [
            { label: "Payroll", href: "/people/payroll", module: "payroll" },
            { label: "Staff", href: "/people/staff", module: "payroll" },
            { label: "Contractors", href: "/people/contractors", module: "contractors" },
          ],
        },
      ],
    },
  ],
  all: [
    {
      title: "All spaces",
      items: [
        { label: "Overview", href: "/dashboard", icon: House },
        { label: "Rekordly AI", href: "/capture", icon: Sparkle },
        { label: "Records", href: "/transactions", icon: Receipt },
        { label: "Owner transfers", href: "/owner-transfers", icon: ArrowsLeftRight },
      ],
    },
  ],
};

function workspaceSettingsGroup(): NavGroup {
  // One sidebar entry; the pages are grouped inside Settings (see SETTINGS_NAV).
  return { title: "Manage", items: [{ label: "Settings", href: "/settings", icon: GearSix }] };
}

export interface SettingsNavItem extends NavLink {
  icon: PhosphorIcon;
  /** Only in business workspaces. */
  businessOnly?: boolean;
}

/** The menu inside Settings: account first, then the workspace, the team and billing. */
const SETTINGS_NAV: { title: string; items: SettingsNavItem[] }[] = [
  {
    title: "Account",
    items: [
      { label: "Profile", href: "/settings/account", icon: UserCircle },
      { label: "Security", href: "/settings/security", icon: ShieldCheck },
      { label: "Notifications", href: "/settings/notifications", icon: Bell },
      { label: "Privacy & data", href: "/settings/privacy", icon: LockKey },
    ],
  },
  {
    title: "Workspace",
    items: [
      { label: "General", href: "/settings", icon: Buildings },
      { label: "Features", href: "/settings/features", icon: SquaresFour },
      { label: "Charges", href: "/settings/charges", icon: Receipt },
    ],
  },
  {
    title: "Team",
    items: [
      { label: "Members", href: "/settings/team", icon: UsersThree, permission: PERMISSIONS.SETTINGS_MANAGE, businessOnly: true },
      { label: "Roles & access", href: "/settings/roles", icon: IdentificationBadge, permission: PERMISSIONS.SETTINGS_MANAGE, businessOnly: true },
    ],
  },
  {
    title: "Billing",
    items: [
      { label: "Plan & billing", href: "/billing", icon: CreditCard, permission: PERMISSIONS.BILLING_VIEW },
      { label: "Payments", href: "/billing/transactions", icon: Wallet, permission: PERMISSIONS.BILLING_VIEW_DOCUMENTS },
      { label: "Receipts", href: "/billing/documents", icon: FileText, permission: PERMISSIONS.BILLING_VIEW_DOCUMENTS },
    ],
  },
];

export function settingsNavigationFor(mode: ShellMode, can: (permission: Permission) => boolean) {
  return SETTINGS_NAV
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => (!item.permission || can(item.permission)) && (!item.businessOnly || mode === "business")),
    }))
    .filter((group) => group.items.length > 0);
}

/** The profile menu: kept short. Everything else lives in Settings. */
const ACCOUNT_LINKS: (NavLink & { icon: PhosphorIcon })[] = [
  { label: "Settings", href: "/settings/account", icon: GearSix },
  { label: "Notifications", href: "/notifications", icon: Bell },
  { label: "Help & support", href: "/support", icon: Lifebuoy },
];

/** Pricing stays reachable from Plan & billing and the command menu. */
export const PRICING_HREF = "/plans";

export function accountLinksFor(can: (permission: Permission) => boolean) {
  return ACCOUNT_LINKS.filter((link) => !link.permission || can(link.permission));
}

const PERSONAL_ADD_ACTIONS: AddAction[] = [
  { key: "capture", href: "/capture", label: "Describe it to AI", description: "Say what happened; you confirm before it's saved", icon: Sparkle, permission: PERMISSIONS.AI_USE, module: "ai_capture" },
  { key: "money_in", href: "/income/new", label: "Money in", description: "Salary, gig pay, gifts or any income", icon: ArrowDownLeft },
  { key: "money_out", href: "/expenses/new", label: "Money out", description: "Spending, bills and support", icon: ArrowUpRight },
  { key: "transfer", href: "/transfers/new", label: "Moved money", description: "Between your own accounts", icon: ArrowsLeftRight },
  { key: "salary", href: "/salary/new", label: "Salary received", description: "Confirm your take-home pay", icon: HandCoins, module: "salary" },
  { key: "gig", href: "/gigs?new=1", label: "Got paid for a gig", description: "Log freelance work and platform fees", icon: Receipt, module: "gigs" },
  { key: "pay_bill", href: "/subscriptions?pay=1", label: "Paid a bill", description: "Record a recurring payment", icon: Receipt, permission: "money.create", module: "subscriptions" },
];

const BUSINESS_ADD_ACTIONS: AddAction[] = [
  { key: "capture", href: "/capture", label: "Describe it to AI", description: "Say what happened; you confirm before it's saved", icon: Sparkle, permission: PERMISSIONS.AI_USE, module: "ai_capture" },
  { key: "pos", href: "/pos", label: "Sold at the counter", description: "Open the till and ring up a sale", icon: CashRegister, permission: PERMISSIONS.SALES_CREATE, module: "pos" },
  { key: "sale", href: "/sales/new", label: "Sold something", description: "A sale paid now or later", icon: Receipt, permission: PERMISSIONS.SALES_VIEW },
  { key: "invoice", href: "/invoices/new", label: "Sent an invoice", description: "Bill a customer to pay later", icon: FileText },
  { key: "purchase", href: "/purchases/new", label: "Quick stock purchase", description: "Record stock bought directly from a supplier", icon: ShoppingCart, permission: PERMISSIONS.PURCHASES_VIEW, module: "purchases" },
  { key: "asset", href: "/assets/new", label: "Bought equipment", description: "Record something your business will keep using", icon: Armchair, permission: "money.create", module: "assets" },
  { key: "money_out", href: "/expenses/new", label: "Paid an expense", description: "Fuel, rent, data, repairs and more", icon: ArrowUpRight },
  { key: "money_in", href: "/income/new", label: "Other money in", description: "Money that is not from a sale", icon: ArrowDownLeft },
  { key: "transfer", href: "/transfers/new", label: "Moved money", description: "Between your accounts", icon: ArrowsLeftRight },
  { key: "payroll", href: "/people/payroll/new", label: "Paid staff", description: "Run payroll with bonuses and deductions", icon: UsersFour, module: "payroll" },
  { key: "contractor", href: "/people/contractors/new", label: "Paid a helper", description: "Pay a contractor or casual helper", icon: HandCoins, module: "contractors" },
  { key: "pay_bill", href: "/subscriptions?pay=1", label: "Paid a bill", description: "Record a recurring payment", icon: Receipt, permission: "money.create", module: "subscriptions" },
];

/**
 * Drops what the member cannot open and features the workspace has switched off;
 * a parent left with no children disappears, and links to its first child.
 */
export function navigationFor(
  mode: ShellMode,
  can: (permission: Permission) => boolean,
  isOn: (module: ModuleKey) => boolean = () => true,
): NavGroup[] {
  const allowed = (link: { permission?: Permission; module?: ModuleKey }) =>
    (!link.permission || can(link.permission)) && (!link.module || isOn(link.module));
  const groups = mode === "all" ? NAVIGATION[mode] : [...NAVIGATION[mode], workspaceSettingsGroup()];
  return groups
    .map((group) => ({
      ...group,
      items: group.items.flatMap<NavItem>((item) => {
        if (!allowed(item)) return [];
        if (!item.children) return [item];
        const children = item.children.filter((child) => allowed(child));
        if (children.length === 0) return [];
        return [{ ...item, href: children[0].href, children }];
      }),
    }))
    .filter((group) => group.items.length > 0);
}

/** The "What happened?" tiles the member can use, for the features that are on. */
export function addActionsFor(
  mode: ShellMode,
  can: (permission: Permission) => boolean = () => true,
  isOn: (module: ModuleKey) => boolean = () => true,
): AddAction[] {
  const actions = mode === "business" ? BUSINESS_ADD_ACTIONS : PERSONAL_ADD_ACTIONS;
  return actions.filter((action) => (!action.permission || can(action.permission)) && (!action.module || isOn(action.module)));
}

export function modeLabel(mode: ShellMode): string {
  return mode === "all" ? "All spaces" : mode === "personal" ? "Personal" : "Business";
}

function matches(pathname: string, href: string) {
  // Settings lights up for every settings and billing page.
  if (href === "/settings") return pathname === "/settings" || pathname.startsWith("/settings/") || pathname.startsWith("/billing") || pathname === "/plans";
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The single most specific href in the menu that contains the path, so only one row lights up. */
export function activeHrefFor(groups: NavGroup[], pathname: string): string | undefined {
  let best: string | undefined;
  for (const group of groups) {
    for (const item of group.items) {
      for (const href of item.children ? item.children.map((child) => child.href) : [item.href]) {
        if (matches(pathname, href) && (!best || href.length > best.length)) best = href;
      }
    }
  }
  return best;
}
