"use client";

import { useCallback, useEffect, useRef } from "react";
import { useStudioConfig } from "./transport";

// Tells the other open views of the same database that a table or column
// changed, so they reload their schema. Several databases can be open at once,
// each with its own endpoint, so the event carries the endpoint it is for.

const SCHEMA_CHANGED = "iiq-quipu-schema-changed";

export function useAnnounceSchemaChange(): (targetName?: string) => void {
  const { endpoint } = useStudioConfig();
  return useCallback(
    (targetName?: string) => {
      window.dispatchEvent(new CustomEvent(SCHEMA_CHANGED, { detail: { targetName, endpoint } }));
    },
    [endpoint],
  );
}

export function useSchemaChanged(onChange: () => void): void {
  const { endpoint } = useStudioConfig();
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  useEffect(() => {
    const listener = (e: Event) => {
      const from = (e as CustomEvent<{ endpoint?: string } | null>).detail?.endpoint;
      if (from === undefined || from === endpoint) onChangeRef.current();
    };
    window.addEventListener(SCHEMA_CHANGED, listener);
    return () => window.removeEventListener(SCHEMA_CHANGED, listener);
  }, [endpoint]);
}
