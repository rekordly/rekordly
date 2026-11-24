import { PayRunDetailPage } from "@/components/features/people/pay-run-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PayRunDetailPage payRunId={Number(id)} />;
}
