"use client";

import { ContainerIcon, XIcon } from "../shared/icons";
import { StudioTooltip } from "../shared/ui";
import { ENGINE_LABELS, type DockerSuggestion } from "./model";

// Databases found running in Docker that are not saved connections yet, each
// with a one-click "Add connection" and a dismiss button.

export function DockerSuggestions({
  suggestions,
  addingDockerId,
  onAdd,
  onDismiss,
}: {
  suggestions: DockerSuggestion[];
  addingDockerId: string | null;
  onAdd: (suggestion: DockerSuggestion) => Promise<void>;
  onDismiss: (containerId: string) => void;
}) {
  return (
    <div className="mb-3 flex shrink-0 flex-col gap-1.5">
      {suggestions.map((s) => (
        <div
          key={s.containerId}
          className="flex items-center gap-2.5 rounded-[10px] border border-[var(--st-accent)]/30 bg-[var(--st-accent-soft)] px-3 py-2"
        >
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[var(--st-pal-bg)] text-[var(--st-accent)]">
            <ContainerIcon size={14} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-medium text-[var(--st-fg)]">
              Found a {ENGINE_LABELS[s.engine]} database in Docker — “{s.containerName}”
            </p>
            <p className="st-mono truncate text-[11px] text-[var(--st-fg-faint)]">
              {s.host}:{s.port}
              {s.database ? `/${s.database}` : ""} · not in your connections yet
            </p>
          </div>
          <button
            type="button"
            disabled={addingDockerId === s.containerId}
            onClick={() => void onAdd(s)}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[var(--st-accent)] px-2.5 text-[11px] font-semibold text-white transition-[filter] hover:brightness-[1.08] disabled:cursor-default disabled:opacity-60"
          >
            {addingDockerId === s.containerId ? "Adding…" : "Add connection"}
          </button>
          <StudioTooltip label="Not now">
            <button
              type="button"
              aria-label="Dismiss"
              onClick={() => onDismiss(s.containerId)}
              className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
            >
              <XIcon size={12} />
            </button>
          </StudioTooltip>
        </div>
      ))}
    </div>
  );
}
