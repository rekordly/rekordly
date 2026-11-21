import { redirect } from "next/navigation";

import { ContractorsPage } from "@/components/features/people/contractors-page";

export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string; job_id?: string }> }) {
  const params = await searchParams;
  if (params.new === "1") {
    const jobId = params.job_id?.match(/^\d+$/)?.[0];
    redirect(jobId ? `/people/contractors/new?job_id=${jobId}` : "/people/contractors/new");
  }
  return <ContractorsPage />;
}
