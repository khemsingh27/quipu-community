// Public UI entrypoint. Backend pieces live under ../core, ../drivers,
// ../server and ../integrations.
export { Studio } from "./shell/Studio";
export { StudioProvider, useStudioApi, useStudioFetch, useStudioConfig, type StudioHostConfig } from "./api/transport";
export { ConnectionsView } from "./connections/ConnectionsView";
export type { ConnectionProfile, ConnectionProfileInput, ConnectionEngine, ConnectionMode } from "./connections/model";
