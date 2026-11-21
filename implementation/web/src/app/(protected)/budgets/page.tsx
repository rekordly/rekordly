import type { Metadata } from "next";
import { BudgetsPage } from "@/components/features/budgets/budgets-page";

export const metadata: Metadata = { title: "Budgets — Rekordly" };

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  return <BudgetsPage initialTab={tab === "targets" ? "targets" : "budgets"} />;
}
