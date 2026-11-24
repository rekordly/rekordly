import { StaffDetailPage } from "@/components/features/people/staff-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StaffDetailPage id={Number(id)} />;
}
