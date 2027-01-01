"use client";

import { useState } from "react";
import { useStudioFetch } from "../api/transport";
import { StudioTooltip, useBackdropClose } from "../shared/ui";
import { XIcon } from "../shared/icons";
import { ENGINE_LABELS, type ConnectionProfile } from "./model";

// Lightweight modal for "New database" — deliberately not extending
// StudioConfirm (this isn't destructive, so it doesn't need the type-to-
// confirm safeguard reserved for DatabaseImportDialog), just the same
// rounded-card shell StudioConfirm itself uses.

const ENGINE_HELPER: Record<ConnectionProfile["engine"], string> = {
  postgres: "Creates a new, empty database on this same Postgres server.",
  mysql: "Creates a new, empty database (schema) on this same MySQL server.",
  sqlite: "SQLite databases are files, not server-side entries — create one via “New connection” with a new file path instead.",
};

export function DatabaseCreateDialog({
  connection,
  onClose,
  onCreated,
}: {
  connection: ConnectionProfile;
  onClose: () => void;
  onCreated: (name: string) => void;
}) {
  const studioFetch = useStudioFetch();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsupported = connection.engine === "sqlite";
  const backdrop = useBackdropClose(onClose);

  async function submit() {
    if (!name.trim() || unsupported) return;
    setBusy(true);
    setError(null);
    try {
      const res = await studioFetch(`/connections/${encodeURIComponent(connection.id)}/databases`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim() }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message ?? "Could not create the database");
      onCreated(data.name as string);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[24vh] backdrop-blur-[2px]" {...backdrop}>
      <div
        role="dialog"
        aria-label="New database"
        className="w-[440px] max-w-[92vw] overflow-hidden rounded-[13px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-5 shadow-[var(--st-modal-shadow)]"
      >
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-[680] text-[var(--st-fg)]">New database on “{connection.name}”</h2>
          <StudioTooltip label="Close">
            <button onClick={onClose} aria-label="Close" className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]">
              <XIcon size={14} />
            </button>
          </StudioTooltip>
        </div>
        <p className="mb-4 text-[12.5px] text-[var(--st-fg-muted)]">{ENGINE_HELPER[connection.engine]}</p>

        {!unsupported && (
          <div className="mb-4">
            <label className="mb-1.5 block text-[11.5px] text-[var(--st-fg-muted)]">Database name</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && void submit()}
              autoFocus
              disabled={busy}
              placeholder="my_new_database"
              className="st-mono h-9 w-full rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-3 text-[12.5px] text-[var(--st-fg)] outline-none focus:border-[var(--st-accent)] disabled:opacity-50"
            />
            <p className="mt-1.5 text-[10.5px] text-[var(--st-fg-faint)]">{ENGINE_LABELS[connection.engine]} · {connection.engine === "postgres" ? "letters, digits, underscore" : "letters, digits, underscore"}</p>
          </div>
        )}

        {error && <p className="mb-4 rounded-md bg-[var(--st-danger-bg)] px-3 py-2 text-[12px] text-[var(--st-danger)]">{error}</p>}

        <div className="flex justify-end gap-[9px]">
          <button
            onClick={onClose}
            disabled={busy}
            className="h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:opacity-50"
          >
            Cancel
          </button>
          {!unsupported && (
            <button
              onClick={submit}
              disabled={busy || !name.trim()}
              className="h-[34px] cursor-pointer rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:opacity-50"
            >
              {busy ? "Creating…" : "Create database"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
