import { notFound } from "next/navigation";
import { BillFormPage } from "@/components/features/subscriptions/bill-form";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) notFound();
  return <BillFormPage id={id} />;
}
