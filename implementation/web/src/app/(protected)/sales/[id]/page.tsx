import { PermissionGuard } from "@/components/auth/can";
import { SaleDetailPage } from "@/components/features/finance/sale-detail-page";

export default async function SaleDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PermissionGuard permission="sales.view">
      <SaleDetailPage id={Number(id)} />
    </PermissionGuard>
  );
}
