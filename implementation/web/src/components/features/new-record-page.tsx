"use client";

import Link from "next/link";

import { RecordPicker } from "@/components/layout/quick-record-drawer";
import { Page, PageHeader } from "@/components/ui/page";

/** Manual entry: choose the kind of record, then fill in its own staged form. */
export function NewRecordPage() {
  return (
    <Page>
      <PageHeader title="What happened?" description="Pick the closest one." back={<Link href="/transactions">Records</Link>} />
      <div className="max-w-2xl">
        <RecordPicker exclude={["capture"]} />
      </div>
    </Page>
  );
}
