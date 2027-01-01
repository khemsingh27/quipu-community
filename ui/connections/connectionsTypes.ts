import type { ConnectionProfile, DockerSuggestion } from "./model";

// Types shared by the parts of the connections screen: the context menu
// state, the rows of its list, and the JSON the /connections/* routes
// return for it.

/** `database` set = the menu was opened on a database row and acts on that database; absent = the connection row's own menu. */
export type RowMenuState = { connection: ConnectionProfile; database?: string; x: number; y: number } | null;

// One flat list drives everything — connections, their expanded databases,
// and (in ">" mode) commands. Database rows live in the SAME array as their
// parent rather than nested inside its DOM, spliced in right after it, so
// arrow keys, Enter, ⌘1-9, hover-sync and the "n of N" counter keep working
// on them for free instead of needing a second, parallel nav model.
export type PaletteItem =
  | { kind: "connection"; connection: ConnectionProfile }
  | { kind: "database"; connection: ConnectionProfile; database: string; isCurrent: boolean }
  | { kind: "databaseNote"; connection: ConnectionProfile; text: string; tone: "muted" | "danger" }
  | { kind: "command"; id: "new" | "theme"; label: string; description: string };

export interface ConnectionsResponse {
  connections?: ConnectionProfile[];
  code?: string;
  message?: string;
}

export interface DatabasesResponse {
  success?: boolean;
  databases?: string[];
  current?: string;
  message?: string;
}

export interface DockerSuggestionsResponse {
  suggestions?: DockerSuggestion[];
  code?: string;
  message?: string;
}
