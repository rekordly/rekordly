// Bank transfer list (CSV) for a pay run: one row per staff member with their
// bank details and net pay. Used from the pay run form and the pay run page.

import { minorToMajorInput } from "@/lib/documents-editor";
import { peopleApi } from "@/lib/people";

function csvCell(value: string) {
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export async function downloadTransferList(workspaceId: number, payRunId: number, exponent: number) {
  const rows = await peopleApi.bankExport(workspaceId, payRunId);
  if (!rows.length) throw new Error("There are no staff payments to export.");
  const missing = rows.filter((row) => !row.bank.trim() || !row.account_number.trim() || !row.account_name.trim());
  if (missing.length) throw new Error(`Add bank details for ${missing.map((row) => row.name).join(", ")} before exporting.`);
  const csv = [
    ["Staff", "Bank", "Account number", "Account name", "Amount", "Currency"],
    ...rows.map((row) => [row.name, row.bank, row.account_number, row.account_name, minorToMajorInput(row.net_minor, exponent), row.currency]),
  ].map((row) => row.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `payroll-${payRunId}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
