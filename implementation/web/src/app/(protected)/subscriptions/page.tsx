import type { Metadata } from "next";
import { SubscriptionsPage } from "@/components/features/subscriptions/subscriptions-page";

export const metadata: Metadata = { title: "Bills & subscriptions — Rekordly" };

export default async function Page({ searchParams }: { searchParams: Promise<{ pay?: string }> }) {
  const { pay } = await searchParams;
  return <SubscriptionsPage payMode={pay === "1"} />;
}
