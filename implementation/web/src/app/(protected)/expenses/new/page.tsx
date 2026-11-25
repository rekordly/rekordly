"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { PermissionGuard } from "@/components/auth/can";
import { WorkspaceGate } from "@/components/features/finance/shared";
import { MoneyCaptureForm } from "@/components/features/money-capture-form";

function ExpenseForm() {
  const initialJobId = useSearchParams().get("job_id");

  return (
    <PermissionGuard permission="money.create">
      <WorkspaceGate>
        {({ isBusiness }) => (
          <MoneyCaptureForm recordPage initialJobId={initialJobId} businessExpense={isBusiness} />
        )}
      </WorkspaceGate>
    </PermissionGuard>
  );
}

export default function Page() {
  return <Suspense><ExpenseForm /></Suspense>;
}
