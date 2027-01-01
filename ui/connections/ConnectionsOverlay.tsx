"use client";

import type { ReactNode } from "react";
import { XIcon } from "../shared/icons";
import { StudioTooltip, useBackdropClose } from "../shared/ui";

// The compact modal opened from TopBar.tsx or the tab strip to open another
// connection alongside one that is already open. It holds the connections
// palette (passed in as children); a click on the backdrop closes it.

export function ConnectionsOverlay({ reason, onClose, children }: { reason?: string; onClose?: () => void; children: ReactNode }) {
  const backdrop = useBackdropClose(() => onClose?.());
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/45 pt-[8vh] backdrop-blur-[2px]" {...backdrop}>
      <div
        role="dialog"
        aria-label="Connections"
        className="flex max-h-[76vh] w-[620px] max-w-[94vw] flex-col overflow-hidden rounded-[14px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-4 shadow-[var(--st-modal-shadow)]"
      >
        <div className="mb-1 flex shrink-0 items-center justify-end">
          <StudioTooltip label="Close">
            <button onClick={onClose} aria-label="Close" className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]">
              <XIcon size={14} />
            </button>
          </StudioTooltip>
        </div>
        {reason === "CONNECTION_NOT_ACTIVE" && (
          <p className="mb-2 shrink-0 rounded-md bg-[var(--st-warn-bg)] px-3 py-1.5 text-[11.5px] font-semibold text-[var(--st-warn)]">
            This connection needs to be reactivated.
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
