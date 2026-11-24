"use client";

import { ListAddRow, ListItemRow } from "@/components/ui/list-rows";
import { editorLineTotal, majorToMinorBigInt, type EditorLineDraft } from "@/lib/documents-editor";
import { formatMinorAmount } from "@/lib/money";

export function FlatLineItems({ lines, currency, exponent, onAdd, onEdit, error }: {
  lines: EditorLineDraft[];
  currency: string;
  exponent: number;
  onAdd: () => void;
  onEdit: (index: number) => void;
  error?: string;
}) {
  const show = (value: bigint) => formatMinorAmount(value.toString(), currency, exponent);
  return <div className="space-y-2">
    {lines.length > 0 && <ul className="divide-y divide-border/60">
      {lines.map((line, index) => <ListItemRow key={line.localId} title={line.description}
        description={`${line.quantity} × ${show(majorToMinorBigInt(line.unit_price, exponent))}${line.cost ? ` · Your cost ${show(majorToMinorBigInt(line.cost, exponent))}` : ""}`}
        trailing={<span className="shrink-0 text-sm font-semibold tabular">{show(editorLineTotal(line, exponent))}</span>}
        onPress={() => onEdit(index)} />)}
    </ul>}
    <ListAddRow label="Add item" onPress={onAdd} />
    {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
  </div>;
}
