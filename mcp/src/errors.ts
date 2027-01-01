// Errors that are meant to be read by Claude. Their message is the ONLY text
// that reaches the client, so it is written here, by hand, and never built
// from a connection's host, user or secrets.

export class ToolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolError";
  }
}

/**
 * The one answer for every way a connection can be unreachable for Claude:
 * not saved, saved but not listed in mcp.json, mcp.json missing or invalid.
 * It must stay byte-identical in all of those cases, so a name that exists but
 * is not enabled cannot be told apart from a name that does not exist.
 */
export const NOT_ENABLED_MESSAGE =
  "No enabled connection matches that name. Call quipu_list_connections to see the connections that are enabled.";

export class NotEnabledError extends ToolError {
  constructor() {
    super(NOT_ENABLED_MESSAGE);
    this.name = "NotEnabledError";
  }
}
