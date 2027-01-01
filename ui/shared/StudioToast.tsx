"use client";

import { useStudio } from "../state/store";
import { CheckIcon } from "./icons";

// Bottom-center action toast, per the reference design: accent check icon
// plus one line of text, auto-dismissed by the store after 2.3s.

export function StudioToast() {
  const toast = useStudio((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="fixed bottom-[22px] left-1/2 z-[60] flex -translate-x-1/2 items-center gap-[9px] rounded-[10px] border border-[var(--st-border-s)] bg-[var(--st-toast-bg)] px-4 py-[11px] text-[12.5px] text-[var(--st-fg)] shadow-[var(--st-modal-shadow)]">
      <span className="inline-flex text-[var(--st-accent)]">
        <CheckIcon />
      </span>
      <span>{toast}</span>
    </div>
  );
}
