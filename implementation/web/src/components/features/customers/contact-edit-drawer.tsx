"use client";

// Edit a customer's or supplier's details. One drawer for both.

import { toast } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { AppInput } from "@/components/ui/app-input";
import { AppTextarea } from "@/components/ui/app-textarea";
import { FormDrawer } from "@/components/ui/form-drawer";
import { MoneyInput } from "@/components/ui/money-input";
import { minorToMajorInput } from "@/lib/documents-editor";
import { financeApi, moneyKeys } from "@/lib/money";

export interface EditableContact {
  id: number;
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  opening_balance_minor?: string | number | null;
  party_type?: string;
}

const isPositive = (value: string | number | null | undefined) => /^\d+$/.test(String(value ?? "")) && BigInt(String(value)) > BigInt(0);

export function ContactEditDrawer({ workspaceId, kind, contact, currency, onClose }: {
  workspaceId: number;
  kind: "customers" | "suppliers";
  contact: EditableContact;
  currency: string;
  onClose: () => void;
}) {
  const word = kind === "customers" ? "customer" : "supplier";
  const queryClient = useQueryClient();
  const [name, setName] = useState(contact.name);
  const [phone, setPhone] = useState(contact.phone ?? "");
  const [email, setEmail] = useState(contact.email ?? "");
  const [opening, setOpening] = useState(isPositive(contact.opening_balance_minor) ? minorToMajorInput(contact.opening_balance_minor, 2) : "");
  const [notes, setNotes] = useState(contact.notes ?? "");
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      toast.danger(`Enter the ${word}'s name`);
      return;
    }
    setSaving(true);
    try {
      await financeApi.updateContact(workspaceId, kind, contact.id, {
        name: name.trim(),
        phone: phone.trim(),
        email: email.trim(),
        opening_balance: opening.trim() || undefined,
        notes: notes.trim(),
        party_type: contact.party_type || word,
      });
      toast.success(`${word === "customer" ? "Customer" : "Supplier"} updated`);
      void queryClient.invalidateQueries({ queryKey: moneyKeys.workspace(workspaceId) });
      onClose();
    } catch (error: unknown) {
      toast.danger(error instanceof Error ? error.message : `Could not update the ${word}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormDrawer isOpen onOpenChange={(open) => !open && onClose()} title={`Edit ${word}`} submitLabel="Save changes" isSubmitting={saving} onSubmit={save}>
      <AppInput label="Name" isRequired value={name} onChange={(event) => setName(event.target.value)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <AppInput label="Phone" type="tel" placeholder="Optional" value={phone} onChange={(event) => setPhone(event.target.value)} />
        <AppInput label="Email" type="email" placeholder="Optional" value={email} onChange={(event) => setEmail(event.target.value)} />
      </div>
      <MoneyInput
        label="Opening balance"
        placeholder={kind === "customers" ? "What they owed you before Rekordly" : "What you owed them before Rekordly"}
        currency={currency}
        value={opening}
        onValueChange={setOpening}
      />
      <AppTextarea label="Notes" placeholder="Optional" value={notes} onChange={(event) => setNotes(event.target.value)} />
    </FormDrawer>
  );
}
