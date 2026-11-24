import { notFound } from "next/navigation";
import { QuoteDetailPage } from "@/components/features/finance/quote-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) notFound();
  return <QuoteDetailPage id={Number(id)} />;
}
