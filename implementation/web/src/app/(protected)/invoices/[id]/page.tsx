import { notFound } from "next/navigation";
import { InvoiceRecordPage } from "@/components/features/finance/record-detail-pages";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ action?: string }> }) {
  const value = (await params).id;
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) notFound();
  return <InvoiceRecordPage id={id} action={(await searchParams).action} />;
}
