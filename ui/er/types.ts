// Shapes shared by the ER diagram files: the schema the diagram reads, the
// diagram built from it, the viewport and the search results.

export interface SchemaField {
  name: string;
  kind: string;
  dbType?: string;
  defaultValue?: string | null;
  isGenerated?: boolean;
  isIdentity?: boolean;
  enumName: string | null;
  isId: boolean;
  isRequired: boolean;
  isUnique: boolean;
  isList: boolean;
  /** Native SQL array column (e.g. Postgres `integer[]`) — `kind` is the element type. */
  isArray?: boolean;
  isRelation: boolean;
  relationTo: string | null;
  relationFromFields: string[];
}

export interface SchemaModel {
  name: string;
  pkField: string | null;
  hasCompositeId: boolean;
  uniqueFieldSets?: string[][];
  dbOnly?: boolean;
  fields: SchemaField[];
}

export type LayoutMode = "hierarchical" | "horizontal" | "vertical" | "compact" | "grid" | "force";
export type SearchKind = "table" | "column" | "primary-key" | "foreign-key" | "index";

export interface CardField {
  name: string;
  kind: string;
  tag: "PK" | "FK" | "";
  isRequired: boolean;
  isUnique: boolean;
  relationTo: string | null;
  referencedColumn: string | null;
  linkId: string | null;
}
export interface Card {
  name: string;
  x: number;
  y: number;
  h: number;
  model: SchemaModel;
  fields: CardField[];
  more: number;
}
export interface Link {
  id: string;
  from: string;
  to: string;
  fromColumn: string | null;
  toColumn: string | null;
  constraintName: string;
  cardinality: "1 -> 1" | "1 -> N" | "N -> N";
}
export interface Diagram {
  cards: Card[];
  links: Link[];
  // Bounding box of the diagram in world space. Cards are free to sit at
  // negative x/y (dragging a table up/left of wherever the first table
  // landed is legitimate — there is no "edge" to the canvas), so minX/minY
  // are NOT always 0; every consumer that maps world <-> minimap/screen
  // space must offset by them rather than assuming an origin-anchored box.
  minX: number;
  minY: number;
  w: number;
  h: number;
}
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
export interface SearchResult {
  id: string;
  kind: SearchKind;
  table: string;
  field?: string;
  title: string;
  subtitle: string;
}

export interface DragState {
  type: "table" | "pan" | "minimap";
  name?: string;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}
