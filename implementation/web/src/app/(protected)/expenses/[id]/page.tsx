import { notFound } from "next/navigation";
import { MoneyRecordPage } from "@/components/features/finance/record-detail-pages";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const value = (await params).id;
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id <= 0) notFound();
  return <MoneyRecordPage id={id} income={false} />;
}
