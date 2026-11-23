import type { Metadata } from "next";

import { SalaryNewPage } from "@/components/features/people/salary-page";

export const metadata: Metadata = { title: "Got my salary — Rekordly" };

export default function Page() {
  return <SalaryNewPage />;
}
