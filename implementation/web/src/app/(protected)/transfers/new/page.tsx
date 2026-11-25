import { PermissionGuard } from "@/components/auth/can";
import { MoneyCaptureForm } from "@/components/features/money-capture-form";

/** Move money between your own accounts, in two short steps. */
export default function Page() {
  return (
    <PermissionGuard permission="money.create">
      <MoneyCaptureForm initialDirection="transfer" />
    </PermissionGuard>
  );
}
