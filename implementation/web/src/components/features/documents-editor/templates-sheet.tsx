"use client";

import { FileText, Trash } from "@phosphor-icons/react";
import { toast } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { SideSheet } from "@/components/ui/side-sheet";
import {
  documentEditorApi,
  documentEditorKeys,
  type DocumentTemplate,
  type DocumentTemplatePayload,
} from "@/lib/documents-editor";
import { createIdempotencyKey } from "@/lib/utils";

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
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState<DocumentTemplate | null>(null);

  const templates = useQuery({
    queryKey: documentEditorKeys.templates(workspaceId, kind),
    queryFn: () => documentEditorApi.listTemplates(workspaceId, kind),
    enabled: isOpen && mode === "pick",
  });

  const saveAction = useMutation({
    mutationFn: () =>
      documentEditorApi.createTemplate(
        workspaceId,
        { name: name.trim(), kind, payload: currentPayload },
        createIdempotencyKey(),
      ),
    onSuccess: () => {
      toast.success("Template saved");
      setName("");
      void queryClient.invalidateQueries({ queryKey: documentEditorKeys.templates(workspaceId, kind) });
      onOpenChange(false);
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  const deleteAction = useMutation({
    mutationFn: (id: number) => documentEditorApi.deleteTemplate(workspaceId, id),
    onSuccess: () => {
      toast.success("Template deleted");
      setDeleting(null);
      void queryClient.invalidateQueries({ queryKey: documentEditorKeys.templates(workspaceId, kind) });
    },
    onError: (err: Error) => toast.danger(err.message),
  });

  return (
    <>
      <SideSheet
        isOpen={isOpen}
        onClose={() => onOpenChange(false)}
        title={mode === "save" ? "Save as template" : "Start from template"}
        description={
          mode === "save"
            ? "Reuse these sections, lines, and terms on future jobs."
            : "Pick a saved template to pre-fill this document."
        }
        footer={
          mode === "save" ? (
            <div className="flex justify-end gap-2">
              <AppButton variant="ghost" label="Cancel" onPress={() => onOpenChange(false)} />
              <AppButton
                variant="primary"
                label="Save template"
                isLoading={saveAction.isPending}
                isDisabled={!name.trim()}
                onPress={() => saveAction.mutate()}
              />
            </div>
          ) : (
            <div className="flex justify-end">
              <AppButton variant="ghost" label="Close" onPress={() => onOpenChange(false)} />
            </div>
          )
        }
      >
        {mode === "save" ? (
          <div className="space-y-4">
            <AppInput
              label="Template name"
              isRequired
              autoFocus
              placeholder={kind === "estimate" ? "e.g. 2-bedroom wiring quote" : "e.g. Standard monthly retainer"}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-[12px] text-muted">
              Saves {currentPayload.items.length} line{currentPayload.items.length === 1 ? "" : "s"}, section layout, customer view, and terms.
            </p>
          </div>
        ) : templates.isPending ? (
          <p className="text-[13px] text-muted">Loading saved templates…</p>
        ) : (templates.data ?? []).length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border p-6 text-center">
            <FileText size={24} className="mx-auto mb-2 text-muted" />
            <p className="text-[14px] font-medium text-foreground">No saved templates yet</p>
            <p className="mt-1 text-[12px] text-muted">
              Build a quote or invoice once, then tap &ldquo;Save as template&rdquo; to reuse it anytime.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {(templates.data ?? []).map((tpl) => (
              <div
                key={tpl.id}
                className="flex items-center justify-between gap-2 rounded-2xl border border-border/70 bg-surface px-3.5 py-3"
              >
                <button
                  type="button"
                  onClick={() => {
                    onApply(tpl.payload);
                    onOpenChange(false);
                    toast.success(`Loaded "${tpl.name}"`);
                  }}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-[14px] font-semibold text-foreground">{tpl.name}</p>
                  <p className="text-[12px] text-muted">
                    {tpl.payload?.items?.length ?? 0} line{(tpl.payload?.items?.length ?? 0) === 1 ? "" : "s"}
                    {tpl.payload?.use_sections ? " · Sections" : ""}
                  </p>
                </button>
                <AppButton
                  size="sm"
                  variant="ghost"
                  isIconOnly
                  aria-label={`Delete ${tpl.name}`}
                  onPress={() => setDeleting(tpl)}
                >
                  <Trash size={15} className="text-danger" />
                </AppButton>
              </div>
            ))}
          </div>
        )}
      </SideSheet>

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
