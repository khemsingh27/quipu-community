"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useAnnounceSchemaChange } from "../api/schemaEvents";
import { useStudioFetch } from "../api/transport";
import { CheckIcon, ChevronUpIcon, PlusIcon, TableIcon, TrashIcon, XIcon } from "../shared/icons";
import { useStudio } from "../state/store";
import type { SchemaField, SchemaModel } from "../shared/schema";
import { StudioError, StudioTooltip, useBackdropClose, useEscapeToClose } from "../shared/ui";
import { cn } from "../shared/cn";
import { columnChange, currentTimeDefault, fieldType, newColumn, starterColumns, type ColumnDraft } from "./columnDrafts";

type DesignerMode = "create" | "alter";
type StructureAction = "createTable" | "renameTable" | "addColumn" | "alterColumn" | "dropColumn" | "dropTable";
type WorkspaceView = "columns" | "renameTable" | "addColumn" | "alterColumn" | "dropColumn" | "dropTable";

// The canonical names drivers/dialects/shared.ts's TYPE_ALIASES (and each
// engine's own alias table) translate into real DDL for whichever
// connection is active — pick "uuid" while connected to MySQL and you get
// "char(36)", to SQLite you get "TEXT", matching drivers/dialects/*.ts. A
// name with no entry there (a one-off like "smallserial") passes straight
// through as literal SQL for the engines that understand it. Keep this
// list and those three alias tables in sync when adding a type.
const TYPE_OPTIONS = [
  "text",
  "varchar",
  "char",
  "smallint",
  "integer",
  "bigint",
  "numeric",
  "real",
  "double precision",
  "money",
  "boolean",
  "date",
  "time",
  "timestamp",
  "timestamptz",
  "interval",
  "json",
  "jsonb",
  "uuid",
  "inet",
  "bytea",
];
const IDENTIFIER_HINT = "lowercase_name";

function columnPayload(c: ColumnDraft) {
  return {
    name: c.name.trim(),
    type: c.type.trim(),
    nullable: !c.required,
    primaryKey: c.primaryKey,
    unique: c.unique,
    defaultValue: c.defaultValue.trim() || null,
  };
}

function fieldDefault(f: SchemaField | undefined): string {
  return f?.defaultValue ?? "";
}

function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "accent" | "danger" | "warn" }) {
  return (
    <span
      className={cn(
        "inline-flex h-[22px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold",
        tone === "neutral" && "bg-[var(--st-neutral-bg)] text-[var(--st-fg-muted)]",
        tone === "accent" && "bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
        tone === "danger" && "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
        tone === "warn" && "bg-[var(--st-warn-bg)] text-[var(--st-warn)]",
      )}
    >
      {children}
    </span>
  );
}

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <label className="inline-flex h-[31px] cursor-pointer items-center gap-2 rounded-md border border-[var(--st-border)] px-2.5 text-[11.5px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/**
 * The column-type field: free text (so a length/precision like
 * "varchar(120)" is still typeable) plus a chevron that opens a panel
 * listing every TYPE_OPTIONS entry. This replaces a plain
 * `<input list="studio-column-types">` bound to a shared `<datalist>` —
 * Electron's Chromium renders that native datalist popup essentially
 * unusably here (at most a single suggestion, no visible scrolling), which
 * is what "only seeing one" in the dropdown meant. A fully custom panel
 * has no such quirk: every option in the list always renders.
 */
function TypeCombobox({ value, onChange, className }: { value: string; onChange: (value: string) => void; className: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  return (
    <div ref={rootRef} className="relative min-w-0">
      <input value={value} onChange={(e) => onChange(e.target.value)} className={cn(className, "w-full pr-6")} />
      <button
        type="button"
        aria-label="Choose a column type"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="absolute right-1 top-1/2 flex h-5 w-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-[var(--st-fg-faint)] hover:text-[var(--st-fg)]"
      >
        <span className="inline-flex rotate-180">
          <ChevronUpIcon size={11} />
        </span>
      </button>
      {open && (
        <div className="absolute left-0 top-[calc(100%+4px)] z-50 max-h-56 w-max min-w-full overflow-y-auto rounded-md border border-[var(--st-border)] bg-[var(--st-pal-bg)] py-1 shadow-[var(--st-modal-shadow)]">
          {TYPE_OPTIONS.map((type) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                onChange(type);
                setOpen(false);
              }}
              className={cn(
                "st-mono block w-full whitespace-nowrap px-2.5 py-1 text-left text-[12px] hover:bg-[var(--st-row-hover)]",
                type === value ? "text-[var(--st-accent)]" : "text-[var(--st-fg)]",
              )}
            >
              {type}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ColumnDraftRow({
  column,
  removable,
  onPatch,
  onRemove,
}: {
  column: ColumnDraft;
  removable: boolean;
  onPatch: (patch: Partial<ColumnDraft>) => void;
  onRemove: () => void;
}) {
  const engine = useStudio((s) => s.engine);
  const textInput =
    "st-mono h-[31px] min-w-0 rounded-md border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-2 text-[12px] text-[var(--st-fg)] outline-none";
  return (
    <div className="grid grid-cols-[minmax(140px,1.1fr)_128px_82px_98px_86px_minmax(130px,1fr)_34px] items-center gap-2 border-b border-[var(--st-border)] px-3 py-2 last:border-b-0">
      <input value={column.name} onChange={(e) => onPatch({ name: e.target.value })} placeholder={IDENTIFIER_HINT} className={textInput} />
      <TypeCombobox value={column.type} onChange={(type) => onPatch({ type })} className={textInput} />
      <Toggle checked={column.primaryKey} onChange={(checked) => onPatch({ primaryKey: checked, required: checked ? true : column.required })} label="PK" />
      <Toggle checked={column.required} onChange={(checked) => onPatch({ required: checked })} label="Not null" />
      <Toggle checked={column.unique} onChange={(checked) => onPatch({ unique: checked })} label="Unique" />
      <input value={column.defaultValue} onChange={(e) => onPatch({ defaultValue: e.target.value })} placeholder={currentTimeDefault(engine)} className={textInput} />
      <StudioTooltip label="Remove column" side="left">
        <button
          onClick={onRemove}
          disabled={!removable}
          className="inline-flex h-[29px] w-[29px] cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)] disabled:cursor-default disabled:opacity-35"
          aria-label="Remove column"
        >
          <XIcon />
        </button>
      </StudioTooltip>
    </div>
  );
}

function ColumnBuilder({
  columns,
  onChange,
  minRows = 1,
}: {
  columns: ColumnDraft[];
  onChange: (columns: ColumnDraft[]) => void;
  minRows?: number;
}) {
  const patch = (id: string, patchValue: Partial<ColumnDraft>) =>
    onChange(columns.map((column) => (column.id === id ? { ...column, ...patchValue } : column)));
  return (
    // overflow-x-auto (not overflow-hidden): this grid's columns have a
    // combined content-width floor (~746px) that can exceed the space left
    // once the "alter table" nav aside is also present at laptop widths —
    // overflow-hidden was silently clipping the Default-value input and
    // the remove-column button with no way to reach them. Same fallback
    // ui/table/StudioGrid.tsx already uses for its own columns.
    <div className="overflow-x-auto rounded-lg border border-[var(--st-border)]">
      <div className="grid grid-cols-[minmax(140px,1.1fr)_128px_82px_98px_86px_minmax(130px,1fr)_34px] items-center gap-2 border-b border-[var(--st-border)] bg-[var(--st-bar-solid)] px-3 py-2 text-[10px] font-bold uppercase text-[var(--st-fg-faint)]">
        <span>Name</span>
        <span>Type</span>
        <span>PK</span>
        <span>Required</span>
        <span>Unique</span>
        <span>Default</span>
        <span />
      </div>
      {columns.map((column) => (
        <ColumnDraftRow
          key={column.id}
          column={column}
          removable={columns.length > minRows}
          onPatch={(patchValue) => patch(column.id, patchValue)}
          onRemove={() => onChange(columns.length <= minRows ? columns : columns.filter((item) => item.id !== column.id))}
        />
      ))}
    </div>
  );
}

function FieldTable({
  fields,
  selected,
  onSelect,
  onEdit,
  onDrop,
}: {
  fields: SchemaField[];
  selected: string;
  onSelect: (name: string) => void;
  onEdit: (name: string) => void;
  onDrop: (name: string) => void;
}) {
  return (
    <div className="overflow-hidden rounded-lg border border-[var(--st-border)]">
      <div className="grid grid-cols-[minmax(150px,1.2fr)_140px_1fr_120px] border-b border-[var(--st-border)] bg-[var(--st-bar-solid)] px-3 py-2 text-[10px] font-bold uppercase text-[var(--st-fg-faint)]">
        <span>Column</span>
        <span>Type</span>
        <span>Flags</span>
        <span className="text-right">Actions</span>
      </div>
      {fields.map((field) => (
        <div
          key={field.name}
          onClick={() => onSelect(field.name)}
          className={cn(
            "grid cursor-pointer grid-cols-[minmax(150px,1.2fr)_140px_1fr_120px] items-center border-b border-[var(--st-border)] px-3 py-2.5 text-[12px] last:border-b-0 hover:bg-[var(--st-row-hover)]",
            selected === field.name && "bg-[var(--st-sel)]",
          )}
        >
          <span className={cn("st-mono min-w-0 truncate", field.isId ? "font-bold text-[var(--st-pk)]" : "text-[var(--st-fg)]")}>{field.name}</span>
          <span className="st-mono min-w-0 truncate text-[var(--st-type)]">{fieldType(field)}</span>
          <span className="flex min-w-0 flex-wrap gap-1.5">
            {field.isId && <Pill tone="warn">PK</Pill>}
            {field.isUnique && <Pill tone="accent">unique</Pill>}
            {field.isRequired && !field.isId && <Pill>not null</Pill>}
            {!field.isRequired && <Pill>nullable</Pill>}
            {field.hasDefaultValue && <Pill>default</Pill>}
          </span>
          <span className="flex justify-end gap-1.5">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit(field.name);
              }}
              className="h-[26px] cursor-pointer rounded-md border border-[var(--st-border)] px-2 text-[11px] text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
            >
              Edit
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDrop(field.name);
              }}
              className="inline-flex h-[26px] w-[28px] cursor-pointer items-center justify-center rounded-md border border-[var(--st-border)] text-[var(--st-danger)] hover:bg-[var(--st-danger-bg)]"
              aria-label={`Drop ${field.name}`}
            >
              <TrashIcon size={13} />
            </button>
          </span>
        </div>
      ))}
    </div>
  );
}

export function SchemaDesigner({
  mode,
  open,
  model,
  initialView,
  onClose,
  onDone,
}: {
  mode: DesignerMode;
  open: boolean;
  model?: SchemaModel | null;
  initialView?: "columns" | "renameTable" | "dropTable";
  onClose: () => void;
  onDone?: (targetName: string, action?: StructureAction) => void;
}) {
  const studioFetch = useStudioFetch();
  const announceSchemaChange = useAnnounceSchemaChange();
  const showToast = useStudio((s) => s.showToast);
  const engine = useStudio((s) => s.engine);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tableName, setTableName] = useState("");
  const [columns, setColumns] = useState<ColumnDraft[]>(() => starterColumns(engine));
  const scalarFields = useMemo(() => model?.fields.filter((field) => !field.isRelation && !field.isList) ?? [], [model]);
  const [view, setView] = useState<WorkspaceView>("columns");
  const [selectedColumn, setSelectedColumn] = useState("");
  const selectedField = scalarFields.find((field) => field.name === selectedColumn) ?? scalarFields[0];
  const [newTableName, setNewTableName] = useState("");
  const [singleColumn, setSingleColumn] = useState<ColumnDraft[]>(() => [newColumn()]);
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState("");
  const [editRequired, setEditRequired] = useState(false);
  const [editDefault, setEditDefault] = useState("");
  const [changeDefault, setChangeDefault] = useState(false);
  const [dropCascade, setDropCascade] = useState(false);
  const [deleteCascade, setDeleteCascade] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const backdrop = useBackdropClose(() => {
    if (!busy) onClose();
  });
  // Escape stops here: it would throw away a half-designed table, and must not reach the panels behind the dialog either.
  useEscapeToClose(open, rootRef, () => undefined);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    if (mode === "create") {
      setTableName("");
      setColumns(starterColumns(engine));
      return;
    }
    setView(initialView ?? "columns");
    setNewTableName(model?.name ?? "");
    setSelectedColumn(scalarFields[0]?.name ?? "");
    setSingleColumn([newColumn()]);
    setDropCascade(false);
    setDeleteCascade(false);
    setDeleteConfirm("");
  }, [engine, initialView, mode, model?.name, open, scalarFields]);

  useEffect(() => {
    if (!selectedField) return;
    setEditName(selectedField.name);
    setEditType(fieldType(selectedField));
    setEditRequired(Boolean(selectedField.isRequired));
    setEditDefault(fieldDefault(selectedField));
    setChangeDefault(false);
  }, [selectedField]);

  if (!open) return null;

  const runMutation = async (payload: Record<string, unknown>, successAction: StructureAction) => {
    setBusy(true);
    setError(null);
    try {
      const res = await studioFetch("/structure", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!data?.success) {
        setError(data?.message ?? "Structure update failed");
        return;
      }
      const targetName = String(data.targetName ?? tableName);
      announceSchemaChange(targetName);
      showToast(successAction === "createTable" ? `Created ${targetName}` : successAction === "dropTable" ? `Deleted ${targetName}` : `Updated ${targetName}`);
      onDone?.(targetName, successAction);
      if (successAction === "createTable" || successAction === "renameTable" || successAction === "dropTable") onClose();
      if (successAction === "addColumn") {
        setView("columns");
        setSingleColumn([newColumn()]);
      }
      if (successAction === "alterColumn" || successAction === "dropColumn") setView("columns");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCreate = () => runMutation({ action: "createTable", tableName, columns: columns.map(columnPayload) }, "createTable");
  const submitRename = () => runMutation({ action: "renameTable", tableName: model?.name, newTableName }, "renameTable");
  const submitAddColumn = () => runMutation({ action: "addColumn", tableName: model?.name, column: columnPayload(singleColumn[0]) }, "addColumn");
  const submitEditColumn = () => {
    if (!selectedField) return;
    const change = columnChange(selectedField, {
      name: editName,
      type: editType,
      required: editRequired,
      defaultValue: changeDefault ? editDefault : undefined,
    });
    if (Object.keys(change).length === 0) {
      showToast("No changes to save");
      setView("columns");
      return;
    }
    void runMutation({ action: "alterColumn", tableName: model?.name, columnName: selectedField.name, ...change }, "alterColumn");
  };
  const submitDropColumn = () =>
    runMutation({ action: "dropColumn", tableName: model?.name, columnName: selectedField?.name, cascade: dropCascade }, "dropColumn");
  const submitDropTable = () => runMutation({ action: "dropTable", tableName: model?.name, cascade: deleteCascade }, "dropTable");

  const input =
    "h-[34px] rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-3 text-[13px] text-[var(--st-fg)] outline-none";
  const navButton =
    "flex h-[32px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]";
  const primaryButton =
    "inline-flex h-[34px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-50";
  const secondaryButton =
    "h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:cursor-default disabled:opacity-50";

  const canDeleteTable = Boolean(model?.name && deleteConfirm === model.name);

  return (
    <div ref={rootRef} className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-[6vh] backdrop-blur-[2px]" {...backdrop}>
      <div
        role="dialog"
        aria-label={mode === "create" ? "Create table" : "Edit table structure"}
        className="flex max-h-[88vh] w-[980px] max-w-[96vw] flex-col overflow-hidden rounded-[12px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] shadow-[var(--st-modal-shadow)]"
      >
        <div className="flex h-[54px] shrink-0 items-center gap-3 border-b border-[var(--st-border)] px-4">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--st-accent-soft)] text-[var(--st-accent)]">
            <TableIcon size={16} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-[680] text-[var(--st-fg)]">{mode === "create" ? "Create table" : model?.name}</h2>
            <div className="mt-0.5 flex gap-1.5">
              {mode === "alter" && <Pill>{scalarFields.length} columns</Pill>}
              {mode === "alter" && model?.dbOnly && <Pill tone="accent">database table</Pill>}
              {mode === "create" && engine !== "mysql" && engine !== "sqlite" && <Pill tone="accent">public schema</Pill>}
            </div>
          </div>
          <span className="flex-1" />
          <StudioTooltip label="Close">
            <button onClick={onClose} aria-label="Close" className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]">
              <XIcon />
            </button>
          </StudioTooltip>
        </div>

        {mode === "create" ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            <div className="mb-4 grid grid-cols-[260px_1fr] gap-4">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                Table name
                <input value={tableName} onChange={(e) => setTableName(e.target.value)} placeholder="new_table" className={cn(input, "st-mono")} />
              </label>
              <div className="rounded-lg border border-[var(--st-border)] bg-[var(--st-bar)] px-3 py-2">
                <div className="mb-1 text-[10px] font-bold uppercase text-[var(--st-fg-faint)]">SQL preview</div>
                <p className="st-mono truncate text-[12px] text-[var(--st-fg-muted)]">
                  CREATE TABLE {tableName || "new_table"} ({columns.length} columns)
                </p>
              </div>
            </div>
            <div className="mb-2 flex items-center">
              <span className="text-[11px] font-bold uppercase text-[var(--st-fg-faint)]">Columns</span>
              <span className="flex-1" />
              <button
                onClick={() => setColumns((items) => [...items, newColumn()])}
                className="inline-flex h-[30px] cursor-pointer items-center gap-2 rounded-lg border border-[var(--st-border)] px-3 text-xs text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
              >
                <PlusIcon size={14} />
                <span>Add column</span>
              </button>
            </div>
            <ColumnBuilder columns={columns} onChange={setColumns} />
            {error && <div className="mt-4"><StudioError msg={error} /></div>}
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[214px_1fr]">
            <aside className="border-r border-[var(--st-border)] bg-[var(--st-sidebar)] p-2.5">
              <button onClick={() => setView("columns")} className={cn(navButton, view === "columns" && "bg-[var(--st-accent-soft)] text-[var(--st-fg)]")}>
                <TableIcon size={14} />
                <span>Columns</span>
              </button>
              <button onClick={() => setView("addColumn")} className={cn(navButton, view === "addColumn" && "bg-[var(--st-accent-soft)] text-[var(--st-fg)]")}>
                <PlusIcon size={14} />
                <span>Add column</span>
              </button>
              <button onClick={() => setView("renameTable")} className={cn(navButton, view === "renameTable" && "bg-[var(--st-accent-soft)] text-[var(--st-fg)]")}>
                <CheckIcon size={14} />
                <span>Rename table</span>
              </button>
              <div className="my-2 h-px bg-[var(--st-border)]" />
              <button onClick={() => setView("dropTable")} className={cn(navButton, "text-[var(--st-danger)] hover:bg-[var(--st-danger-bg)] hover:text-[var(--st-danger)]", view === "dropTable" && "bg-[var(--st-danger-bg)] text-[var(--st-danger)]")}>
                <TrashIcon size={14} />
                <span>Delete table</span>
              </button>
            </aside>

            <main className="min-h-0 overflow-y-auto px-5 py-4">
              {view === "columns" && (
                <>
                  <div className="mb-3 flex items-center gap-2">
                    <span className="text-[11px] font-bold uppercase text-[var(--st-fg-faint)]">Columns</span>
                    <span className="flex-1" />
                    <button onClick={() => setView("addColumn")} className="inline-flex h-[30px] cursor-pointer items-center gap-2 rounded-lg bg-[var(--st-accent)] px-3 text-xs font-semibold text-white hover:brightness-[1.08]">
                      <PlusIcon size={14} />
                      <span>Add column</span>
                    </button>
                  </div>
                  <FieldTable
                    fields={scalarFields}
                    selected={selectedField?.name ?? ""}
                    onSelect={setSelectedColumn}
                    onEdit={(name) => {
                      setSelectedColumn(name);
                      setView("alterColumn");
                    }}
                    onDrop={(name) => {
                      setSelectedColumn(name);
                      setView("dropColumn");
                    }}
                  />
                </>
              )}

              {view === "renameTable" && (
                <div className="max-w-[420px]">
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                    Table name
                    <input value={newTableName} onChange={(e) => setNewTableName(e.target.value)} className={cn(input, "st-mono")} />
                  </label>
                  <button onClick={submitRename} disabled={busy || !newTableName.trim()} className={cn(primaryButton, "mt-4")}>
                    Save name
                  </button>
                </div>
              )}

              {view === "addColumn" && (
                <>
                  <div className="mb-3 text-[11px] font-bold uppercase text-[var(--st-fg-faint)]">New column</div>
                  <ColumnBuilder columns={singleColumn} onChange={setSingleColumn} />
                  <button onClick={submitAddColumn} disabled={busy} className={cn(primaryButton, "mt-4")}>
                    Add column
                  </button>
                </>
              )}

              {view === "alterColumn" && selectedField && (
                <div className="max-w-[620px]">
                  <div className="mb-3 flex items-center gap-2">
                    <span className="st-mono text-sm font-semibold text-[var(--st-fg)]">{selectedField.name}</span>
                    <Pill>{fieldType(selectedField)}</Pill>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                      Name
                      <input value={editName} onChange={(e) => setEditName(e.target.value)} className={cn(input, "st-mono")} />
                    </label>
                    <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                      Type
                      <TypeCombobox value={editType} onChange={setEditType} className={cn(input, "st-mono")} />
                    </label>
                    <Toggle checked={editRequired} onChange={setEditRequired} label="Not null" />
                    <Toggle checked={changeDefault} onChange={setChangeDefault} label="Change default" />
                    <input value={editDefault} onChange={(e) => setEditDefault(e.target.value)} disabled={!changeDefault} placeholder={currentTimeDefault(engine)} className={cn(input, "st-mono col-span-2 disabled:cursor-not-allowed disabled:opacity-45")} />
                  </div>
                  <button onClick={submitEditColumn} disabled={busy} className={cn(primaryButton, "mt-4")}>
                    Save column
                  </button>
                </div>
              )}

              {view === "dropColumn" && selectedField && (
                <div className="max-w-[520px] rounded-lg border border-[var(--st-danger)]/35 bg-[var(--st-danger-bg)] p-4">
                  <div className="mb-3 flex items-center gap-2 text-[var(--st-danger)]">
                    <TrashIcon />
                    <span className="text-sm font-[680]">Drop column</span>
                  </div>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                    Column
                    <select value={selectedField.name} onChange={(e) => setSelectedColumn(e.target.value)} className={cn(input, "st-mono")}>
                      {scalarFields.map((field) => (
                        <option key={field.name} value={field.name}>
                          {field.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mt-3 inline-flex items-center gap-2 text-[12.5px] text-[var(--st-fg-muted)]">
                    <input type="checkbox" checked={dropCascade} onChange={(e) => setDropCascade(e.target.checked)} />
                    Cascade dependent objects
                  </label>
                  <button onClick={submitDropColumn} disabled={busy} className="mt-4 inline-flex h-[34px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--st-danger)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:opacity-50">
                    Drop column
                  </button>
                </div>
              )}

              {view === "dropTable" && (
                <div className="max-w-[560px] rounded-lg border border-[var(--st-danger)]/35 bg-[var(--st-danger-bg)] p-4">
                  <div className="mb-3 flex items-center gap-2 text-[var(--st-danger)]">
                    <TrashIcon />
                    <span className="text-sm font-[680]">Delete table</span>
                  </div>
                  <div className="mb-3 grid grid-cols-2 gap-2">
                    <Pill tone="danger">{model?.name}</Pill>
                    <Pill tone="neutral">{scalarFields.length} columns</Pill>
                  </div>
                  <label className="flex flex-col gap-1.5 text-xs font-semibold text-[var(--st-fg)]">
                    Confirm table name
                    <input value={deleteConfirm} onChange={(e) => setDeleteConfirm(e.target.value)} placeholder={model?.name} className={cn(input, "st-mono")} />
                  </label>
                  <label className="mt-3 inline-flex items-center gap-2 text-[12.5px] text-[var(--st-fg-muted)]">
                    <input type="checkbox" checked={deleteCascade} onChange={(e) => setDeleteCascade(e.target.checked)} />
                    Cascade dependent objects
                  </label>
                  <button
                    onClick={submitDropTable}
                    disabled={busy || !canDeleteTable}
                    className="mt-4 inline-flex h-[34px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[var(--st-danger)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-45"
                  >
                    Delete table
                  </button>
                </div>
              )}

              {error && <div className="mt-4"><StudioError msg={error} /></div>}
            </main>
          </div>
        )}

        {mode === "create" && (
          <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--st-border)] px-5 py-3">
            <button onClick={onClose} disabled={busy} className={secondaryButton}>
              Cancel
            </button>
            <button onClick={submitCreate} disabled={busy || !tableName.trim()} className={primaryButton}>
              {busy ? "Working..." : "Create table"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
