import { PermissionGuard } from "@/components/auth/can";
import { SaleDetailPage } from "@/components/features/finance/sale-detail-page";

export default async function SaleDetailRoute({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ action?: string }> }) {
  const { id } = await params;
  return (
    <PermissionGuard permission="sales.view">
      <SaleDetailPage id={Number(id)} openReturn={(await searchParams).action === "return"} />
    </PermissionGuard>
  );
}
