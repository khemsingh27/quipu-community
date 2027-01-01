// Typed error carried across every Quipu layer (driver → handler →
// host). Hosts map it to their HTTP framework's response; the bundled
// handler already converts it to a JSON error body with the right status.
export class StudioError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "StudioError";
  }
}

/** Code WRITES_LOCKED. */
export const WRITES_LOCKED_MESSAGE = 'This Production connection is read-only for now. To change data, open it and click "Read-only" in the top bar.';
