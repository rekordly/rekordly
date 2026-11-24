import { StatusBadge } from "./shared";
import type { RecordStatusFields } from "@/types/finance";

const labels: Record<string, string> = {
  void: "Void", part_paid: "Part paid", part_refunded: "Part refunded",
  part_returned: "Part returned", converted_to_sale: "Converted to sale",
  converted_to_invoice: "Converted to invoice", converted_to_job: "Converted to job",
  awaiting_delivery: "Awaiting delivery", has_debit_note: "Debit note",
};

export function recordStatusOptions(kind: "sale" | "invoice" | "quote") {
  const keys = kind === "quote"
    ? ["draft", "sent", "accepted", "declined", "expired", "converted", "converted_to_invoice", "converted_to_job"]
    : ["draft", ...(kind === "invoice" ? ["sent", "overdue", "converted_to_sale"] : []), "unpaid",
        "part_paid", "paid", "part_refunded", "refunded", "part_returned", "returned", "awaiting_delivery", "has_debit_note", "void"];
  return [{ key: "", label: "All" }, ...keys.map((key) => ({ key, label: labels[key] ?? key[0].toUpperCase() + key.slice(1) }))];
}

export function RecordStatus({ record }: { record: RecordStatusFields & { status: string } }) {
  const main = record.display_status || (record.status === "finalized" ? "sent" : record.status);
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <StatusBadge status={main} />
      {record.status_tags?.filter((tag) => tag !== main && !(tag === "unpaid" && main === "sent")).map((tag) => (
        <span key={tag} className="rounded-full bg-default px-2 py-1 text-xs text-muted">
          {labels[tag] ?? tag[0].toUpperCase() + tag.slice(1)}
        </span>
      ))}
    </span>
  );
}
