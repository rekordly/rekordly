"use client";

import { Plus, Tag } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Alert } from "@/components/ui/alert";
import { AppButton } from "@/components/ui/app-button";
import { DataView } from "@/components/ui/data-view";
import { FormDrawer } from "@/components/ui/form-drawer";
import { EmptyState, Page, PageHeader } from "@/components/ui/page";
import { RecordCard } from "@/components/ui/record-card";
import { personalApi, personalKeys } from "@/lib/personal-finance";
import type { PersonalTag } from "@/types/personal-finance";

import { useFinanceAction, WorkspaceGate, type WorkspaceInfo } from "../finance/shared";

function TagsContent({ workspaceId, isBusiness }: WorkspaceInfo) {
  const [tagName, setTagName] = useState("");
  const [tagOpen, setTagOpen] = useState(false);

  const tags = useQuery({
    queryKey: personalKeys.tags(workspaceId),
    queryFn: () => personalApi.listTags(workspaceId),
    enabled: !isBusiness,
  });

  const createTag = useFinanceAction(
    workspaceId,
    () => personalApi.createTag(workspaceId, { name: tagName }),
    {
      success: "Tag added",
      onDone: () => {
        setTagOpen(false);
        setTagName("");
        tags.refetch();
      },
    },
  );

  const removeTag = useFinanceAction(
    workspaceId,
    (t: PersonalTag) => personalApi.archiveTag(workspaceId, t.id),
    {
      success: "Tag archived",
      onDone: () => tags.refetch(),
    },
  );

  if (isBusiness) {
    return (
      <Page>
        <PageHeader title="Tags" />
        <Alert status="info" description="Switch to Personal space to manage personal tags." />
      </Page>
    );
  }

  return (
    <Page>
      <PageHeader
        title="Tags"
        actions={<AppButton startContent={<Plus weight="bold" />} label="New tag" onPress={() => setTagOpen(true)} />}
      />

      <DataView
        selectable={false}
        title="Personal tags"
        rows={tags.data ?? []}
        rowKey={(r) => r.id}
        isLoading={tags.isPending}
        isError={tags.isError}
        searchPlaceholder="Search tag name"
        getSearchText={(r) => r.name}
        columns={[
          { key: "name", label: "Tag", render: (r) => <span className="font-medium">#{r.name}</span> },
          {
            key: "actions",
            label: "",
            align: "right",
            render: (r) => <AppButton size="sm" variant="ghost" label="Archive" onPress={() => removeTag.mutate(r)} />,
          },
        ]}
        renderCard={(r) => (
          <RecordCard
            icon={<Tag size={18} weight="duotone" aria-hidden="true" />}
            title={`#${r.name}`}
            amount="Tag"
            actions={<AppButton size="sm" variant="ghost" label="Archive" onPress={() => removeTag.mutate(r)} />}
          />
        )}
        empty={
          <EmptyState
            icon={Tag}
            title="No tags yet"
            description="Tags give cross-category context without changing accounting."
            action={<AppButton startContent={<Plus weight="bold" />} label="New tag" onPress={() => setTagOpen(true)} />}
          />
        }
      />

      <FormDrawer
        isOpen={tagOpen}
        onOpenChange={setTagOpen}
        title="New tag"
        submitLabel="Save tag"
        isSubmitting={createTag.isPending}
        onSubmit={(e) => {
          e.preventDefault();
          createTag.mutate(undefined);
        }}
      >
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-foreground">Tag name</label>
          <input
            className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
            placeholder="e.g. travel-2026"
            required
          />
        </div>
      </FormDrawer>
    </Page>
  );
}

export function TagsPage() {
  return (
    <WorkspaceGate>
      {(info) => <TagsContent {...info} />}
    </WorkspaceGate>
  );
}
