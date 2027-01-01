"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpenIcon, PinIcon, SearchIcon, XIcon } from "../shared/icons";
import {
  SQL_TEMPLATE_CATEGORIES,
  sqlTemplatePreview,
  type SqlTemplate,
  type SqlTemplateCategory,
} from "./sqlTemplates";
import { StudioTooltip, useBackdropClose, useEscapeToClose } from "../shared/ui";
import { cn } from "../shared/cn";

interface SqlTemplatesDialogProps {
  open: boolean;
  /** The templates that run on this database's engine. */
  templates: SqlTemplate[];
  recentIds: string[];
  favoriteIds: string[];
  onClose: () => void;
  onInsert: (template: SqlTemplate) => void;
  onToggleFavorite: (id: string) => void;
}

const ALL_CATEGORY = "All";
const FAVORITES_CATEGORY = "Favorites";
type CategoryFilter = SqlTemplateCategory | typeof ALL_CATEGORY | typeof FAVORITES_CATEGORY;

export function SqlTemplatesDialog({
  open,
  templates,
  recentIds,
  favoriteIds,
  onClose,
  onInsert,
  onToggleFavorite,
}: SqlTemplatesDialogProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<CategoryFilter>(ALL_CATEGORY);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(templates[0]?.id ?? null);
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const recentTemplates = useMemo(
    () => recentIds.map((id) => templates.find((template) => template.id === id)).filter(Boolean) as SqlTemplate[],
    [recentIds, templates],
  );

  const filteredTemplates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return templates.filter((template) => {
      if (category === FAVORITES_CATEGORY && !favoriteSet.has(template.id)) return false;
      if (category !== ALL_CATEGORY && category !== FAVORITES_CATEGORY && template.category !== category) return false;
      if (!needle) return true;
      const haystack = [
        template.title,
        template.category,
        template.description,
        template.tags?.join(" ") ?? "",
        sqlTemplatePreview(template.snippet),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [category, favoriteSet, query, templates]);

  useEffect(() => {
    if (!open) return;
    if (selectedTemplateId && filteredTemplates.some((template) => template.id === selectedTemplateId)) return;
    setSelectedTemplateId(filteredTemplates[0]?.id ?? null);
  }, [filteredTemplates, open, selectedTemplateId]);

  const rootRef = useRef<HTMLDivElement>(null);
  const backdrop = useBackdropClose(onClose);
  useEscapeToClose(open, rootRef, onClose);

  if (!open) return null;

  const selectedTemplate = filteredTemplates.find((template) => template.id === selectedTemplateId) ?? filteredTemplates[0] ?? null;
  const categoryFilters: CategoryFilter[] = [
    ALL_CATEGORY,
    FAVORITES_CATEGORY,
    ...SQL_TEMPLATE_CATEGORIES,
  ];

  return (
    <div ref={rootRef} className="absolute inset-0 z-50 flex items-center justify-center bg-black/35 px-4 py-4" {...backdrop}>
      <div
        data-testid="sql-templates-modal"
        className="flex h-[720px] max-h-full w-[1120px] max-w-full shrink-0 overflow-hidden rounded-[10px] border border-[var(--st-border-s)] bg-[var(--st-panel)] shadow-[var(--st-modal-shadow)]"
      >
        <aside className="flex w-[196px] shrink-0 flex-col border-r border-[var(--st-border)] bg-[var(--st-sidebar)]">
          <div className="h-[56px] shrink-0 border-b border-[var(--st-border)] px-4 py-3">
            <div className="flex items-center gap-2 text-[13px] font-[700] text-[var(--st-fg)]">
              <span className="inline-flex text-[var(--st-accent)]">
                <BookOpenIcon />
              </span>
              <span>SQL Cheat Sheet</span>
            </div>
          </div>
          <div data-testid="sql-template-categories" className="min-h-0 flex-1 overflow-y-auto p-2">
            {categoryFilters.map((item) => {
              const active = category === item;
              const count =
                item === ALL_CATEGORY
                  ? templates.length
                  : item === FAVORITES_CATEGORY
                    ? templates.filter((template) => favoriteSet.has(template.id)).length
                    : templates.filter((template) => template.category === item).length;
              return (
                <button
                  key={item}
                  onClick={() => setCategory(item)}
                  className={cn(
                    "flex h-[30px] w-full cursor-pointer items-center gap-2 rounded-[7px] px-2.5 text-left text-[12.5px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)]",
                    active && "bg-[var(--st-accent-soft)] font-[650] text-[var(--st-fg)]",
                  )}
                >
                  <span className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap">{item}</span>
                  <span className="st-mono text-[10.5px] text-[var(--st-fg-faint)]">{count}</span>
                </button>
              );
            })}
          </div>
        </aside>

        <section className="grid min-w-0 flex-1 grid-cols-[minmax(220px,0.86fr)_minmax(250px,1.14fr)]">
          <div className="flex min-w-0 flex-col border-r border-[var(--st-border)]">
            <div className="flex h-[56px] shrink-0 items-center gap-3 border-b border-[var(--st-border)] bg-[var(--st-bar)] px-4">
              <div className="relative min-w-0 flex-1">
                <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--st-fg-faint)]">
                  <SearchIcon size={14} />
                </span>
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  autoFocus
                  placeholder="Search templates"
                  className="h-[32px] w-full rounded-[7px] border border-[var(--st-input-border)] bg-[var(--st-input-bg)] pl-[30px] pr-2.5 text-[12.5px] text-[var(--st-fg)] outline-none"
                />
              </div>
            </div>

            <div className="flex h-[44px] shrink-0 items-center gap-2 border-b border-[var(--st-border)] px-4">
              <span className="shrink-0 text-[10.5px] font-bold tracking-[0.06em] text-[var(--st-fg-muted)]">RECENT</span>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                {recentTemplates.length > 0 ? (
                  recentTemplates.slice(0, 4).map((template) => (
                    <button
                      key={template.id}
                      onClick={() => setSelectedTemplateId(template.id)}
                      onDoubleClick={() => onInsert(template)}
                      className={cn(
                        "shrink-0 cursor-pointer rounded-[6px] px-2 py-1 text-[11.5px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]",
                        selectedTemplate?.id === template.id && "bg-[var(--st-accent-soft)] text-[var(--st-fg)]",
                      )}
                    >
                      {template.title}
                    </button>
                  ))
                ) : (
                  <span className="text-[11.5px] text-[var(--st-fg-faint)]">No recent templates</span>
                )}
              </div>
            </div>

            <div data-testid="sql-template-list" className="min-h-0 flex-1 overflow-y-auto p-2.5">
              {filteredTemplates.length === 0 ? (
                <p className="flex h-full items-center justify-center text-[12.5px] text-[var(--st-fg-faint)]">
                  No templates found.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {filteredTemplates.map((template) => {
                    const active = selectedTemplate?.id === template.id;
                    const favorite = favoriteSet.has(template.id);
                    return (
                      <button
                        key={template.id}
                        onClick={() => setSelectedTemplateId(template.id)}
                        onDoubleClick={() => onInsert(template)}
                        className={cn(
                          "group flex w-full cursor-pointer items-start gap-2 rounded-[7px] border border-transparent px-2.5 py-2 text-left transition-colors duration-100 hover:border-[var(--st-border)] hover:bg-[var(--st-row-hover)]",
                          active && "border-[var(--st-accent)]/45 bg-[var(--st-accent-soft)]",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12.5px] font-[650] text-[var(--st-fg)]">
                              {template.title}
                            </span>
                            {favorite && <span className="shrink-0 text-[var(--st-accent)]"><PinIcon size={11} /></span>}
                          </span>
                          <span className="mt-1 block line-clamp-2 text-[11.5px] leading-4 text-[var(--st-fg-muted)]">
                            {template.description}
                          </span>
                        </span>
                        <span className="st-mono shrink-0 rounded-[5px] bg-[var(--st-neutral-bg)] px-1.5 py-px text-[9.5px] text-[var(--st-fg-faint)]">
                          {template.category.split(" ")[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex min-w-0 flex-col">
            <div className="flex h-[56px] shrink-0 items-center gap-3 border-b border-[var(--st-border)] bg-[var(--st-bar)] px-4">
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px] font-[700] text-[var(--st-fg)]">Template Preview</div>
                <div className="text-[11px] text-[var(--st-fg-faint)]">Placeholders are editable after insert</div>
              </div>
              <StudioTooltip label="Close templates">
                <button
                  onClick={onClose}
                  className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[7px] text-[var(--st-fg-muted)] hover:bg-[var(--st-row-hover)] hover:text-[var(--st-fg)]"
                  aria-label="Close templates"
                >
                  <XIcon />
                </button>
              </StudioTooltip>
            </div>

            <div data-testid="sql-template-preview" className="min-h-0 flex-1 overflow-y-auto p-4">
              {selectedTemplate ? (
                <div key={selectedTemplate.id} className="st-template-preview flex min-h-full flex-col gap-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <h3 className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[15px] font-[720] text-[var(--st-fg)]">
                          {selectedTemplate.title}
                        </h3>
                        <span className="shrink-0 rounded-[5px] bg-[var(--st-accent-soft)] px-1.5 py-px text-[9.5px] font-bold tracking-[0.03em] text-[var(--st-accent)]">
                          {selectedTemplate.category}
                        </span>
                      </div>
                      <p className="mt-2 text-[12.5px] leading-5 text-[var(--st-fg-muted)]">{selectedTemplate.description}</p>
                    </div>
                    <StudioTooltip label={favoriteSet.has(selectedTemplate.id) ? "Unpin template" : "Pin template"}>
                      <button
                        onClick={() => onToggleFavorite(selectedTemplate.id)}
                        className={cn(
                          "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[7px] hover:bg-[var(--st-row-hover)]",
                          favoriteSet.has(selectedTemplate.id) ? "text-[var(--st-accent)]" : "text-[var(--st-fg-faint)]",
                        )}
                        aria-label={favoriteSet.has(selectedTemplate.id) ? "Unpin template" : "Pin template"}
                      >
                        <PinIcon />
                      </button>
                    </StudioTooltip>
                  </div>

                  <div className="min-h-0 flex-1">
                    <div className="mb-2 text-[10.5px] font-bold tracking-[0.06em] text-[var(--st-fg-muted)]">SYNTAX</div>
                    <pre className="st-mono max-h-[420px] min-h-[190px] overflow-auto whitespace-pre-wrap rounded-[8px] border border-[var(--st-border)] bg-[var(--st-input-bg)] px-3 py-3 text-[12px] leading-5 text-[var(--st-fg)]">
                      {sqlTemplatePreview(selectedTemplate.snippet)}
                    </pre>
                  </div>
                </div>
              ) : (
                <p className="flex h-full items-center justify-center text-[12.5px] text-[var(--st-fg-faint)]">
                  Select a template to preview it.
                </p>
              )}
            </div>

            <div className="flex h-[58px] shrink-0 items-center justify-between border-t border-[var(--st-border)] bg-[var(--st-bar)] px-4">
              <span className="st-mono overflow-hidden text-ellipsis whitespace-nowrap text-[11px] text-[var(--st-fg-faint)]">
                {selectedTemplate ? selectedTemplate.id : "no-template"}
              </span>
              <button
                onClick={() => selectedTemplate && onInsert(selectedTemplate)}
                disabled={!selectedTemplate}
                className="inline-flex h-[32px] cursor-pointer items-center rounded-[7px] bg-[var(--st-accent)] px-4 text-[12px] font-semibold text-white hover:brightness-[1.08] disabled:cursor-default disabled:opacity-50"
              >
                Insert
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
