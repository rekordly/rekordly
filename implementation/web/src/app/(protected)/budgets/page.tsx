import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { BudgetsPage } from "@/components/features/budgets/budgets-page";

export const metadata: Metadata = { title: "Budgets — Rekordly" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  if ((await searchParams).tab === "targets") redirect("/targets");
  return <BudgetsPage />;
}
