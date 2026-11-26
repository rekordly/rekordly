"use client";

// Page-header actions, the same on every page:
//   [Actions ▾] [Primary button]
// One primary button for the main job of the page. Everything else (edit,
// print, share, archive, export…) lives in the Actions dropdown, each item with
// an icon. Use AppRowActions (three dots) only inside table rows and cards.
//
//   <HeaderActions
//     primary={<AppButton startContent={<Plus />} label="Record payment" onPress={…} />}
//     items={[{ key: "edit", label: "Edit", icon: <PencilSimple />, onClick: … }]}
//   />

import { CaretDown } from "@phosphor-icons/react";
import { Dropdown } from "@heroui/react";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";

import type { ActionMenuItem } from "./app-row-actions";

type MaybeItem = ActionMenuItem | false | null | undefined;

export function ActionsMenu({ items, label = "Actions" }: { items: MaybeItem[]; label?: string }) {
  const router = useRouter();
  const visible = items.filter((item): item is ActionMenuItem => Boolean(item) && !(item as ActionMenuItem).disabled);
  if (!visible.length) return null;
  return (
    <Dropdown>
      <Dropdown.Trigger className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-border bg-surface px-4 text-[14px] font-medium outline-none transition-colors hover:bg-surface-secondary focus-visible:ring-2 focus-visible:ring-accent">
        {label}
        <CaretDown size={14} aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="bottom end" className="min-w-[220px] rounded-xl border border-border bg-overlay p-1 shadow-xl">
        <Dropdown.Menu
          aria-label={label}
          onAction={(key) => {
            const item = visible.find((candidate) => candidate.key === key);
            if (!item) return;
            if (item.href) router.push(item.href);
            else item.onClick?.();
          }}
        >
          {visible.map((item) => (
            <Dropdown.Item
              key={item.key}
              id={item.key}
              textValue={item.label}
              className={`flex items-center gap-2 rounded-lg px-3 py-2 text-[13px] outline-none ${item.danger ? "text-danger hover:bg-danger-soft focus:bg-danger-soft" : ""}`}
            >
              <span className={`grid size-4 shrink-0 place-items-center [&>svg]:size-4 ${item.danger ? "text-danger" : ""}`} aria-hidden="true">{item.icon}</span>
              {item.label}
            </Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

/** Actions dropdown first, the one primary button last. */
export function HeaderActions({ primary, items = [] }: { primary?: ReactNode; items?: MaybeItem[] }) {
  return (
    <div className="flex shrink-0 items-center gap-2">
      <ActionsMenu items={items} />
      {/* data-tour lets Get started spotlight the page's main button. */}
      {primary ? <span data-tour="primary" className="inline-flex">{primary}</span> : null}
    </div>
  );
}
