"use client";

// The Collections tab: create, rename and remove product collections.

import { FolderSimple, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppButton } from "@/components/ui/app-button";
import { AppInput } from "@/components/ui/app-input";
import { AppSwitch } from "@/components/ui/app-switch";
import { AppTextarea } from "@/components/ui/app-textarea";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormDrawer } from "@/components/ui/form-drawer";
import { AppRowActions } from "@/components/ui/app-row-actions";
import { DataView } from "@/components/ui/data-view";
import { EmptyState, StatusPill } from "@/components/ui/page";
import { useProductCollections } from "@/components/pickers";
import { productKeys, productsApi, uploadProductImage } from "@/lib/products";
import type { ProductCollection } from "@/types/products";

export function ProductCollections({ workspaceId, onView }: { workspaceId: number; onView: (collection: ProductCollection) => void }) {
  const queryClient = useQueryClient();
  const collections = useProductCollections(workspaceId);
  const [editing, setEditing] = useState<ProductCollection | "new" | null>(null);
  const [deleting, setDeleting] = useState<ProductCollection | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [showOnStore, setShowOnStore] = useState(true);
  const [imageUrl, setImageUrl] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const open = (target: ProductCollection | "new") => {
    setEditing(target);
    setName(target === "new" ? "" : target.name);
    setDescription(target === "new" ? "" : target.description ?? "");
    setShowOnStore(target === "new" ? true : target.show_on_store);
    setImageUrl(target === "new" ? "" : target.image_url ?? "");
    setError("");
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: productKeys.all(workspaceId) });

  const save = async () => {
    if (!name.trim()) return setError("Name the collection");
    setBusy(true);
    try {
      const body = { name: name.trim(), description: description.trim() || undefined, show_on_store: showOnStore, image_url: imageUrl || undefined };
      if (editing === "new") await productsApi.createCollection(workspaceId, body);
      else if (editing) await productsApi.updateCollection(workspaceId, editing.id, body);
      await refresh();
      setEditing(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the collection");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting) return;
    await productsApi.deleteCollection(workspaceId, deleting.id);
    await refresh();
    setDeleting(null);
  };

  const list = collections.data ?? [];

  return (
    <section className="space-y-3">
      <DataView
        selectable={false}
        title="Collections"
        rows={list}
        rowKey={(collection) => collection.id}
        isLoading={collections.isPending}
        isError={collections.isError}
        searchPlaceholder="Search collections"
        getSearchText={(collection) => `${collection.name} ${collection.description ?? ""}`}
        toolbarActions={<AppButton size="sm" startContent={<Plus weight="bold" />} label="New collection" onPress={() => open("new")} />}
        onRowClick={onView}
        empty={<EmptyState icon={FolderSimple} title="No collections yet" description="Create a collection to group products." />}
        columns={[
          { key: "name", label: "Collection", sortValue: (collection) => collection.name, render: (collection) =>
            <button type="button" className="cursor-pointer text-left font-semibold hover:underline" onClick={() => onView(collection)}>{collection.name}</button> },
          { key: "description", label: "Description", render: (collection) => collection.description || "—" },
          { key: "products", label: "Products", align: "right", sortValue: (collection) => collection.product_count, render: (collection) => collection.product_count },
          { key: "store", label: "Online store", render: (collection) =>
            <StatusPill tone={collection.show_on_store ? "success" : "neutral"}>{collection.show_on_store ? "Visible" : "Hidden"}</StatusPill> },
          { key: "actions", label: "", align: "right", render: (collection) =>
            <AppRowActions ariaLabel={`Actions for ${collection.name}`} items={[
              { key: "view", label: "View products", icon: <FolderSimple size={16} />, onClick: () => onView(collection) },
              { key: "rename", label: "Rename", icon: <PencilSimple size={16} />, onClick: () => open(collection) },
              { key: "delete", label: "Delete", danger: true, icon: <Trash size={16} />, onClick: () => setDeleting(collection) },
            ]} /> },
        ]}
      />

      <FormDrawer
        isOpen={editing !== null}
        onOpenChange={(value) => !value && setEditing(null)}
        title={editing === "new" ? "New collection" : "Rename collection"}
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        submitLabel={editing === "new" ? "Create collection" : "Save"}
        isSubmitting={busy}
      >
        <AppInput label="Name" isRequired autoFocus placeholder="e.g. New arrivals" value={name} onChange={(event) => { setName(event.target.value); setError(""); }} errorMessage={error || undefined} />
        <AppTextarea label="Description" placeholder="Optional" value={description} onChange={(event) => setDescription(event.target.value)} />
        <AppSwitch label="Show this collection on my store" isSelected={showOnStore} onChange={setShowOnStore} />
        <label className="block space-y-2 text-sm font-medium">Collection image<input className="block w-full text-sm" type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; void uploadProductImage(workspaceId, file).then(setImageUrl).catch((cause) => setError(cause instanceof Error ? cause.message : "Could not upload image")); }} /></label>
        {imageUrl ? <p className="text-xs text-muted">Collection image added.</p> : null}
      </FormDrawer>

      <ConfirmDialog
        isOpen={deleting !== null}
        onOpenChange={(value) => !value && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "collection"}?`}
        description="The products stay; they are only removed from this collection."
        confirmLabel="Delete collection"
        isDanger
        onConfirm={() => void remove()}
      />
    </section>
  );
}
