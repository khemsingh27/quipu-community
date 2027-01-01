"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { latestOnly } from "./latest";

// Host-injected transport + branding for the studio UI. The UI only ever
// speaks studio-relative paths ("/models", "/Bill/rows?page=2"); the host
// decides where the studio API is mounted and how requests are authenticated
// (cookies, bearer tokens, a desktop-app bridge — anything returning a
// fetch Response).

export interface StudioHostConfig {
  /** Base URL the studio API is mounted at, e.g. "/api/internal/db". Used for direct download links. */
  endpoint: string;
  /** Authenticated fetch for studio paths. Defaults to fetch(endpoint + path). */
  fetcher?: (path: string, init?: RequestInit) => Promise<Response>;
  /** Brand name shown in the top bar. */
  brand?: string;
  /** Where the brand link navigates (omit to render the brand as plain text). */
  homeHref?: string;
  /** Environment label next to the brand, e.g. "development". */
  envLabel?: string;
  /** Engine badge, e.g. "postgres 16". */
  engineLabel?: string;
  /** Version string shown on the pre-connection welcome screen, e.g. "0.1.0". Omit to hide it. */
  version?: string;
  /**
   * When true, `endpoint` is a BASE path and the studio can open multiple
   * saved connections simultaneously in tabs, each addressed as
   * `${endpoint}/${connectionId}/...`, with connection management at
   * `${endpoint}/connections`. Requires the host to mount both a
   * per-connection studio handler and the connections handler at that base
   * — see connections/registry.ts + connections/handler.ts, and
   * dev/app/api/studio/[[...path]]/route.ts for the reference wiring.
   * Omit (or false) for a single, fixed connection wired up by the host at
   * boot — today's behavior, unchanged.
   */
  multiConnection?: boolean;
}

interface ResolvedStudioConfig extends StudioHostConfig {
  fetch: (path: string, init?: RequestInit) => Promise<Response>;
}

const StudioConfigContext = createContext<ResolvedStudioConfig | null>(null);

export function StudioProvider({ config, children }: { config: StudioHostConfig; children: ReactNode }) {
  const fetchImpl = useCallback(
    (path: string, init?: RequestInit) =>
      config.fetcher ? config.fetcher(path, init) : fetch(`${config.endpoint}${path}`, init),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config.endpoint, config.fetcher],
  );
  return <StudioConfigContext.Provider value={{ ...config, fetch: fetchImpl }}>{children}</StudioConfigContext.Provider>;
}

export function useStudioConfig(): ResolvedStudioConfig {
  const ctx = useContext(StudioConfigContext);
  if (!ctx) throw new Error("Quipu components must be rendered inside <StudioProvider> (or <Studio config={…}>)");
  return ctx;
}

/** Authenticated fetch scoped to the studio mount. */
export function useStudioFetch(): (path: string, init?: RequestInit) => Promise<Response> {
  return useStudioConfig().fetch;
}

const IDLE = { loading: true, data: null, error: null, durationMs: null };

/**
 * GET a studio path as JSON with loading/error/latency state. When a request
 * fails, data holds the error reply ({ success, code, message }), so any field
 * of T can be missing. Only the newest request counts: a slow reply for the
 * previous page or filter is dropped.
 */
export function useStudioApi<T = unknown>(path: string | null) {
  const studioFetch = useStudioFetch();
  const [state, setState] = useState<{
    loading: boolean;
    data: (Partial<T> & { success?: boolean; code?: string }) | null;
    error: string | null;
    durationMs: number | null;
  }>(IDLE);
  const [startRequest] = useState(latestOnly);
  // Read when the request is sent: a save that finishes after the page or
  // filter changed must reload what is on screen now.
  const pathRef = useRef(path);
  pathRef.current = path;

  // silent: reload without the loading state, so the data stays on screen (used
  // after a save, so clicks on the grid still work while the rows reload). If
  // that reload fails, the data stays too and only the error is set.
  const refetch = useCallback(async (opts?: { silent?: boolean }) => {
    const current = pathRef.current;
    if (!current) return;
    const isNewest = startRequest();
    const fail = (data: { success?: boolean; code?: string } | null, error: string, durationMs: number | null) =>
      setState((s) =>
        opts?.silent && !s.loading && s.data?.success
          ? { ...s, loading: false, error }
          : { loading: false, data: data as typeof s.data, error, durationMs },
      );
    if (!opts?.silent) setState((s) => ({ ...s, loading: true }));
    const started = performance.now();
    try {
      const r = await studioFetch(current);
      const d = await r.json();
      if (!isNewest()) return;
      const durationMs = Math.round(performance.now() - started);
      if (d?.success) setState({ loading: false, data: d, error: null, durationMs });
      else fail(d, d?.message ?? "Request failed", durationMs);
    } catch (e) {
      if (isNewest()) fail(null, e instanceof Error ? e.message : String(e), null);
    }
  }, [startRequest, studioFetch]);

  useEffect(() => {
    // No path: forget the last reply, so an old error isn't read as the next request's.
    if (!path) {
      startRequest();
      setState(IDLE);
    }
    void refetch();
  }, [path, refetch, startRequest]);

  return { ...state, refetch };
}
