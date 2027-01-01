// The coordinator: given a saved (or draft) connection profile, opens an SSH
// tunnel first if needed, builds the right native executor, and assembles
// the existing, unmodified createSqlDriver() from them, parameterized by
// connection instead of hardcoded once at boot. Caches the resulting driver
// per (connection, database) scope so switching connections doesn't
// reconnect on every request. server/active.ts wraps a live driver in
// createStudioHandler() for the studio route.
//
// This file is the public entry point for other areas. The parts:
//   live.ts       live entries per (connection, database), activation, deactivation
//   tunnels.ts    shared SSH tunnels with reference counts
//   executors.ts  native executors for a resolved source
//   probe.ts      draft and saved connection tests
//   write-lock.ts Production connections are read-only until writes are turned on

export type { ResolvedTarget } from "./live";
export {
  activateConnection,
  holdConnection,
  deactivateConnection,
  deactivateAllForConnection,
  isActive,
  hasOpenTab,
  activeScopes,
  getActiveDriver,
  getActiveExecutor,
  getResolvedTarget,
} from "./live";
export { writeState } from "./write-lock";
export { testDraftConnection, testSavedConnection } from "./probe";
