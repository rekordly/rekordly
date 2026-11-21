import { notFound } from "next/navigation";
import { AssetDetailPage } from "@/components/features/assets/asset-detail-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const assetId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(assetId) || assetId < 1) notFound();
  return <AssetDetailPage id={assetId} />;
}
