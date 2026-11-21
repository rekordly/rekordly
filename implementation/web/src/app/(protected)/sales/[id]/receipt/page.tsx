import { PermissionGuard } from "@/components/auth/can";
import { PosReceiptPage } from "@/components/features/pos/pos-receipt-page";

export default async function SaleReceiptRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <PermissionGuard permission="sales.view">
      <PosReceiptPage saleId={Number(id)} />
    </PermissionGuard>
  );
}
