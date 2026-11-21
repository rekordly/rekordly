import { notFound } from "next/navigation";
import { BudgetPlanFormPage } from "@/components/features/budgets/budget-plan-form";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const planId = Number(id);
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(planId) || planId < 1) notFound();
  return <BudgetPlanFormPage id={planId} />;
}
