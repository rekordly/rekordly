"use client";

// AI Elements `Model Selector` (shadcn base): two small menus in the composer
// footer. One picks the model the AI runs, the other how hard it thinks.
// Built on the HeroUI Dropdown (single selection), so picking closes the menu.
//
//   <PromptInput
//     …
//     modelSelector={<>
//       <ModelSelector groups={MODEL_GROUPS} value={model} onChange={setModel} />
//       <EffortSelector value={effort} onChange={setEffort} />
//     </>}
//   />

import { CaretDown, Check } from "@phosphor-icons/react";
import { Dropdown, Header, Separator } from "@heroui/react";
import React from "react";

export interface ModelOption {
  id: string;
  name: string;
  /** One short muted line under the name, e.g. "Fastest, uses fewer credits". */
  description?: string;
}

export interface ModelGroup {
  /** Section heading, e.g. the provider ("Anthropic") or a tier ("Standard"). */
  name: string;
  models: ModelOption[];
}

export type Effort = "low" | "medium" | "high";

export interface EffortOption {
  id: Effort;
  name: string;
  description?: string;
}

export const DEFAULT_EFFORTS: EffortOption[] = [
  { id: "low", name: "Low", description: "Quick answers" },
  { id: "medium", name: "Medium", description: "Balanced" },
  { id: "high", name: "High", description: "Thinks longer, uses more credits" },
];

const triggerClass =
  "inline-flex h-8 max-w-[160px] cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted outline-none transition-colors hover:bg-surface-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";
const popoverClass = "rounded-xl border border-border bg-overlay p-1 shadow-xl";
const itemClass =
  "flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2 text-[13px] outline-none data-[focused=true]:bg-surface-secondary data-[hovered=true]:bg-surface-secondary";
const headingClass = "px-2.5 pt-1.5 pb-1 text-[11px] font-medium text-muted";

function Option({ name, description, selected }: { name: string; description?: string; selected: boolean }) {
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{name}</span>
        {description ? <span className="block text-[12px] text-muted">{description}</span> : null}
      </span>
      <Check size={14} weight="bold" className={`mt-0.5 shrink-0 text-primary ${selected ? "" : "invisible"}`} aria-hidden="true" />
    </>
  );
}

function pick(keys: "all" | Set<React.Key>) {
  if (keys === "all") return undefined;
  const [first] = keys;
  return first === undefined ? undefined : String(first);
}

export interface ModelSelectorProps {
  groups: ModelGroup[];
  value: string;
  onChange: (id: string) => void;
  isDisabled?: boolean;
}

/** Picks the model. The trigger shows the model's name; the menu is grouped. */
export function ModelSelector({ groups, value, onChange, isDisabled }: ModelSelectorProps) {
  const all = groups.flatMap((group) => group.models);
  const current = all.find((model) => model.id === value) ?? all[0];
  if (!current) return null;

  return (
    <Dropdown>
      <Dropdown.Trigger isDisabled={isDisabled} aria-label={`Model: ${current.name}`} className={triggerClass}>
        <span className="truncate">{current.name}</span>
        <CaretDown size={12} className="shrink-0" aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top end" className={`w-60 ${popoverClass}`}>
        <Dropdown.Menu
          aria-label="Model"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set([current.id])}
          onSelectionChange={(keys) => {
            const next = pick(keys as "all" | Set<React.Key>);
            if (next) onChange(next);
          }}
        >
          {groups.map((group, index) => (
            <React.Fragment key={group.name}>
              {index > 0 ? <Separator className="my-1" /> : null}
              <Dropdown.Section>
                <Header className={headingClass}>{group.name}</Header>
                {group.models.map((model) => (
                  <Dropdown.Item key={model.id} id={model.id} textValue={model.name} className={itemClass}>
                    <Option name={model.name} description={model.description} selected={model.id === current.id} />
                  </Dropdown.Item>
                ))}
              </Dropdown.Section>
            </React.Fragment>
          ))}
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}

export interface EffortSelectorProps {
  value: Effort;
  onChange: (effort: Effort) => void;
  efforts?: EffortOption[];
  isDisabled?: boolean;
}

/** Picks how hard the AI thinks. The trigger reads "Effort Medium". */
export function EffortSelector({ value, onChange, efforts = DEFAULT_EFFORTS, isDisabled }: EffortSelectorProps) {
  const current = efforts.find((effort) => effort.id === value) ?? efforts[0];
  if (!current) return null;

  return (
    <Dropdown>
      <Dropdown.Trigger isDisabled={isDisabled} aria-label={`Effort: ${current.name}`} className={triggerClass}>
        <span className="font-normal opacity-80">Effort</span>
        <span className="text-foreground">{current.name}</span>
        <CaretDown size={12} className="shrink-0" aria-hidden="true" />
      </Dropdown.Trigger>
      <Dropdown.Popover placement="top end" className={`w-56 ${popoverClass}`}>
        <Dropdown.Menu
          aria-label="Effort"
          selectionMode="single"
          disallowEmptySelection
          selectedKeys={new Set([current.id])}
          onSelectionChange={(keys) => {
            const next = pick(keys as "all" | Set<React.Key>);
            if (next) onChange(next as Effort);
          }}
        >
          <Dropdown.Section>
            <Header className={headingClass}>Effort</Header>
            {efforts.map((effort) => (
              <Dropdown.Item key={effort.id} id={effort.id} textValue={effort.name} className={itemClass}>
                <Option name={effort.name} description={effort.description} selected={effort.id === current.id} />
              </Dropdown.Item>
            ))}
          </Dropdown.Section>
        </Dropdown.Menu>
      </Dropdown.Popover>
    </Dropdown>
  );
}
