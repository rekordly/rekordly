import { use } from "react";

import { SupplierDetailPage } from "@/components/features/suppliers/supplier-detail-page";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <SupplierDetailPage supplierId={Number(id)} />;
}
