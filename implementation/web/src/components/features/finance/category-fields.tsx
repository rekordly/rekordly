"use client";

// Category + sub-category for income and expenses.
// Pick a main category (searchable), then type or pick what's under it. Typing a
// new name and pressing Enter saves it under that category for next time.
// The form keeps one id: the sub-category when chosen, otherwise the main category.

import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppAutocomplete } from "@/components/ui/app-autocomplete";
import { AppComboBox } from "@/components/ui/app-combo-box";
import { financeApi, moneyApi, moneyKeys } from "@/lib/money";
import type { MoneyCategory } from "@/types/finance";

const byOrder = (a: MoneyCategory, b: MoneyCategory) =>
  (a.display_order ?? 0) - (b.display_order ?? 0) || a.name.localeCompare(b.name);

export function CategoryFields({
  workspaceId,
  direction,
  value,
  onChange,
  isRequired,
  error,
}: {
  workspaceId: number;
  direction: "money_in" | "money_out";
  value: string;
  onChange: (categoryId: string) => void;
  isRequired?: boolean;
  error?: string;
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
  const [typed, setTyped] = useState<string | null>(null);
  const subText = typed ?? (subId ? selected?.name ?? "" : "");

  const addSub = useMutation({
    mutationFn: (name: string) =>
      financeApi.createCategory(workspaceId, { name, direction, parent_id: Number(mainId) }) as Promise<MoneyCategory>,
    onSuccess: (created) => {
      setTyped(null);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.categories(workspaceId, direction) });
      queryClient.setQueryData<MoneyCategory[]>(moneyKeys.categories(workspaceId, direction), (previous) =>
        previous && !previous.some((item) => item.id === created.id) ? [...previous, created] : previous,
      );
      onChange(String(created.id));
      toast.success(`Added "${created.name}"`);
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
          setTyped(null);
          onChange(key ?? "");
        }}
        error={error}
      />
      <AppComboBox
        label="Sub-category"
        placeholder={mainId ? "Type or pick" : "Choose a category first"}
        isDisabled={!mainId || addSub.isPending}
        options={subs.map((category) => ({ key: String(category.id), label: category.name }))}
        selectedKey={subId}
        inputValue={subText}
        onInputChange={setTyped}
        onSelectionChange={(key) => {
          if (key === "__custom_entry__") return;
          setTyped(null);
          onChange(key ?? mainId);
        }}
        onCustomValueSubmit={(name) => {
          if (name && mainId) addSub.mutate(name);
        }}
        description={mainId && typed && !subs.some((s) => s.name.toLowerCase() === typed.trim().toLowerCase()) ? "Press Enter to add it under this category" : undefined}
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
