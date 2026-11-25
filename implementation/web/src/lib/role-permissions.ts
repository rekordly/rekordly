// What a role can do, grouped the way an owner thinks about their business.
// Codes match the backend permission catalogue.

export interface PermissionOption {
  code: string;
  label: string;
}

export interface PermissionGroup {
  key: string;
  label: string;
  permissions: PermissionOption[];
}

export const PERMISSION_GROUPS: PermissionGroup[] = [
  {
    key: "money",
    label: "Money",
    permissions: [
      { code: "money.view", label: "See accounts and transactions" },
      { code: "money.create", label: "Record income and expenses" },
      { code: "money.void", label: "Void posted transactions" },
      { code: "reconcile.manage", label: "Reconcile bank and cash" },
    ],
  },
  {
    key: "sales",
    label: "Sales",
    permissions: [
      { code: "sales.view", label: "See sales and payments" },
      { code: "sales.create", label: "Record sales and payments" },
      { code: "invoices.view", label: "See invoices, estimates and proformas" },
      { code: "invoices.create", label: "Create invoices, estimates and debit notes" },
    ],
  },
  {
    key: "purchases",
    label: "Purchases",
    permissions: [
      { code: "purchases.view", label: "See purchases and bills" },
      { code: "purchases.create", label: "Create purchases and bills" },
    ],
  },
  {
    key: "contacts",
    label: "Customers, suppliers & stock",
    permissions: [
      { code: "contacts.view", label: "See customers and suppliers" },
      { code: "contacts.manage", label: "Edit and merge customers and suppliers" },
      { code: "inventory.view_quantity", label: "See stock quantities" },
    ],
  },
  {
    key: "reports",
    label: "Reports & tax",
    permissions: [
      { code: "reports.view_basic", label: "See reports and budgets" },
      { code: "reports.tax", label: "Manage tax and VAT settings" },
    ],
  },
  {
    key: "admin",
    label: "Admin",
    permissions: [{ code: "settings.manage", label: "Manage workspace settings and team" }],
  },
];

export const ALL_PERMISSION_CODES = PERMISSION_GROUPS.flatMap((group) => group.permissions.map((permission) => permission.code));

/** "Full access", "7 of 16", "No access". */
export function accessSummary(roleCode: string, permissions: string[]) {
  if (roleCode === "owner" || permissions.includes("*")) return "Full access";
  const count = permissions.filter((code) => ALL_PERMISSION_CODES.includes(code)).length;
  if (count === 0) return "No access";
  if (count === ALL_PERMISSION_CODES.length) return "Everything";
  return `${count} of ${ALL_PERMISSION_CODES.length}`;
}

/** The areas a role touches, e.g. "Money, Sales". */
export function accessAreas(permissions: string[]) {
  if (permissions.includes("*")) return "Everything";
  return PERMISSION_GROUPS.filter((group) => group.permissions.some((permission) => permissions.includes(permission.code)))
    .map((group) => group.label)
    .join(", ");
}
