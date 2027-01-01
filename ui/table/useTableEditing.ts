"use client";

import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

// The row Inspector's state for a table tab (the row open in it, the form
// error and the busy flag, which bulk delete in TableView.tsx also sets)
// and the save handler that writes the row.

/** The row open in the Inspector. `row` is null for a new row. */
export interface EditingRow {
  row: Record<string, unknown> | null;
}

export function useTableEditing() {
  const [editing, setEditing] = useState<EditingRow | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // What is open right now, for a save that finishes after the user moved on.
  const editingRef = useRef(editing);
  editingRef.current = editing;
  return { editing, setEditing, editingRef, formError, setFormError, busy, setBusy };
}

/** What doSave reads from TableView, passed as one object so the function body keeps its names. */
interface SaveContext {
  modelName: string;
  /** model.pkField: the single-column primary key, or null for a keyless or composite-key table. */
  pk: string | null;
  editing: EditingRow | null;
  editingRef: RefObject<EditingRow | null>;
  studioFetch: (path: string, init?: RequestInit) => Promise<Response>;
  showToast: (text: string) => void;
  changeRowCount: (table: string, by: number) => void;
  rowsApi: { refetch: (opts?: { silent?: boolean }) => Promise<void> };
  setBusy: Dispatch<SetStateAction<boolean>>;
  setFormError: Dispatch<SetStateAction<string | null>>;
  setEditing: Dispatch<SetStateAction<EditingRow | null>>;
}

// Builds the Inspector's onSave. TableView calls this on every render, after
// its schema loading/error early returns, where model.pkField is known.
export function createSaveHandler({
  modelName,
  pk,
  editing,
  editingRef,
  studioFetch,
  showToast,
  changeRowCount,
  rowsApi,
  setBusy,
  setFormError,
  setEditing,
}: SaveContext) {
  const doSave = async (values: Record<string, unknown>) => {
    setFormError(null);
    const isEdit = Boolean(editing?.row);
    // The Inspector sends only changed fields on an edit, so an empty set means there is nothing to write.
    if (isEdit && Object.keys(values).length === 0) {
      setEditing(null);
      showToast("No changes to save");
      return;
    }
    setBusy(true);
    // Three shapes: a normal keyed update (PATCH .../:id), a keyless
    // edit-at-your-own-risk update (PATCH .../by-match — see
    // drivers/sql-driver/rows.ts's updateRowByMatch), or a plain insert (POST,
    // needs no row identity at all either way).
    const rowsPath = `/${encodeURIComponent(modelName)}/rows`;
    const url = isEdit ? (pk ? `${rowsPath}/${encodeURIComponent(String(editing!.row![pk]))}` : `${rowsPath}/by-match`) : rowsPath;
    const body = isEdit && !pk ? { match: editing!.row, patch: values } : values;
    // A network failure or non-JSON response would otherwise reject past
    // this handler, leaving the button stuck on "Saving…" with no message.
    let d: { success?: boolean; message?: string; rowsAffected?: number };
    try {
      const res = await studioFetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      d = await res.json();
    } catch (err) {
      d = { success: false, message: `Save failed: ${err instanceof Error ? err.message : String(err)}` };
    }
    setBusy(false);
    if (!d.success) {
      const message = d.message ?? "Save failed";
      // With another row open by now, the form error would look like that row's.
      const open = editingRef.current;
      if (open && open !== editing) showToast(`The previous row was not saved: ${message}`);
      else setFormError(message);
      return;
    }
    // Close the Inspector only if it still shows the row that was saved. A click
    // on another row while this save was in flight opens that row, and this
    // must not close it.
    setEditing((current) => (current === editing ? null : current));
    // The one outcome only the by-match path can produce: this row's
    // values weren't actually unique, and the update just applied to more
    // than one of them — exactly the risk the warning dialog described,
    // now confirmed to have actually happened, so it's surfaced plainly
    // rather than folded into the ordinary "row saved" toast.
    if (isEdit && !pk && (d.rowsAffected ?? 1) > 1) {
      showToast(`Updated ${d.rowsAffected} ${modelName} rows — their values weren't unique`);
    } else {
      showToast(`${modelName} row ${isEdit ? "saved" : "created"}`);
    }
    if (!isEdit) changeRowCount(modelName, 1);
    // Silent reload: the grid stays mounted, so a click right after a save still works.
    void rowsApi.refetch({ silent: true });
  };
  return doSave;
}
