import { getActiveDriver, writeState } from "../connections/registry";
import { createStudioHandler, type HandleContext, type StudioRequest, type StudioResponse } from "./handler";

/**
 * The studio handler for one live (connection, database) workspace. Throws
 * the registry's 409 NOT_ACTIVE error when that scope is not active.
 * createStudioHandler only closes over the driver, so building it per call
 * returns the same responses as a cached one. A Production connection is
 * read-only here until its writes are turned on.
 */
export function getActiveHandle(profileId: string, database?: string) {
  const handle = createStudioHandler(getActiveDriver(profileId, database));
  return async (req: StudioRequest, ctx: HandleContext = {}): Promise<StudioResponse> => handle(req, { ...ctx, writes: await writeState(profileId) });
}
