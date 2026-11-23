import { use } from "react";

import { CustomerDetailPage } from "@/components/features/customers/customer-detail-page";

export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <CustomerDetailPage customerId={Number(id)} />;
}
