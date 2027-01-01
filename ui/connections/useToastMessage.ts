"use client";

import { useEffect, useRef, useState } from "react";

/** The short message shown at the bottom of the connections screen. `showToast` replaces it and clears it after 2.1 seconds, or after `ms`; the timer is cleared on unmount. */
export function useToastMessage() {
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string, ms = 2100) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), ms);
  };
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  return { toast, showToast };
}
