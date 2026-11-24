import { PermissionGuard } from "@/components/auth/can";
import { ReturnsHistoryPage } from "@/components/features/finance/adjustment-history";

export default function Page() {
  return <PermissionGuard permission="sales.view"><ReturnsHistoryPage /></PermissionGuard>;
}
