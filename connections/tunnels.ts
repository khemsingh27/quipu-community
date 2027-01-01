import { openTunnelFor, type ResolvedConnectionSource } from "./executors";

// Shared SSH tunnels, one per connection profile, with a reference count of
// the (connection, database) scopes using each one (see live.ts).

export interface SharedTunnel {
  host: string;
  port: number;
  close: () => Promise<void>;
  /** Scope keys currently using this tunnel — it closes when the last one goes. */
  refs: Set<string>;
}

const tunnels = new Map<string, SharedTunnel>();
// In-flight dedup: the UI reactivates every restored tab at once on page
// load (ui/connections/ConnectionWorkspaces.tsx), so N databases on one tunneled
// connection would otherwise race to open N tunnels, and reactivating the
// same scope twice would build two pools and leak the first.
const openingTunnel = new Map<string, Promise<SharedTunnel>>();

// Deliberately NOT `async`: everything up to and including
// openingTunnel.set() must run in one synchronous turn. With an `await`
// before that registration, two activations racing for the same connection
// (exactly what a page load with several restored tabs does) would BOTH
// find an empty map and BOTH open a tunnel — the second registration
// overwrites the first, leaking a tunnel with nothing left pointing at it.
//
// `onLost` gets the scopes that were using the tunnel when its SSH link dropped.
export function acquireTunnel(
  profileId: string,
  source: ResolvedConnectionSource,
  key: string,
  onLost: (scopes: string[]) => void,
): Promise<SharedTunnel> {
  const existing = tunnels.get(profileId);
  if (existing) {
    existing.refs.add(key);
    return Promise.resolve(existing);
  }
  let opening = openingTunnel.get(profileId);
  if (!opening) {
    const refs = new Set<string>();
    const dropTunnel = () => {
      if (tunnels.get(profileId)?.refs === refs) tunnels.delete(profileId);
      onLost([...refs]);
    };
    opening = openTunnelFor(source, dropTunnel).then((t) => {
      const shared: SharedTunnel = { host: t.host, port: t.port, close: t.close ?? (async () => {}), refs };
      tunnels.set(profileId, shared);
      return shared;
    });
    openingTunnel.set(profileId, opening);
    // Clear the slot however it settles, so one failed open (bad key, host
    // down) can't poison every later attempt with a stale rejected promise.
    // The .catch here is on this bookkeeping branch only; the caller still
    // sees the real rejection through the chain returned below.
    void opening.catch(() => {}).finally(() => {
      if (openingTunnel.get(profileId) === opening) openingTunnel.delete(profileId);
    });
  }
  return opening.then((shared) => {
    shared.refs.add(key);
    return shared;
  });
}

/** Drops one scope's claim on its connection's tunnel, closing it once nothing else is using it. */
export async function releaseTunnel(profileId: string, key: string): Promise<void> {
  const shared = tunnels.get(profileId);
  // Not in refs: this scope used an earlier tunnel that is already gone.
  if (!shared?.refs.delete(key)) return;
  if (shared.refs.size > 0) return;
  tunnels.delete(profileId);
  await shared.close().catch(() => {});
}

/** Removes one connection's tunnel from the map and returns it, so the next scope opened gets a new one. The caller closes it. */
export function takeTunnel(profileId: string): SharedTunnel | undefined {
  const shared = tunnels.get(profileId);
  tunnels.delete(profileId);
  shared?.refs.clear();
  return shared;
}

/** Removes every shared tunnel from the map and returns them, for process shutdown. */
export function takeAllTunnels(): SharedTunnel[] {
  const all = [...tunnels.values()];
  tunnels.clear();
  return all;
}
