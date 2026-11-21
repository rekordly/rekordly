import type { Metadata } from "next";

import { ExpensesPage } from "@/components/features/finance/money-overview-page";

export const metadata: Metadata = { title: "Expenses — Rekordly" };

export default function Page() {
  return <ExpensesPage />;
}
