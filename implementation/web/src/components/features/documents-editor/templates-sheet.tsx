"use client";

// Templates for quotes and invoices, in the standard picker drawer:
// search → "Save this as a template" → list. Saving swaps to a short form.

import { FileText, Trash } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PickerDrawer, type PickerItem } from "@/components/ui/form-kit";
import {
  documentEditorApi,
  documentEditorKeys,
  type DocumentTemplate,
  type DocumentTemplatePayload,
} from "@/lib/documents-editor";
import { createIdempotencyKey } from "@/lib/utils";

function SaveTemplateForm({ kind, lineCount, onSave, onCancel, saving }: {
  kind: "estimate" | "invoice";
  lineCount: number;
  onSave: (name: string) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="space-y-4">
      <AppInput
        label="Template name"
        isRequired
        autoFocus
        placeholder={kind === "estimate" ? "e.g. 2-bedroom wiring" : "e.g. Monthly retainer"}
        description={`${lineCount} line${lineCount === 1 ? "" : "s"}, sections and terms`}
        value={name}
        onChange={(event) => { setName(event.target.value); setError(""); }}
        errorMessage={error || undefined}
      />
      <div className="flex gap-2 pt-2">
        <AppButton variant="ghost" label="Back" className="flex-1" onPress={onCancel} />
        <AppButton label="Save template" className="flex-[2]" isLoading={saving} onPress={() => (name.trim() ? onSave(name.trim()) : setError("Name this template"))} />
      </div>
    </div>
  );
}

export function TemplatesSheet({
  isOpen,
  onOpenChange,
  mode,
  workspaceId,
  kind,
  currentPayload,
  onApply,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "pick" | "save";
  workspaceId: number;
  kind: "estimate" | "invoice";
  currentPayload: DocumentTemplatePayload;
  onApply: (payload: DocumentTemplatePayload) => void;
}) {
  const queryClient = useQueryClient();
  const [deleting, setDeleting] = useState<DocumentTemplate | null>(null);

  const templates = useQuery({
    queryKey: documentEditorKeys.templates(workspaceId, kind),
    queryFn: () => documentEditorApi.listTemplates(workspaceId, kind),
    enabled: isOpen,
  });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: documentEditorKeys.templates(workspaceId, kind) });

  const saveAction = useMutation({
    mutationFn: (name: string) => documentEditorApi.createTemplate(workspaceId, { name, kind, payload: currentPayload }, createIdempotencyKey()),
    onSuccess: () => {
      toast.success("Template saved");
      refresh();
      onOpenChange(false);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const deleteAction = useMutation({
    mutationFn: (id: number) => documentEditorApi.deleteTemplate(workspaceId, id),
    onSuccess: () => {
      toast.success("Template deleted");
      setDeleting(null);
      refresh();
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const list = templates.data ?? [];
  const items: PickerItem[] = list.map((template) => ({
    id: String(template.id),
    label: template.name,
    description: `${template.payload?.items?.length ?? 0} line${(template.payload?.items?.length ?? 0) === 1 ? "" : "s"}${template.payload?.use_sections ? " · Sections" : ""}`,
  }));
  const apply = (template: DocumentTemplate) => {
    onApply(template.payload);
    onOpenChange(false);
    toast.success(`Loaded "${template.name}"`);
  };

  return (
    <>
      {isOpen ? (
        <PickerDrawer
          key={mode}
          isOpen
          onOpenChange={onOpenChange}
          title="Templates"
          items={items}
          isLoading={templates.isPending}
          searchPlaceholder="Search templates"
          emptyText="No templates yet."
          createLabel={currentPayload.items.length ? "Save this as a template" : undefined}
          startInForm={mode === "save" ? {} : undefined}
          renderReadOnlyItem={(item) => {
            const template = list.find((candidate) => String(candidate.id) === item.id);
            if (!template) return null;
            return (
              <div className="flex items-center gap-1 rounded-xl px-2 transition-colors hover:bg-surface-secondary">
                <button type="button" onClick={() => apply(template)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-2.5 text-left">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-secondary text-muted"><FileText size={18} aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{item.label}</span>
                    <span className="block truncate text-[12px] text-muted">{item.description}</span>
                  </span>
                </button>
                <button type="button" aria-label={`Delete ${item.label}`} onClick={() => setDeleting(template)} className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-muted transition-colors hover:bg-danger/10 hover:text-danger">
                  <Trash size={15} aria-hidden="true" />
                </button>
              </div>
            );
          }}
          renderCreate={({ cancel }) => (
            <SaveTemplateForm
              kind={kind}
              lineCount={currentPayload.items.length}
              saving={saveAction.isPending}
              onSave={(name) => saveAction.mutate(name)}
              onCancel={mode === "save" ? () => onOpenChange(false) : cancel}
            />
          )}
        />
      ) : null}

      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete template?"
        description={deleting ? `"${deleting.name}" will be removed.` : ""}
        confirmLabel="Delete"
        isLoading={deleteAction.isPending}
        onConfirm={() => deleting && deleteAction.mutate(deleting.id)}
      />
    </>
  );
}
