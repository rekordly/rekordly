import { PayRunFormPage } from "@/components/features/people/pay-run-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PayRunFormPage payRunId={Number(id)} />;
}
