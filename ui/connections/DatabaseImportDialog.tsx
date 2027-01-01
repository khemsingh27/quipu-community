"use client";

import { useEffect, useRef, useState } from "react";
import { useStudioFetch } from "../api/transport";
import { StudioConfirm, StudioTooltip, useBackdropClose } from "../shared/ui";
import { UploadIcon, XIcon } from "../shared/icons";
import type { ConnectionProfile } from "./model";

// Import/restore is the one genuinely destructive operation this feature
// adds (it overwrites the target database) — per the plan, it goes through
// StudioConfirm's new `confirmPhrase` "type the name to confirm" safeguard
// rather than a plain Cancel/Confirm pair, and reports clear progress,
// success, and error states throughout (the user's explicit ask).

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

type Phase = "picking" | "confirming" | "running" | "done" | "error";

interface RestoreJobStatus {
  success?: boolean;
  done?: number;
  total?: number;
  status?: "running" | "done" | "error";
  message?: string;
}

export function DatabaseImportDialog({
  connection,
  database,
  onClose,
  onImported,
}: {
  connection: ConnectionProfile;
  /** Which database on the connection to import INTO — several can exist per connection. Defaults to the profile's own. */
  database?: string;
  onClose: () => void;
  onImported: () => void;
}) {
  const studioFetch = useStudioFetch();
  // What the user is about to overwrite — the specific database when one
  // was chosen from the connection's expanded list, else the profile's own.
  const target = database ?? connection.direct?.database ?? connection.name;
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>("picking");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (pollTimer.current) clearTimeout(pollTimer.current); }, []);

  const accept = connection.engine === "sqlite" ? ".sqlite,.sqlite3,.db" : ".sql";

  function pollJob(jobId: string) {
    async function tick() {
      try {
        const res = await studioFetch(
          `/connections/${encodeURIComponent(connection.id)}/restore/${encodeURIComponent(jobId)}?database=${encodeURIComponent(target)}`,
        );
        const data = (await res.json()) as RestoreJobStatus;
        if (!data.success) throw new Error(data.message ?? "Lost track of the restore job");
        if (data.status === "error") {
          setError(data.message ?? "Restore failed");
          setPhase("error");
          return;
        }
        setProgress({ done: data.done ?? 0, total: data.total ?? 0 });
        if (data.status === "done") {
          setPhase("done");
          onImported();
          return;
        }
        pollTimer.current = setTimeout(tick, 700);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setPhase("error");
      }
    }
    void tick();
  }

  async function runImport() {
    if (!file) return;
    setPhase("running");
    setError(null);
    setProgress(null);
    try {
      const body = connection.engine === "sqlite" ? arrayBufferToBase64(await file.arrayBuffer()) : await file.text();
      const res = await studioFetch(
        `/connections/${encodeURIComponent(connection.id)}/restore?confirmed=true&database=${encodeURIComponent(target)}`,
        { method: "POST", body },
      );
      const data = await res.json();
      if (!data.success) throw new Error(data.message ?? "Import failed");
      if (data.jobId) {
        pollJob(data.jobId as string);
      } else {
        setPhase("done");
        onImported();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPhase("error");
    }
  }

  const busy = phase === "running";
  const backdrop = useBackdropClose(() => {
    if (!busy) onClose();
  });
  const indeterminate = progress !== null && progress.total === 0;
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[20vh] backdrop-blur-[2px]" {...backdrop}>
        <div
          role="dialog"
          aria-label="Import database"
          className="w-[460px] max-w-[92vw] overflow-hidden rounded-[13px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-5 shadow-[var(--st-modal-shadow)]"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-[680] text-[var(--st-fg)]">
              Import into “{target}”
              <span className="ml-1.5 font-normal text-[var(--st-fg-faint)]">on {connection.name}</span>
            </h2>
            {phase !== "running" && (
              <StudioTooltip label="Close">
                <button onClick={onClose} aria-label="Close" className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]">
                  <XIcon size={14} />
                </button>
              </StudioTooltip>
            )}
          </div>

          {(phase === "picking" || phase === "confirming") && (
            <>
              <p className="mb-3 rounded-md bg-[var(--st-warn-bg)] px-3 py-2 text-[12px] font-semibold text-[var(--st-warn)]">
                This overwrites data in “{target}” on {connection.name}. This can't be undone.
              </p>
              <label
                className="mb-4 flex h-[110px] cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--st-input-border)] text-[var(--st-fg-muted)] hover:border-[var(--st-accent)] hover:text-[var(--st-fg)]"
                onClick={() => fileInputRef.current?.click()}
              >
                <UploadIcon size={20} />
                <span className="text-[12.5px]">{file ? file.name : `Choose a ${connection.engine === "sqlite" ? "SQLite file" : "SQL dump"} to import`}</span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={accept}
                  className="hidden"
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                />
              </label>
              <div className="flex justify-end gap-[9px]">
                <button
                  onClick={onClose}
                  className="h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
                >
                  Cancel
                </button>
                <button
                  onClick={() => setPhase("confirming")}
                  disabled={!file}
                  className="h-[34px] cursor-pointer rounded-lg bg-[var(--st-danger)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:opacity-50"
                >
                  Continue
                </button>
              </div>
            </>
          )}

          {(phase === "running" || phase === "done") && (
            <div className="py-4">
              {phase === "running" && indeterminate && (
                <p className="text-center text-[12.5px] text-[var(--st-fg-muted)]">Restoring… this can take a while for large dumps.</p>
              )}
              {phase === "running" && pct !== null && (
                <>
                  <div className="mb-2 h-2 w-full overflow-hidden rounded-full bg-[var(--st-neutral-bg)]">
                    <div className="h-full rounded-full bg-[var(--st-accent)] transition-[width] duration-200" style={{ width: `${pct}%` }} />
                  </div>
                  <p className="text-center text-[11.5px] text-[var(--st-fg-faint)]">
                    {progress?.done} / {progress?.total} statements
                  </p>
                </>
              )}
              {phase === "running" && !indeterminate && pct === null && (
                <p className="text-center text-[12.5px] text-[var(--st-fg-muted)]">Starting restore…</p>
              )}
              {phase === "done" && (
                <>
                  <p className="text-center text-[13px] font-semibold text-[var(--st-ok)]">Import complete.</p>
                  <div className="mt-4 flex justify-end">
                    <button
                      onClick={onClose}
                      className="h-[34px] cursor-pointer rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08]"
                    >
                      Done
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {phase === "error" && (
            <div className="py-2">
              <p className="mb-4 rounded-md bg-[var(--st-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--st-danger)]">{error}</p>
              <div className="flex justify-end gap-[9px]">
                <button
                  onClick={onClose}
                  className="h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
                >
                  Close
                </button>
                <button
                  onClick={() => setPhase("picking")}
                  className="h-[34px] cursor-pointer rounded-lg bg-[var(--st-accent)] px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08]"
                >
                  Try again
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <StudioConfirm
        open={phase === "confirming"}
        title="Confirm import"
        message={<>This will overwrite data in “{target}” on {connection.name} with the contents of “{file?.name}”. This can't be undone.</>}
        confirmLabel="Import and overwrite"
        tone="danger"
        confirmPhrase={target}
        busy={busy}
        onConfirm={() => void runImport()}
        onCancel={() => setPhase("picking")}
      />
    </>
  );
}
