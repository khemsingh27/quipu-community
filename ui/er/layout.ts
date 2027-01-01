// ER diagram layout: link building, table positions, card sizes and link paths.

import type { Card, Diagram, LayoutMode, Link, SchemaModel } from "./types";
import { referencedColumn, scalarFields } from "./modelFields";

export const CARD_W = 228;
const HEADER_H = 33;
const ROW_H = 27;
const COL_GAP = 110;
const CARD_GAP = 40;
const MARGIN = 48;
const MAX_FIELDS = 8;

export function sanitizeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function fkInfo(model: SchemaModel, byName: Map<string, SchemaModel>): Map<string, { table: string; column: string; linkId: string; constraint: string }> {
  const out = new Map<string, { table: string; column: string; linkId: string; constraint: string }>();
  // An ORM relation field and a plain foreign key column both name their columns in relationFromFields.
  for (const f of model.fields) {
    if (!f.relationTo || !byName.has(f.relationTo)) continue;
    for (const col of f.relationFromFields) {
      const id = `${f.relationTo}__${model.name}__${col}`;
      out.set(col, {
        table: f.relationTo,
        column: referencedColumn(byName.get(f.relationTo), col),
        linkId: id,
        constraint: `${model.name}_${col}_fkey`,
      });
    }
  }
  return out;
}

function makeLinks(models: SchemaModel[]): Link[] {
  const byName = new Map(models.map((m) => [m.name, m]));
  const links: Link[] = [];
  const manyToMany = new Set<string>();
  // An ORM model lists a foreign key twice: on the column and on the relation field.
  const seen = new Set<string>();

  for (const m of models) {
    for (const f of m.fields) {
      if (!f.relationTo || !byName.has(f.relationTo)) continue;
      if (f.relationFromFields.length > 0) {
        for (const toColumn of f.relationFromFields) {
          const id = `${f.relationTo}__${m.name}__${toColumn}`;
          if (seen.has(id)) continue;
          seen.add(id);
          const fkScalar = scalarFields(m).find((x) => x.name === toColumn);
          links.push({
            id,
            from: f.relationTo,
            to: m.name,
            fromColumn: referencedColumn(byName.get(f.relationTo), toColumn),
            toColumn,
            constraintName: `${m.name}_${toColumn}_fkey`,
            // One column of a composite key can repeat, so on its own it doesn't make the link 1 to 1.
            cardinality: fkScalar?.isUnique || (fkScalar?.isId && !m.hasCompositeId) ? "1 -> 1" : "1 -> N",
          });
        }
      } else if (f.isList) {
        const key = [m.name, f.relationTo].sort().join("__");
        if (!manyToMany.has(key)) {
          manyToMany.add(key);
          links.push({
            id: `${key}__m2m`,
            from: m.name,
            to: f.relationTo,
            fromColumn: null,
            toColumn: null,
            constraintName: "implicit_many_to_many",
            cardinality: "N -> N",
          });
        }
      }
    }
  }
  return links;
}

function basePositions(models: SchemaModel[], links: Link[], mode: LayoutMode): Map<string, { x: number; y: number }> {
  const out = new Map<string, { x: number; y: number }>();
  if (models.length === 0) return out;

  if (mode === "horizontal") {
    models.forEach((m, i) => out.set(m.name, { x: MARGIN + i * (CARD_W + 42), y: MARGIN }));
    return out;
  }
  if (mode === "vertical") {
    models.forEach((m, i) => out.set(m.name, { x: MARGIN, y: MARGIN + i * (HEADER_H + ROW_H * 5 + CARD_GAP) }));
    return out;
  }
  if (mode === "grid" || mode === "compact") {
    const cols = mode === "compact" ? Math.ceil(Math.sqrt(models.length) * 1.35) : Math.ceil(Math.sqrt(models.length));
    const xGap = mode === "compact" ? 42 : COL_GAP;
    const yGap = mode === "compact" ? 26 : CARD_GAP;
    models.forEach((m, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      out.set(m.name, { x: MARGIN + col * (CARD_W + xGap), y: MARGIN + row * (HEADER_H + ROW_H * 6 + yGap) });
    });
    return out;
  }
  if (mode === "force") {
    const radiusX = Math.max(340, models.length * 28);
    const radiusY = Math.max(220, models.length * 18);
    const cx = MARGIN + radiusX;
    const cy = MARGIN + radiusY;
    models.forEach((m, i) => {
      const angle = (Math.PI * 2 * i) / models.length;
      out.set(m.name, { x: cx + Math.cos(angle) * radiusX, y: cy + Math.sin(angle) * radiusY });
    });
    return out;
  }

  const parents = new Map<string, Set<string>>();
  for (const m of models) parents.set(m.name, new Set(links.filter((l) => l.to === m.name).map((l) => l.from)));
  const depthMemo = new Map<string, number>();
  const depth = (name: string, seen: Set<string>): number => {
    if (depthMemo.has(name)) return depthMemo.get(name)!;
    if (seen.has(name)) return 0;
    seen.add(name);
    const ps = parents.get(name) ?? new Set();
    const d = ps.size === 0 ? 0 : 1 + Math.max(...[...ps].map((p) => depth(p, new Set(seen))));
    depthMemo.set(name, d);
    return d;
  };
  const columns = new Map<number, SchemaModel[]>();
  for (const m of models) {
    const d = depth(m.name, new Set());
    if (!columns.has(d)) columns.set(d, []);
    columns.get(d)!.push(m);
  }
  // A real schema is rarely an even tree — one hub table (users,
  // organisations, ...) referenced by dozens of others puts all of them at
  // depth 0, which used to mean one single-file column hundreds of cards
  // tall: every other table squeezed onto a thin vertical line, every one
  // of its relationship lines converging on the lone hub column over —
  // exactly the "cone" shape the minimap was faithfully reproducing.
  // Wrapping a too-tall depth level into side-by-side sub-columns (still
  // grouped together, still left-to-right by depth) turns that into an
  // actual 2D layout a minimap reads as boxes-and-lines instead of a spike.
  const MAX_PER_SUBCOLUMN = 8;
  const rowH = HEADER_H + ROW_H * 6 + CARD_GAP;
  let xCursor = MARGIN;
  for (const [, col] of [...columns.entries()].sort((a, b) => a[0] - b[0])) {
    const subCols = Math.max(1, Math.ceil(col.length / MAX_PER_SUBCOLUMN));
    const rowsPerSub = Math.ceil(col.length / subCols);
    col.forEach((m, i) => {
      const sub = Math.floor(i / rowsPerSub);
      const rowInSub = i % rowsPerSub;
      out.set(m.name, { x: xCursor + sub * (CARD_W + 42), y: MARGIN + rowInSub * rowH });
    });
    xCursor += subCols * (CARD_W + 42) - 42 + COL_GAP;
  }
  return out;
}

export function buildDiagram(
  models: SchemaModel[],
  mode: LayoutMode,
  positions: Record<string, { x: number; y: number }>,
  hidden: Set<string>,
  expanded: Set<string>,
): Diagram {
  const visibleModels = models.filter((m) => !hidden.has(m.name));
  const byName = new Map(visibleModels.map((m) => [m.name, m]));
  const links = makeLinks(visibleModels).filter((l) => byName.has(l.from) && byName.has(l.to));
  const base = basePositions(visibleModels, links, mode);
  const cards: Card[] = [];
  let minLeft = 0;
  let minTop = 0;
  let maxRight = MARGIN + CARD_W;
  let maxBottom = MARGIN + 160;

  for (const m of visibleModels) {
    const fkCols = fkInfo(m, byName);
    const ordered = [
      ...scalarFields(m).filter((f) => f.isId),
      ...scalarFields(m).filter((f) => !f.isId && fkCols.has(f.name)),
      ...scalarFields(m).filter((f) => !f.isId && !fkCols.has(f.name)),
    ];
    const showAll = expanded.has(m.name);
    const shown = showAll ? ordered : ordered.slice(0, MAX_FIELDS);
    const more = Math.max(0, ordered.length - shown.length);
    const pos = positions[m.name] ?? base.get(m.name) ?? { x: MARGIN, y: MARGIN };
    const h = HEADER_H + (shown.length + (!showAll && more > 0 ? 1 : 0)) * ROW_H + 2;
    cards.push({
      name: m.name,
      x: pos.x,
      y: pos.y,
      h,
      model: m,
      fields: shown.map((f) => {
        const fk = fkCols.get(f.name);
        return {
          name: f.name,
          kind: f.kind,
          tag: f.isId ? "PK" : fk ? "FK" : "",
          isRequired: f.isRequired,
          isUnique: f.isUnique,
          relationTo: fk?.table ?? null,
          referencedColumn: fk?.column ?? null,
          linkId: fk?.linkId ?? null,
        };
      }),
      more: showAll ? 0 : more,
    });
    minLeft = Math.min(minLeft, pos.x - MARGIN);
    minTop = Math.min(minTop, pos.y - MARGIN);
    maxRight = Math.max(maxRight, pos.x + CARD_W + MARGIN);
    maxBottom = Math.max(maxBottom, pos.y + h + MARGIN);
  }

  return {
    cards,
    links,
    minX: minLeft,
    minY: minTop,
    w: Math.max(maxRight - minLeft, 680),
    h: Math.max(maxBottom - minTop, 420),
  };
}

export function linkPath(a: Card, b: Card): string {
  if (a.name === b.name) {
    const x = a.x + CARD_W;
    const y = a.y + a.h * 0.45;
    return `M ${x} ${y} C ${x + 90} ${y - 65}, ${x + 90} ${y + 65}, ${x} ${y + 16}`;
  }
  const aRight = b.x >= a.x;
  const p1 = { x: aRight ? a.x + CARD_W : a.x, y: a.y + a.h / 2 };
  const p2 = { x: aRight ? b.x : b.x + CARD_W, y: b.y + b.h / 2 };
  const dx = Math.max(60, Math.abs(p2.x - p1.x) * 0.5);
  const c1 = aRight ? p1.x + dx : p1.x - dx;
  const c2 = aRight ? p2.x - dx : p2.x + dx;
  return `M ${p1.x} ${p1.y} C ${c1} ${p1.y}, ${c2} ${p2.y}, ${p2.x} ${p2.y}`;
}

export function pathMidpoint(a: Card, b: Card): { x: number; y: number } {
  return { x: (a.x + b.x + CARD_W) / 2, y: (a.y + a.h / 2 + b.y + b.h / 2) / 2 };
}
