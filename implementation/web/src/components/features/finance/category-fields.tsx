"use client";

// Category + sub-category for income and expenses.
// Pick a main category (searchable), then type or pick what's under it. Typing a
// new name and pressing Enter saves it under that category for next time.
// Categories whose dedicated workflow module is active (Payroll, Salary, Gigs,
// Subscriptions, Stock purchases) are kept in their dedicated pages instead of
// duplicated in the general money form.

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import Link from "next/link";

import { AppAutocomplete } from "@/components/ui/app-autocomplete";
import { AppComboBox } from "@/components/ui/app-combo-box";
import { financeApi, moneyApi, moneyKeys } from "@/lib/money";
import { useWorkspaceModules } from "@/lib/workspace-modules";
import type { MoneyCategory } from "@/types/finance";

const alwaysExcludedExpenseMains = new Set([
  "bad debts",
  "bad debt",
  "depreciation",
  "cost of goods sold",
]);

const byOrder = (a: MoneyCategory, b: MoneyCategory) =>
  (a.display_order ?? 0) - (b.display_order ?? 0) || a.name.localeCompare(b.name);

export async function resolveCategoryEntry(
  client: QueryClient,
  workspaceId: number,
  direction: "money_in" | "money_out" | "transfer",
  categoryId: string,
  text: string | null,
): Promise<string> {
  const name = text?.trim();
  if (!name || !categoryId || direction === "transfer") return categoryId;
  const queryKey = moneyKeys.categories(workspaceId, direction);
  const categories = await client.ensureQueryData({
    queryKey,
    queryFn: () => moneyApi.listCategories({ workspaceId, direction }),
  });
  const selected = categories.find((category) => String(category.id) === categoryId);
  if (!selected) throw new Error("Choose a category for this entry.");
  const parentId = selected.parent_id ?? selected.id;
  const match = categories.find((category) =>
    category.parent_id === parentId && category.name.trim().toLowerCase() === name.toLowerCase(),
  );
  if (match) return String(match.id);

  const created = await financeApi.createCategory(workspaceId, { name, direction, parent_id: parentId }) as MoneyCategory;
  client.setQueryData<MoneyCategory[]>(queryKey, (previous) =>
    previous?.some((category) => category.id === created.id) ? previous : [...(previous ?? categories), created],
  );
  void client.invalidateQueries({ queryKey });
  return String(created.id);
}

export function CategoryFields({
  workspaceId,
  direction,
  isBusiness = false,
  value,
  onChange,
  onCategoryChange,
  isRequired,
  error,
  entryText,
  onEntryTextChange,
}: {
  workspaceId: number;
  direction: "money_in" | "money_out";
  isBusiness?: boolean;
  value: string;
  onChange: (categoryId: string) => void;
  onCategoryChange?: (category: MoneyCategory | undefined) => void;
  isRequired?: boolean;
  error?: string;
  entryText: string | null;
  onEntryTextChange: (text: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const { isOn } = useWorkspaceModules(workspaceId);
  const categories = useQuery({
    queryKey: moneyKeys.categories(workspaceId, direction),
    queryFn: () => moneyApi.listCategories({ workspaceId, direction }),
  });
  const all = categories.data ?? [];
  const selected = all.find((category) => String(category.id) === value);
  const mainId = selected ? String(selected.parent_id ?? selected.id) : "";
  const subId = selected?.parent_id ? String(selected.id) : null;

  // Exclude categories handled by dedicated workflow modules so each workflow keeps its custom structure.
  const excludedMains = new Set<string>();
  const dedicatedLinks: Array<{ label: string; href: string }> = [];

  if (direction === "money_out") {
    for (const k of alwaysExcludedExpenseMains) excludedMains.add(k);
    if (isBusiness && isOn("payroll")) {
      excludedMains.add("staff & payroll");
      excludedMains.add("salaries & wages");
      dedicatedLinks.push({ label: "Payroll", href: "/people/payroll" });
    }
    if (isBusiness && (isOn("purchases") || isOn("stock"))) {
      dedicatedLinks.push({ label: "Stock & supplier bills", href: "/purchases/new" });
    }
    if (isOn("subscriptions")) {
      excludedMains.add("software & subscriptions");
      excludedMains.add("bills & subscriptions");
      dedicatedLinks.push({ label: "Subscriptions", href: "/subscriptions/new" });
    }
  } else {
    if (!isBusiness && isOn("salary")) {
      excludedMains.add("employment");
      excludedMains.add("employment income");
      dedicatedLinks.push({ label: "Salary", href: "/salary" });
    }
    if (!isBusiness && isOn("gigs")) {
      excludedMains.add("freelance & side gigs");
      dedicatedLinks.push({ label: "Gigs", href: "/gigs" });
    }
    if (isBusiness) {
      excludedMains.add("sales & product revenue");
      dedicatedLinks.push({ label: "Sales", href: "/sales/new" });
    }
  }

  const mains = all
    .filter((category) => !category.parent_id && !excludedMains.has(category.name.trim().toLowerCase()))
    .sort(byOrder);
  const subs = mainId ? all.filter((category) => String(category.parent_id) === mainId).sort(byOrder) : [];
  const subText = entryText ?? (subId ? selected?.name ?? "" : "");

  const emitChange = (nextId: string) => {
    onChange(nextId);
    onCategoryChange?.(all.find((category) => String(category.id) === nextId));
  };

  const addSub = useMutation({
    mutationFn: (name: string) => resolveCategoryEntry(queryClient, workspaceId, direction, mainId, name),
    onSuccess: (id) => {
      onEntryTextChange(null);
      emitChange(id);
    },
    onError: (mutationError: Error) => toast.danger(mutationError.message),
  });

  const loadingText = categories.isPending ? "Loading categories…" : categories.isError ? "Categories could not load" : "Choose category";

  return (
    <>
      <AppAutocomplete
        label="Category"
        isRequired={isRequired}
        placeholder={loadingText}
        searchPlaceholder="Search categories"
        options={mains.map((category) => ({ key: String(category.id), label: category.name }))}
        selectedKey={mainId || null}
        onSelectionChange={(key) => {
          onEntryTextChange(null);
          emitChange(key ?? "");
        }}
        error={error}
      />
      <AppComboBox
        label={direction === "money_out" ? "What did you buy?" : "What was the income for?"}
        placeholder={mainId ? "Type or choose a suggestion" : "Choose a category first"}
        isDisabled={!mainId || addSub.isPending}
        options={subs.map((category) => ({ key: String(category.id), label: category.name }))}
        selectedKey={subId}
        inputValue={subText}
        onInputChange={onEntryTextChange}
        onSelectionChange={(key) => {
          if (key === "__custom_entry__") return;
          onEntryTextChange(null);
          emitChange(key ?? mainId);
        }}
        onCustomValueSubmit={(name) => {
          if (name && mainId) addSub.mutate(name);
        }}
      />
      {dedicatedLinks.length > 0 ? (
        <p className="sm:col-span-2 text-[12px] text-muted">
          Dedicated workflows:{" "}
          {dedicatedLinks.map((link, idx) => (
            <span key={link.href}>
              {idx > 0 ? " · " : ""}
              <Link href={link.href} className="font-medium text-primary hover:underline">
                {link.label}
              </Link>
            </span>
          ))}
        </p>
      ) : null}
    </>
  );
}
