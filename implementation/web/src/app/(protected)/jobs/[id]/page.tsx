import { JobDetailPage } from "@/components/features/jobs/job-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <JobDetailPage jobId={Number(id)} />;
}
