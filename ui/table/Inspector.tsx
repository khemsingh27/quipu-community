"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { useStudio } from "../state/store";
import { booleanOf } from "../shared/cells";
import { XIcon } from "../shared/icons";
import { isEscapeFor } from "../shared/keys";
import { fkColumnsOf, isTimeColumn, typeLabel, type SchemaField } from "../shared/schema";
import { StudioError, StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";
import { fieldText } from "./fieldText";

// Row inspector — the 384px panel docked to the grid's right edge, exactly
// as in the reference design: NEW/EDIT badge, monospace pk subtitle, per
// field a type tag (and an FK jump button that opens the referenced table),
// enum/boolean selects, read-only fields grayed, Discard/Save footer.
// Escape and the X close it through onClose, which asks first when something
// was changed; the Discard button says what it does, so it doesn't ask.

const MONO_FIELDS = new Set(["id", "token", "tokenHash", "passwordHash", "gstin", "sessionToken", "number"]);

export function Inspector({
  modelName,
  mode,
  pkField,
  fields,
  initial,
  onSave,
  onClose,
  onDiscard,
  dirtyRef,
  saving,
  error,
}: {
  modelName: string;
  mode: "new" | "edit";
  pkField: string | null;
  fields: SchemaField[];
  initial: Record<string, unknown>;
  onSave: (values: Record<string, unknown>) => void;
  onClose: () => void;
  onDiscard: () => void;
  /** Kept true while the form holds changes that are not saved yet. */
  dirtyRef: RefObject<boolean>;
  saving: boolean;
  error: string | null;
}) {
  const openTable = useStudio((s) => s.openTable);
  const engine = useStudio((s) => s.engine);
  const rootRef = useRef<HTMLDivElement>(null);
  const isNew = mode === "new";
  const displayFields = fields.filter((f) => !f.isRelation && !f.isList);
  const fkTargets = fkColumnsOf(fields);

  // On a new row these start on "(default)". Left there, the column is not
  // sent, so the database fills it in.
  const offersDefault = (f: SchemaField) => isNew && f.hasDefaultValue;

  // What the form opened with, kept so a save can tell which fields changed.
  const [startValues] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const f of displayFields) {
      const v = initial[f.name];
      if (f.kind === "Boolean" && !f.isArray && v !== null && v !== undefined) {
        // MySQL and SQLite store 1/0, which matches neither option in the select.
        out[f.name] = booleanOf(v) === false ? "false" : "true";
      } else if (v !== null && v !== undefined) {
        out[f.name] = fieldText(f, v, engine);
      } else if (isNew && f.isId && f.hasDefaultValue) {
        // The prototype seeds a fresh draft's id with "(auto)".
        out[f.name] = "(auto)";
      } else if (offersDefault(f)) {
        out[f.name] = "";
      } else if (f.kind === "Boolean" && !f.isArray) {
        // Nothing chosen yet, or a stored NULL.
        out[f.name] = f.isRequired ? "false" : "";
      } else if (f.enumName && !f.isArray && f.isRequired && f.enumValues?.length) {
        // No empty <option> is rendered for a required enum, so state must
        // start on a real option or an untouched dropdown would submit "".
        out[f.name] = f.enumValues[0];
      } else {
        out[f.name] = "";
      }
    }
    return out;
  });
  const [values, setValues] = useState(startValues);

  // ?? "": a column added while the form is open has no value in it yet.
  const textOf = (name: string) => values[name] ?? "";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isEscapeFor(rootRef.current, e)) return;
      e.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const dirty = displayFields.some((f) => textOf(f.name) !== (startValues[f.name] ?? ""));
  useEffect(() => {
    dirtyRef.current = dirty;
    return () => {
      dirtyRef.current = false;
    };
  }, [dirty, dirtyRef]);

  const set = (name: string, v: string) => setValues((s) => ({ ...s, [name]: v }));

  // !f.editable (a real computed/generated DB column) is never writable, in
  // either mode. A pk with a default (identity/serial, a DB-side DEFAULT
  // expression, or an ORM-level default like Prisma's cuid()) additionally
  // locks on insert only — leaving it out lets the database (or this tool's
  // own id generator, for the ORM-default case) fill it in, matching the
  // "(auto)" placeholder above. On an *existing* row that's no longer true:
  // the database allows a plain UPDATE of an identity/serial/default pk, so
  // it stays editable there instead of silently discarding the edit.
  const isLocked = (f: SchemaField) => !f.editable || (isNew && f.isId && f.hasDefaultValue);

  const submit = () => {
    const payload: Record<string, unknown> = {};
    for (const f of displayFields) {
      if (isLocked(f)) continue;
      // An edit sends only the changed fields. The form holds text, so sending
      // the rest back could rewrite values nobody touched (NULL as false, '' as NULL).
      if (!isNew && textOf(f.name) === (startValues[f.name] ?? "")) continue;
      if (offersDefault(f) && textOf(f.name) === "") continue;
      payload[f.name] = textOf(f.name);
    }
    onSave(payload);
  };

  const inputBase =
    "h-[34px] w-full rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-[11px] text-[13px] text-[var(--st-fg)] outline-none";

  return (
    // w-[clamp(...)]: keeps today's exact 384px at normal/large widths (the
    // clamp's ceiling) and only actually narrows once the viewport gets
    // tight, down to a still-usable 280px floor — so this panel gives back
    // some space instead of squeezing the grid/canvas next to it into a
    // sliver at laptop widths.
    <div
      ref={rootRef}
      data-escape-scope
      className="flex w-[clamp(280px,32vw,384px)] shrink-0 flex-col border-l border-[var(--st-border-s)] bg-[var(--st-sidebar)]"
    >
      <div className="flex shrink-0 items-center gap-[9px] border-b border-[var(--st-border)] px-3.5 pb-[11px] pt-[13px]">
        <span
          className={cn(
            "shrink-0 rounded-[5px] px-2 py-[3px] text-[10.5px] font-bold tracking-[0.04em]",
            isNew ? "bg-[var(--st-ok-bg)] text-[var(--st-ok)]" : "bg-[var(--st-accent-soft)] text-[var(--st-accent)]",
          )}
        >
          {isNew ? "NEW" : "EDIT"}
        </span>
        <span className="min-w-0 truncate text-[13.5px] font-[660] text-[var(--st-fg)]">{modelName}</span>
        <span className="flex-1" />
        <StudioTooltip label="Close the row inspector">
          <button
            onClick={onClose}
            aria-label="Close inspector"
            className="inline-flex h-[26px] w-[26px] cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
          >
            <XIcon />
          </button>
        </StudioTooltip>
      </div>
      <div className="st-mono shrink-0 overflow-hidden text-ellipsis whitespace-nowrap border-b border-[var(--st-border)] px-3.5 py-2 text-[11.5px] text-[var(--st-fg-muted)]">
        {isNew ? `Inserting into ${modelName}` : `${pkField ?? "row"} = ${pkField ? String(initial[pkField] ?? "") : ""}`}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-3.5 pt-1.5">
        {displayFields.map((f) => {
          const fkTarget = fkTargets.get(f.name);
          const mono = MONO_FIELDS.has(f.name) || f.isId || Boolean(fkTarget);
          const locked = isLocked(f);
          const value = textOf(f.name);
          // An <input> drops line breaks as soon as you type in it, so such text gets a textarea.
          const multiline = f.kind === "String" && !f.isArray && /[\r\n]/.test(startValues[f.name] ?? "");
          const defaultHint = offersDefault(f) ? "(default)" : undefined;
          return (
            <div key={f.name} className="pb-[3px] pt-[11px]">
              <div className="mb-1.5 flex items-center gap-[7px]">
                <span className="text-xs font-semibold text-[var(--st-fg)]">
                  {f.name}
                  {f.isRequired && !f.hasDefaultValue && " *"}
                </span>
                <span className={cn("st-mono text-[10px]", f.enumName ? "text-[var(--st-accent)]" : "text-[var(--st-type)]")}>
                  {typeLabel(f)}
                </span>
                {fkTarget && (
                  <StudioTooltip label={`Open the ${fkTarget} table`} className="ml-auto">
                    <button
                      onClick={() => openTable(fkTarget)}
                      className="inline-flex cursor-pointer items-center gap-[3px] rounded-[5px] bg-[var(--st-accent-soft)] px-[7px] py-0.5 text-[10.5px] text-[var(--st-accent)]"
                    >
                      {fkTarget} →
                    </button>
                  </StudioTooltip>
                )}
              </div>
              {locked ? (
                <input
                  readOnly
                  value={value}
                  title={!f.editable ? `${f.name} is read-only (database-generated)` : `${f.name} is assigned automatically when the row is created`}
                  aria-label={`${f.name} read-only field`}
                  className="st-mono h-[34px] w-full cursor-not-allowed rounded-lg border border-[var(--st-border)] bg-[var(--st-ro-bg)] px-[11px] text-[13px] text-[var(--st-fg-muted)] outline-none"
                />
              ) : f.enumName && !f.isArray ? (
                <select
                  value={value}
                  title={`Choose a ${f.name} value`}
                  aria-label={`${f.name} enum field`}
                  onChange={(e) => set(f.name, e.target.value)}
                  className={cn(inputBase, "px-2.5")}
                >
                  {offersDefault(f) ? <option value="">(default)</option> : !f.isRequired && <option value="">—</option>}
                  {(f.enumValues ?? []).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              ) : f.kind === "Boolean" && !f.isArray ? (
                <select
                  value={value}
                  title={`Choose true or false for ${f.name}`}
                  aria-label={`${f.name} boolean field`}
                  onChange={(e) => set(f.name, e.target.value)}
                  className={cn(inputBase, "px-2.5")}
                >
                  {offersDefault(f) ? <option value="">(default)</option> : !f.isRequired && <option value="">—</option>}
                  <option value="false">false</option>
                  <option value="true">true</option>
                </select>
              ) : (f.kind === "Json" && !f.isArray) || multiline ? (
                <textarea
                  value={value}
                  title={multiline ? `Edit ${f.name}` : `Edit JSON for ${f.name}`}
                  aria-label={multiline ? `${f.name} field` : `${f.name} JSON field`}
                  // A textarea gives back \n only; text stored with \r\n keeps it.
                  onChange={(e) => set(f.name, startValues[f.name]?.includes("\r\n") ? e.target.value.replace(/\r?\n/g, "\r\n") : e.target.value)}
                  placeholder={defaultHint}
                  rows={3}
                  className="st-mono w-full rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-[11px] py-2 text-xs text-[var(--st-fg)] outline-none"
                />
              ) : (
                <input
                  type="text"
                  value={value}
                  title={f.kind === "Bytes" ? `Edit ${f.name} (base64-encoded bytes)` : f.isArray ? `Edit ${f.name} (comma-separated ${f.kind.toLowerCase()} values, or a JSON array)` : `Edit ${f.name}`}
                  aria-label={`${f.name} field`}
                  onChange={(e) => set(f.name, e.target.value)}
                  placeholder={
                    defaultHint ??
                    (f.isArray
                      ? `${f.kind.toLowerCase()}, ${f.kind.toLowerCase()}, …`
                      : f.kind === "DateTime"
                        ? isTimeColumn(f)
                          ? "HH:MM or HH:MM:SS"
                          : "YYYY-MM-DD or ISO"
                        : f.kind === "Bytes"
                          ? "base64"
                          : undefined)
                  }
                  className={cn(inputBase, mono && "st-mono")}
                />
              )}
            </div>
          );
        })}
      </div>

      {/* Pinned outside the scrolling field list, directly above the
          footer: inside the list it rendered after the last field, so on
          any table with more columns than fit it sat below the fold and a
          failed Save looked like a silent no-op. */}
      {error && (
        <div className="max-h-[40%] shrink-0 overflow-y-auto border-t border-[var(--st-border)] px-3.5 pt-[11px]" role="alert">
          <StudioError msg={error} />
        </div>
      )}

      <div className="flex shrink-0 gap-[9px] border-t border-[var(--st-border)] px-3.5 py-[11px]">
        <StudioTooltip label="Discard changes and close the inspector" side="top" className="flex-1">
          <button
            onClick={onDiscard}
            disabled={saving}
            className="h-[34px] w-full cursor-pointer rounded-lg border border-[var(--st-input-border)] text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:opacity-50"
          >
            Discard
          </button>
        </StudioTooltip>
        <StudioTooltip label={isNew ? "Insert this row into the table" : "Save changes to this row"} side="top" className="flex-1">
          <button
            onClick={submit}
            disabled={saving}
            className="h-[34px] w-full cursor-pointer rounded-lg bg-[var(--st-accent)] text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:opacity-50"
          >
            {saving ? "Saving…" : isNew ? "Insert" : "Save"}
          </button>
        </StudioTooltip>
      </div>
    </div>
  );
}
