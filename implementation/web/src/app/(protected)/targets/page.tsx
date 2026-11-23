import type { Metadata } from "next";

import { TargetsPage } from "@/components/features/budgets/targets-page";

export const metadata: Metadata = { title: "Targets — Rekordly" };

export default function Page() {
  return <TargetsPage />;
}
