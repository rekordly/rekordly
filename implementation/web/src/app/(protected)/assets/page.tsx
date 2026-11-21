import type { Metadata } from "next";
import { AssetsPage } from "@/components/features/assets/assets-page";

export const metadata: Metadata = { title: "Assets — Rekordly" };

export default async function Page({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const { add } = await searchParams;
  return <AssetsPage initialAdd={add === "1"} />;
}
