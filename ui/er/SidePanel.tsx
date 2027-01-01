"use client";

import type { ReactNode } from "react";
import { StudioTooltip } from "../shared/ui";
import { XIcon } from "../shared/icons";
import { cn } from "../shared/cn";
import { typeLabel } from "../shared/schema";
import { useStudio } from "../state/store";
import type { Link, SchemaModel } from "./types";
import { pkColumnsOf, scalarFields } from "./modelFields";
import { createTableSql } from "./sql";

function relationshipSummary(link: Link): string {
  const column = link.toColumn ? `.${link.toColumn}` : "";
  return `${link.from} -> ${link.to}${column} (${link.cardinality})`;
}

export function SidePanel({
  model,
  links,
  modelByName,
  collapsed,
  onCollapse,
  onClearSelection,
  onOpenData,
  onFocusTable,
}: {
  model: SchemaModel;
  links: Link[];
  modelByName: Map<string, SchemaModel>;
  collapsed: boolean;
  onCollapse: () => void;
  onClearSelection: () => void;
  onOpenData: () => void;
  onFocusTable: (table: string) => void;
}) {
  const outgoing = links.filter((l) => l.to === model.name);
  const incoming = links.filter((l) => l.from === model.name);
  const engine = useStudio((s) => s.engine);
  const uniqueFields = scalarFields(model).filter((f) => f.isUnique && !f.isId);
  const width = collapsed ? 42 : 328;

  return (
    <aside className="min-h-0 shrink-0 overflow-hidden border-l border-[var(--st-border)] bg-[var(--st-sidebar)] transition-[width] duration-200" style={{ width }}>
      {collapsed ? (
        <button onClick={onCollapse} className="h-full w-full cursor-pointer text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]" aria-label="Expand table details">
          ‹
        </button>
      ) : (
        <div className="flex h-full min-h-0 flex-col">
          <div className="flex h-[47px] shrink-0 items-center gap-2 border-b border-[var(--st-border)] px-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-[720] text-[var(--st-fg)]">{model.name}</div>
              <div className="text-[11px] text-[var(--st-fg-faint)]">{scalarFields(model).length} columns</div>
            </div>
            <button onClick={onOpenData} className="h-[28px] cursor-pointer rounded-[7px] bg-[var(--st-accent)] px-2.5 text-xs font-semibold text-white">Open Data</button>
            <StudioTooltip label="Close table details">
              <button onClick={onClearSelection} className="inline-flex h-[28px] w-[28px] cursor-pointer items-center justify-center rounded-[7px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]" aria-label="Close table details">
                <XIcon size={13} />
              </button>
            </StudioTooltip>
            <button onClick={onCollapse} className="h-[28px] w-[28px] cursor-pointer rounded-[7px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]" aria-label="Collapse table details">›</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
            <InfoBlock title="Description">
              <p className="text-[12px] leading-5 text-[var(--st-fg-muted)]">
                {model.dbOnly ? "Database-only table discovered from the live schema." : "Prisma model available in the studio schema."}
              </p>
            </InfoBlock>
            <InfoBlock title="Primary Keys">
              <MonoLine>{pkColumnsOf(model).join(", ") || "None"}</MonoLine>
            </InfoBlock>
            <InfoBlock title="Columns">
              {scalarFields(model).map((f) => (
                <div key={f.name} className="flex items-center gap-2 border-b border-[var(--st-border)] py-1.5 last:border-b-0">
                  <span className={cn("st-mono w-[26px] text-[9px] font-bold", f.isId ? "text-[var(--st-pk)]" : outgoing.some((l) => l.toColumn === f.name) ? "text-[var(--st-fk)]" : "text-[var(--st-fg-faint)]")}>
                    {f.isId ? "PK" : outgoing.some((l) => l.toColumn === f.name) ? "FK" : ""}
                  </span>
                  <span className="st-mono min-w-0 flex-1 truncate text-[11.5px] text-[var(--st-fg)]">{f.name}</span>
                  <span className="st-mono text-[10.5px] text-[var(--st-type)]">{typeLabel(f)}</span>
                </div>
              ))}
            </InfoBlock>
            <InfoBlock title="Foreign Keys">
              {outgoing.length ? outgoing.map((l) => <RelationButton key={l.id} label={relationshipSummary(l)} onClick={() => onFocusTable(l.from)} />) : <EmptyLine />}
            </InfoBlock>
            <InfoBlock title="Indexes">
              {uniqueFields.length || model.uniqueFieldSets?.length ? (
                <>
                  {uniqueFields.map((f) => <MonoLine key={f.name}>UNIQUE ({f.name})</MonoLine>)}
                  {(model.uniqueFieldSets ?? []).map((set) => <MonoLine key={set.join("_")}>UNIQUE ({set.join(", ")})</MonoLine>)}
                </>
              ) : (
                <EmptyLine />
              )}
            </InfoBlock>
            <InfoBlock title="Incoming Relations">
              {incoming.length ? incoming.map((l) => <RelationButton key={l.id} label={relationshipSummary(l)} onClick={() => onFocusTable(l.to)} />) : <EmptyLine />}
            </InfoBlock>
            <InfoBlock title="Outgoing Relations">
              {outgoing.length ? outgoing.map((l) => <RelationButton key={l.id} label={relationshipSummary(l)} onClick={() => onFocusTable(l.from)} />) : <EmptyLine />}
            </InfoBlock>
            <InfoBlock title="Estimated Row Count">
              <MonoLine>Not available</MonoLine>
            </InfoBlock>
            <InfoBlock title="Statistics">
              <MonoLine>{incoming.length + outgoing.length} direct relationships</MonoLine>
            </InfoBlock>
            <InfoBlock title="DDL / CREATE TABLE">
              <pre className="st-mono max-h-[260px] overflow-auto whitespace-pre-wrap rounded-[7px] border border-[var(--st-border)] bg-[var(--st-input-bg)] p-2 text-[10.5px] leading-4 text-[var(--st-fg)]">
                {createTableSql(model, modelByName, engine)}
              </pre>
            </InfoBlock>
          </div>
        </div>
      )}
    </aside>
  );
}

function InfoBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      <div className="mb-1.5 text-[10px] font-bold uppercase tracking-[0.06em] text-[var(--st-fg-faint)]">{title}</div>
      {children}
    </section>
  );
}

function MonoLine({ children }: { children: ReactNode }) {
  return <div className="st-mono rounded-[6px] bg-[var(--st-neutral-bg)] px-2 py-1.5 text-[11px] text-[var(--st-fg-muted)]">{children}</div>;
}

function EmptyLine() {
  return <div className="text-[12px] text-[var(--st-fg-faint)]">None</div>;
}

function RelationButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="st-mono mb-1 block w-full cursor-pointer rounded-[6px] bg-[var(--st-neutral-bg)] px-2 py-1.5 text-left text-[10.5px] text-[var(--st-fg-muted)] hover:bg-[var(--st-accent-soft)] hover:text-[var(--st-fg)]">
      {label}
    </button>
  );
}
