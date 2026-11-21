import type { Metadata } from "next";

import { ExpensesPage } from "@/components/features/finance/expenses-page";

export const metadata: Metadata = { title: "Expenses — Rekordly" };

export default function Page() {
  return <ExpensesPage />;
}
