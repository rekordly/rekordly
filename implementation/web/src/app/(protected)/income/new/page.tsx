import { PermissionGuard } from "@/components/auth/can";
import { MoneyCaptureForm } from "@/components/features/money-capture-form";

export default function Page() {
  return (
    <PermissionGuard permission="money.create">
      <MoneyCaptureForm recordPage initialDirection="money_in" />
    </PermissionGuard>
  );
}
