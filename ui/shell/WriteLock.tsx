"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OpenDatabaseTab } from "../connections/connectionWorkspaceStore";
import { useConnectionsUI } from "../connections/connectionsStore";
import { useStudio } from "../state/store";
import { LockIcon, UnlockIcon } from "../shared/icons";
import { StudioConfirm, StudioTooltip } from "../shared/ui";
import { cn } from "../shared/cn";

// Only on a Production connection. It opens read-only; this button turns
// writes on (after a question) and off again, for every open database of that
// connection. The server enforces it (connections/write-lock.ts).

export function WriteLock({ connection, onChange }: { connection: OpenDatabaseTab; onChange: (allowed: boolean) => Promise<void> }) {
  const writes = useConnectionsUI((s) => s.writes[connection.connectionId]);
  const showToast = useStudio((s) => s.showToast);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // The top bar is a CSS container, which would hold a fixed dialog inside it.
  const root = asking ? buttonRef.current?.closest(".quipu-community") : null;
  if (!writes) return null;
  const locked = writes === "locked";

  const change = async (allowed: boolean) => {
    setBusy(true);
    try {
      await onChange(allowed);
      showToast(allowed ? "Writes are on" : "Read-only again");
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };

  return (
    <>
      <StudioTooltip label={locked ? "Production opens read-only. Click to turn on writes" : "Changes go to Production. Click to make it read-only again"} className="shrink-0">
        <button
          ref={buttonRef}
          type="button"
          disabled={busy}
          onClick={() => (locked ? setAsking(true) : void change(false))}
          className={cn(
            "inline-flex h-[29px] cursor-pointer items-center gap-[6px] rounded-[7px] px-[10px] text-xs font-semibold",
            locked ? "bg-[var(--st-warn-bg)] text-[var(--st-warn)]" : "bg-[var(--st-danger-bg)] text-[var(--st-danger)]",
          )}
        >
          {locked ? <LockIcon size={12} /> : <UnlockIcon size={12} />}
          {locked ? "Read-only" : "Writes on"}
        </button>
      </StudioTooltip>
      {root &&
        createPortal(
          <StudioConfirm
            open
            title={`Turn on writes for "${connection.name}"?`}
            message="This is a Production connection. Edits, deletes and SQL that changes data will work in all its open databases until you close it or make it read-only again."
            confirmLabel="Turn on writes"
            busy={busy}
            onConfirm={() => void change(true)}
            onCancel={() => setAsking(false)}
          />,
          root,
        )}
    </>
  );
}
