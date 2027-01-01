"use client";

import { useMemo } from "react";
import type { SchemaModel } from "./types";
import { buildDiagram } from "./layout";
import { makeSearchResults } from "./search";
import type { ErdState } from "./useErdState";

// The diagram and the highlight sets ErdView derives from its state. Same
// memos, same dependencies and same order as when they were inline.
export function useErdDerived(data: { models?: SchemaModel[] } | null | undefined, st: ErdState) {
  const { layoutMode, positions, hidden, expanded, selectedTable, fieldHover, hoverLink, selectedLink, hoverTable, search } = st;
  const models = data?.models ?? [];
  const modelByName = useMemo(() => new Map(models.map((m) => [m.name, m])), [models]);
  const diagram = useMemo(() => buildDiagram(models, layoutMode, positions, hidden, expanded), [expanded, hidden, layoutMode, models, positions]);
  const cardByName = useMemo(() => new Map(diagram.cards.map((c) => [c.name, c])), [diagram.cards]);
  const linksById = useMemo(() => new Map(diagram.links.map((l) => [l.id, l])), [diagram.links]);
  const selectedModel = selectedTable ? modelByName.get(selectedTable) ?? null : null;
  const activeLinkId = fieldHover?.linkId ?? hoverLink ?? selectedLink;
  const activeTable = selectedTable ?? hoverTable ?? null;
  const connectedTables = useMemo(() => {
    const set = new Set<string>();
    if (activeTable) set.add(activeTable);
    for (const l of diagram.links) {
      if (activeTable && (l.from === activeTable || l.to === activeTable)) {
        set.add(l.from);
        set.add(l.to);
      }
      if (activeLinkId && l.id === activeLinkId) {
        set.add(l.from);
        set.add(l.to);
      }
    }
    return set;
  }, [activeLinkId, activeTable, diagram.links]);
  const activeLinks = useMemo(() => {
    const set = new Set<string>();
    for (const l of diagram.links) {
      if ((activeTable && (l.from === activeTable || l.to === activeTable)) || l.id === activeLinkId) set.add(l.id);
    }
    return set;
  }, [activeLinkId, activeTable, diagram.links]);
  const searchResults = useMemo(() => makeSearchResults(models, diagram.links, search), [diagram.links, models, search]);

  return { models, modelByName, diagram, cardByName, linksById, selectedModel, activeLinkId, activeTable, connectedTables, activeLinks, searchResults };
}

export type ErdDerived = ReturnType<typeof useErdDerived>;
