"use client";

// Category + sub-category for income and expenses.
// Pick a main category (searchable), then type or pick what's under it. Typing a
// new name and pressing Enter saves it under that category for next time.
// The form keeps one id: the sub-category when chosen, otherwise the main category.

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";

import { AppAutocomplete } from "@/components/ui/app-autocomplete";
import { AppComboBox } from "@/components/ui/app-combo-box";
import { financeApi, moneyApi, moneyKeys } from "@/lib/money";
import type { MoneyCategory } from "@/types/finance";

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
  value,
  onChange,
  isRequired,
  error,
  entryText,
  onEntryTextChange,
}: {
  workspaceId: number;
  direction: "money_in" | "money_out";
  value: string;
  onChange: (categoryId: string) => void;
  isRequired?: boolean;
  error?: string;
  entryText: string | null;
  onEntryTextChange: (text: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const categories = useQuery({
    queryKey: moneyKeys.categories(workspaceId, direction),
    queryFn: () => moneyApi.listCategories({ workspaceId, direction }),
  });
  const all = categories.data ?? [];
  const selected = all.find((category) => String(category.id) === value);
  const mainId = selected ? String(selected.parent_id ?? selected.id) : "";
  const subId = selected?.parent_id ? String(selected.id) : null;
  const mains = all.filter((category) => !category.parent_id).sort(byOrder);
  const subs = mainId ? all.filter((category) => String(category.parent_id) === mainId).sort(byOrder) : [];
  const subText = entryText ?? (subId ? selected?.name ?? "" : "");

  const addSub = useMutation({
    mutationFn: (name: string) => resolveCategoryEntry(queryClient, workspaceId, direction, mainId, name),
    onSuccess: (id) => {
      onEntryTextChange(null);
      onChange(id);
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
          onChange(key ?? "");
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
          onChange(key ?? mainId);
        }}
        onCustomValueSubmit={(name) => {
          if (name && mainId) addSub.mutate(name);
        }}
        description={mainId ? "Choose a suggestion or type your own." : undefined}
      />
    </>
  );
}

/** Main categories in order, each followed by its sub-categories, for category tables. */
export function categoryTreeRows<T extends MoneyCategory>(categories: T[]): T[] {
  const mains = categories.filter((category) => !category.parent_id).sort(byOrder);
  const ids = new Set(mains.map((main) => main.id));
  const rows: T[] = [];
  for (const main of mains) {
    rows.push(main, ...categories.filter((category) => category.parent_id === main.id).sort(byOrder));
  }
  // Sub-categories whose main is hidden or archived still appear.
  return [...rows, ...categories.filter((category) => category.parent_id && !ids.has(category.parent_id))];
}

/** The category name, indented with its main category's name when it's a sub-category. */
export function CategoryName({ category, all }: { category: MoneyCategory; all: MoneyCategory[] }) {
  if (!category.parent_id) return <span className="font-medium text-foreground">{category.name}</span>;
  const parent = all.find((item) => item.id === category.parent_id);
  return (
    <span className="block pl-5">
      <span className="text-foreground">{category.name}</span>
      {parent ? <span className="block text-xs text-muted">{parent.name}</span> : null}
    </span>
  );
}
