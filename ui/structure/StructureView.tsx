"use client";

import { useState } from "react";
import { useSchemaChanged } from "../api/schemaEvents";
import { useStudioApi } from "../api/transport";
import { useStudio } from "../state/store";
import { TableIcon } from "../shared/icons";
import { fkColumnsOf, typeLabel, type SchemaResponse } from "../shared/schema";
import { StudioLoading, StudioError, StudioTooltip } from "../shared/ui";
import { SchemaDesigner } from "./SchemaDesigner";
import { cn } from "../shared/cn";

// Structure view, per the reference design: a single columns card (header
// with table icon, PK badge and column count; FIELD/TYPE/FLAGS grid with
// the five flag badges) plus a FOREIGN KEYS card whose targets open the
// referenced table.

function Flag({ tone, children }: { tone: "pk" | "unique" | "fk" | "required" | "nullable"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-[5px] px-[7px] py-0.5 text-[10px] font-semibold tracking-[0.02em]",
        tone === "pk" && "bg-[var(--st-warn-bg)] text-[var(--st-pk)]",
        tone === "unique" && "bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
        tone === "fk" && "bg-[var(--st-fk-bg)] text-[var(--st-fk)]",
        tone === "required" && "bg-[var(--st-neutral-bg)] text-[var(--st-fg-muted)]",
        tone === "nullable" && "bg-[var(--st-neutral-bg)] text-[var(--st-fg-faint)]",
      )}
    >
      {children}
    </span>
  );
}

export function StructureView({ modelName }: { modelName: string }) {
  const [editingStructure, setEditingStructure] = useState(false);
  const { data, loading, error, refetch } = useStudioApi<SchemaResponse>(`/${encodeURIComponent(modelName)}/schema`);
  // Covers the edits made in this view's own designer too.
  useSchemaChanged(() => void refetch({ silent: true }));
  const openTable = useStudio((s) => s.openTable);
  const replaceTableName = useStudio((s) => s.replaceTableName);
  const closeTableTabs = useStudio((s) => s.closeTableTabs);

  const m = data?.model;
  if (!m) return loading ? <StudioLoading /> : <StudioError msg={error ?? "Request failed"} />;

  const scalarFields = m.fields.filter((f) => !f.isRelation);
  const fkColumns = fkColumnsOf(m.fields);
  const fks = [...fkColumns.entries()];

  return (
    <div className="mx-auto flex max-w-[920px] flex-col gap-4">
      <div className="overflow-hidden rounded-[11px] border border-[var(--st-border)]">
        <div className="flex items-center gap-2.5 border-b border-[var(--st-border)] bg-[var(--st-bar)] px-4 py-[13px]">
          <span className="inline-flex text-[var(--st-accent)]">
            <TableIcon />
          </span>
          <span className="min-w-0 truncate text-sm font-[680] text-[var(--st-fg)]">{m.name}</span>
          {m.pkField && (
            <span className="st-mono shrink-0 rounded-[5px] bg-[var(--st-warn-bg)] px-2 py-0.5 text-[11px] text-[var(--st-pk)]">
              PK · {m.pkField}
            </span>
          )}
          {m.hasCompositeId && (
            <span className="shrink-0 rounded-[5px] bg-[var(--st-danger-bg)] px-2 py-0.5 text-[11px] text-[var(--st-danger)]">
              composite key — edit via SQL console
            </span>
          )}
          <span className="flex-1" />
          <span className="shrink-0 text-[11.5px] text-[var(--st-fg-muted)]">{scalarFields.length} columns</span>
          <StudioTooltip label={`Edit ${m.name} table structure`}>
            <button
              onClick={() => setEditingStructure(true)}
              className="ml-1 h-[28px] shrink-0 cursor-pointer whitespace-nowrap rounded-[7px] border border-[var(--st-border)] px-3 text-[12px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
            >
              Edit structure
            </button>
          </StudioTooltip>
        </div>
        <div className="grid grid-cols-[1.4fr_1.1fr_1.6fr] border-b border-[var(--st-border)] bg-[var(--st-bar-solid)] px-4 py-[9px] text-[10.5px] font-bold tracking-[0.05em] text-[var(--st-fg-faint)]">
          <span>FIELD</span>
          <span>TYPE</span>
          <span>FLAGS</span>
        </div>
        {scalarFields.map((f) => (
          <div
            key={f.name}
            className="grid grid-cols-[1.4fr_1.1fr_1.6fr] items-center border-b border-[var(--st-border)] px-4 py-2.5 last:border-b-0"
          >
            <span
              className={cn(
                "st-mono text-[12.5px]",
                f.isId ? "font-bold text-[var(--st-pk)]" : fkColumns.has(f.name) ? "text-[var(--st-fk)]" : "text-[var(--st-fg)]",
              )}
            >
              {f.name}
            </span>
            <span className={cn("st-mono text-xs", f.enumName ? "text-[var(--st-accent)]" : "text-[var(--st-type)]")}>
              {typeLabel(f)}
            </span>
            <span className="flex flex-wrap gap-1.5">
              {f.isId && <Flag tone="pk">PK</Flag>}
              {f.isUnique && <Flag tone="unique">unique</Flag>}
              {fkColumns.has(f.name) && <Flag tone="fk">FK → {fkColumns.get(f.name)}</Flag>}
              {f.isRequired && !f.isId && <Flag tone="required">required</Flag>}
              {!f.isRequired && <Flag tone="nullable">nullable</Flag>}
            </span>
          </div>
        ))}
      </div>

      {fks.length > 0 && (
        <div className="overflow-hidden rounded-[11px] border border-[var(--st-border)]">
          <div className="border-b border-[var(--st-border)] bg-[var(--st-bar)] px-4 py-3 text-[11px] font-bold tracking-[0.05em] text-[var(--st-fg-muted)]">
            FOREIGN KEYS
          </div>
          {fks.map(([col, target]) => (
            <div
              key={col}
              className="st-mono flex items-center gap-2.5 border-b border-[var(--st-border)] px-4 py-[11px] text-[12.5px] last:border-b-0"
            >
              <span className="text-[var(--st-fk)]">{col}</span>
              <span className="text-[var(--st-fg-faint)]">→</span>
              <StudioTooltip label={`Open the ${target} table`}>
                <button onClick={() => openTable(target)} className="cursor-pointer text-[var(--st-accent)] hover:underline">
                  {target} →
                </button>
              </StudioTooltip>
            </div>
          ))}
        </div>
      )}
      <SchemaDesigner
        mode="alter"
        open={editingStructure}
        model={m}
        onClose={() => setEditingStructure(false)}
        onDone={(targetName, action) => {
          if (action === "dropTable") {
            closeTableTabs(modelName);
            return;
          }
          if (action === "renameTable" && targetName !== modelName) {
            replaceTableName(modelName, targetName);
            openTable(targetName);
          }
        }}
      />
    </div>
  );
}
