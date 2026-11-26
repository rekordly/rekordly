"use client";

import { useActiveWorkspace } from "@/stores/workspace-store";
import { TransactionList } from "../transaction-list";
import { AllSpacesRecords } from "./all-spaces-records";
import { PersonalActivityPage } from "./personal-activity";

export function ActivityRouter() {
  const { mode } = useActiveWorkspace();
  if (mode === "all") return <AllSpacesRecords />;
  if (mode === "personal") {
    return <PersonalActivityPage />;
  }
  return <TransactionList />;
}
