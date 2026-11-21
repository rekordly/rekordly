"use client";

import { useQueryClient } from "@tanstack/react-query";
import { subscriptionsKeys } from "@/lib/subscriptions";
import { useFinanceAction } from "../finance/shared";

export function useBillAction<T>(
  workspaceId: number,
  run: (input: T, key: string) => Promise<unknown>,
  success: string,
  onDone: () => void,
) {
  const client = useQueryClient();
  return useFinanceAction(workspaceId, run, {
    keepKeyOnError: true,
    success,
    onDone: () => {
      void client.invalidateQueries({ queryKey: subscriptionsKeys.all(workspaceId) });
      onDone();
    },
  });
}

export function billAmountInput(amount: string, exponent: number): string {
  if (exponent === 0) return amount;
  const padded = amount.padStart(exponent + 1, "0");
  return `${padded.slice(0, -exponent)}.${padded.slice(-exponent)}`;
}
