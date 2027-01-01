"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { isOnScreen } from "./keys";

// Small studio-styled primitives (loading line, error note, confirm modal)
// in the reference design's visual language — the app's own Card/Button
// primitives resolve to the product theme's tokens, which would break the
// studio's exact palette.

export function StudioLoading() {
  return <p className="py-8 text-center text-[13px] text-[var(--st-fg-muted)]">Loading…</p>;
}

export function StudioError({ msg, onRetry }: { msg: string; onRetry?: () => void }) {
  const text = <p className="rounded-md bg-[var(--st-danger-bg)] px-3 py-2 text-[12.5px] text-[var(--st-danger)]">{msg}</p>;
  if (!onRetry) return text;
  return (
    <div className="flex items-center gap-2.5">
      <div className="min-w-0 flex-1">{text}</div>
      <button
        type="button"
        onClick={onRetry}
        className="h-[33px] shrink-0 cursor-pointer rounded-md border border-[var(--st-border)] px-3 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)]"
      >
        Try again
      </button>
    </div>
  );
}

export function StudioTooltip({
  label,
  side = "bottom",
  className,
  children,
}: {
  label: string;
  side?: "top" | "bottom" | "left" | "right";
  className?: string;
  children: ReactNode;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const bubbleRef = useRef<HTMLSpanElement>(null);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useEffect(() => setMounted(true), []);

  const updatePosition = useCallback(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;

    const rect = anchor.getBoundingClientRect();
    const bubbleRect = bubbleRef.current?.getBoundingClientRect();
    const width = bubbleRect?.width ?? Math.min(280, Math.max(110, label.length * 6.5 + 18));
    const height = bubbleRect?.height ?? 30;
    const gap = 8;
    const margin = 8;
    let top = rect.bottom + gap;
    let left = rect.left + rect.width / 2 - width / 2;

    if (side === "top") {
      top = rect.top - height - gap;
    } else if (side === "left") {
      top = rect.top + rect.height / 2 - height / 2;
      left = rect.left - width - gap;
    } else if (side === "right") {
      top = rect.top + rect.height / 2 - height / 2;
      left = rect.right + gap;
    }

    const maxLeft = window.innerWidth - width - margin;
    const maxTop = window.innerHeight - height - margin;
    left = Math.min(Math.max(margin, left), Math.max(margin, maxLeft));
    top = Math.min(Math.max(margin, top), Math.max(margin, maxTop));

    const lightMode = Boolean(anchor.closest(".studio-light"));
    setStyle({
      left,
      top,
      "--st-tooltip-bg": lightMode ? "#202129" : "#0f1014",
      "--st-tooltip-fg": "#f7f8fb",
      "--st-tooltip-border": "rgba(255,255,255,.18)",
    } as CSSProperties);
  }, [label.length, side]);

  const show = () => {
    setOpen(true);
    updatePosition();
  };

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  return (
    <span
      ref={anchorRef}
      className={cn("st-tooltip", className)}
      onPointerEnter={show}
      onPointerLeave={() => setOpen(false)}
      onFocusCapture={show}
      onBlurCapture={() => setOpen(false)}
    >
      {children}
      {mounted &&
        open &&
        createPortal(
          <span
            ref={bubbleRef}
            role="tooltip"
            className="st-tooltip__bubble"
            style={{ visibility: style ? "visible" : "hidden", ...(style ?? {}) }}
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}

/**
 * Backdrop handlers for a dialog: closes only when the press started and ended
 * on the backdrop. Dragging a text selection out of the card and letting go
 * there also fires a click on the backdrop, and must not close the dialog.
 */
export function useBackdropClose(onClose: () => void) {
  const pressedHere = useRef(false);
  return {
    onMouseDown: (e: MouseEvent<HTMLElement>) => {
      pressedHere.current = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (pressedHere.current && e.target === e.currentTarget) onClose();
      pressedHere.current = false;
    },
  };
}

/**
 * Escape closes the dialog and nothing behind it. Listens in the capture phase
 * so it runs before the panels and the grid under the dialog see the key.
 */
export function useEscapeToClose(open: boolean, rootRef: RefObject<HTMLElement | null>, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !isOnScreen(rootRef.current)) return;
      e.preventDefault();
      onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, rootRef]);
}

export function StudioConfirm({
  open,
  title,
  message,
  confirmLabel,
  tone = "danger",
  busy,
  confirmPhrase,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: ReactNode;
  confirmLabel: string;
  tone?: "danger" | "accent";
  busy?: boolean;
  /**
   * "Type the name to confirm" safeguard for genuinely destructive
   * operations (e.g. database import/overwrite) — when set, the confirm
   * button stays disabled until the typed input matches this string
   * exactly. Resets its own input whenever the dialog closes/reopens.
   */
  confirmPhrase?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    if (!open) setTyped("");
  }, [open]);
  const rootRef = useRef<HTMLDivElement>(null);
  // While it is working the dialog stays: closing it would not stop the work.
  const close = () => {
    if (!busy) onCancel();
  };
  const backdrop = useBackdropClose(close);
  useEscapeToClose(open, rootRef, close);

  if (!open) return null;
  const phraseOk = !confirmPhrase || typed === confirmPhrase;
  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-[24vh] backdrop-blur-[2px]"
      {...backdrop}
    >
      <div
        role="alertdialog"
        aria-label={title}
        className="w-[440px] max-w-[92vw] overflow-hidden rounded-[13px] border border-[var(--st-border-s)] bg-[var(--st-pal-bg)] p-5 shadow-[var(--st-modal-shadow)]"
      >
        <h2 className="mb-2 text-sm font-[680] text-[var(--st-fg)]">{title}</h2>
        <div className="mb-4 text-[12.5px] text-[var(--st-fg-muted)]">{message}</div>
        {confirmPhrase && (
          <div className="mb-4">
            <label className="mb-1.5 block text-[11.5px] text-[var(--st-fg-muted)]">
              Type <span className="st-mono font-semibold text-[var(--st-fg)]">{confirmPhrase}</span> to confirm
            </label>
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoFocus
              disabled={busy}
              placeholder={confirmPhrase}
              className="h-9 w-full rounded-lg border border-[var(--st-input-border)] bg-[var(--st-input-bg)] px-3 text-[12.5px] text-[var(--st-fg)] outline-none focus:border-[var(--st-accent)] disabled:opacity-50"
            />
          </div>
        )}
        <div className="flex justify-end gap-[9px]">
          <StudioTooltip label="Close this confirmation without making changes" side="top">
            <button
              onClick={onCancel}
              disabled={busy}
              className="h-[34px] cursor-pointer rounded-lg border border-[var(--st-input-border)] px-4 text-[12.5px] font-semibold text-[var(--st-fg)] hover:bg-[var(--st-row-hover)] disabled:opacity-50"
            >
              Cancel
            </button>
          </StudioTooltip>
          <StudioTooltip label={confirmLabel} side="top">
            <button
              onClick={onConfirm}
              disabled={busy || !phraseOk}
              className={cn(
                "h-[34px] cursor-pointer rounded-lg px-4 text-[12.5px] font-semibold text-white hover:brightness-[1.08] disabled:opacity-50",
                tone === "danger" ? "bg-[var(--st-danger)]" : "bg-[var(--st-accent)]",
              )}
            >
              {busy ? "Working…" : confirmLabel}
            </button>
          </StudioTooltip>
        </div>
      </div>
    </div>
  );
}
