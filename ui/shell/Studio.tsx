"use client";

import { StudioProvider, type StudioHostConfig } from "../api/transport";
import { StudioStoreProvider, SINGLE_CONNECTION_ID } from "../state/store";
import { ConnectionWorkspaces } from "../connections/ConnectionWorkspaces";
import { StudioApp } from "./StudioApp";

/**
 * Quipu — the full management UI. Mount anywhere with a host config:
 *
 *   <Studio config={{ endpoint: "/api/quipu", fetcher: myAuthedFetch }} />
 *
 * Pass `config.multiConnection: true` (and mount the connections/ layer
 * server-side — see ../connections/handler.ts + registry.ts) to let this
 * open several saved connections at once in tabs, TablePlus-style, instead
 * of the single fixed connection a host wires up at boot. The actual
 * workspace UI (sidebar, panes/tabs, SQL console, ER diagram) lives in
 * ./StudioApp.tsx, shared by both modes; this file only decides how many
 * of it to mount and what each one talks to.
 */
export function Studio({ config }: { config: StudioHostConfig }) {
  return (
    <StudioProvider config={config}>
      {config.multiConnection ? (
        <ConnectionWorkspaces baseConfig={config} />
      ) : (
        <StudioStoreProvider connectionId={SINGLE_CONNECTION_ID}>
          <StudioApp />
        </StudioStoreProvider>
      )}
    </StudioProvider>
  );
}
