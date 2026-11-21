import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { AssetsPage } from "@/components/features/assets/assets-page";

export const metadata: Metadata = { title: "Assets — Rekordly" };

export default async function Page({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  if ((await searchParams).add === "1") redirect("/assets/new");
  return <AssetsPage />;
}
