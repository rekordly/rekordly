"use client";

import { PermissionGuard, usePermission } from "@/components/auth/can";
import { WorkspaceGate } from "@/components/features/finance/shared";
import { ProcurementFlowForm } from "@/components/features/finance/procurement-flow-form";
import { MoneyCaptureForm } from "@/components/features/money-capture-form";

export default function Page() {
  const canCreateBills = usePermission(["purchases.create", "purchases.create_bill"]);
  const canApproveBills = usePermission("purchases.approve_bill");
  const canPayBills = usePermission(["purchases.create", "purchases.pay_supplier"]);

  return (
    <PermissionGuard permission="money.create">
      <WorkspaceGate>
        {({ isBusiness }) => isBusiness && canCreateBills && canApproveBills && canPayBills
          ? <ProcurementFlowForm mode="bill" expense />
          : <MoneyCaptureForm recordPage />}
      </WorkspaceGate>
    </PermissionGuard>
  );
}
