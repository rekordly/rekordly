import { redirect } from "next/navigation";

import { SalaryPage } from "@/components/features/people/salary-page";

export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  if ((await searchParams).new === "1") redirect("/salary/new");
  return <SalaryPage />;
}
