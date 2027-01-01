"use client";

import { forwardRef, useMemo, useRef } from "react";
import CodeMirror, { type ReactCodeMirrorRef } from "@uiw/react-codemirror";
import {
  acceptCompletion,
  autocompletion,
  completionStatus,
  currentCompletions,
  hasNextSnippetField,
  hasPrevSnippetField,
  nextSnippetField,
  prevSnippetField,
  selectedCompletionIndex,
  setSelectedCompletion,
  startCompletion,
} from "@codemirror/autocomplete";
import { MySQL, PostgreSQL, SQLite, sql as sqlLanguage } from "@codemirror/lang-sql";
import { linter, lintGutter } from "@codemirror/lint";
import { Prec, type Extension } from "@codemirror/state";
import { indentLess, indentMore, toggleComment } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import { EditorView, keymap } from "@codemirror/view";
import { applyHighlightedCompletion } from "./applyHighlightedCompletion";
import { buildSqlNamespace, createSqlCompletionSource } from "./completion";
import { createSqlEditorTheme, sqlHighlightStyle } from "./sqlTheme";
import { lintSql } from "./sqlLint";
import { useStudio } from "../state/store";
import type { AllSchemaModel } from "./schemaTypes";

// The one SQL editor in the app: schema-aware completions, the SQL linter,
// and the shared keymap (⌘⏎ run, ⇧⌥F format, ⌘/ comment, ⌃Space complete,
// Tab accept-completion/next-snippet-field). Used by both the full console
// (ui/sql/SqlView.tsx) and the per-table query panel (ui/table/TableSqlPanel.tsx) so
// the two can never drift apart in what they can complete.
//
// Callbacks are read through a ref inside the keymap rather than captured in
// the extensions memo: the memo would otherwise be rebuilt — reconfiguring
// CodeMirror — on every keystroke, since `canRun` and the run closure both
// change with the query text.

export const SqlEditor = forwardRef<
  ReactCodeMirrorRef,
  {
    value: string;
    onChange: (value: string) => void;
    /** Tables/columns offered as completions — from GET /schema. */
    models: AllSchemaModel[];
    /** Ranks this table's columns above every other table's, before any FROM clause exists. */
    preferredTable?: string;
    height?: string;
    placeholder?: string;
    ariaLabel?: string;
    lineNumbers?: boolean;
    /** ⌘⏎. Ignored while `canRun` is false. */
    onRun?: () => void;
    canRun?: boolean;
    /** ⇧⌥F. Omit to leave the shortcut unbound. */
    onFormat?: () => void;
  }
>(function SqlEditor(
  { value, onChange, models, preferredTable, height = "130px", placeholder, ariaLabel = "SQL query editor", lineNumbers = true, onRun, canRun = true, onFormat },
  ref,
) {
  const latest = useRef({ onRun, canRun, onFormat });
  latest.current = { onRun, canRun, onFormat };
  const engine = useStudio((s) => s.engine);

  const extensions = useMemo<Extension[]>(
    () => [
      sqlLanguage({ dialect: engine === "mysql" ? MySQL : engine === "sqlite" ? SQLite : PostgreSQL, schema: buildSqlNamespace(models), upperCaseKeywords: true }),
      autocompletion({
        override: [createSqlCompletionSource(models, engine, preferredTable)],
        activateOnTyping: true,
        activateOnTypingDelay: 60,
        closeOnBlur: false,
        maxRenderedOptions: 90,
        selectOnOpen: true,
      }),
      lintGutter(),
      linter(lintSql, { delay: 350 }),
      createSqlEditorTheme(height),
      syntaxHighlighting(sqlHighlightStyle),
      EditorView.contentAttributes.of({ "aria-label": ariaLabel, spellcheck: "false" }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              const { onRun: runNow, canRun: allowed } = latest.current;
              if (!runNow || !allowed) return false;
              runNow();
              return true;
            },
          },
          {
            key: "Shift-Alt-f",
            run: () => {
              const { onFormat: format } = latest.current;
              if (!format) return false;
              format();
              return true;
            },
          },
          {
            key: "Mod-/",
            run: toggleComment,
          },
          {
            key: "Ctrl-Space",
            run: startCompletion,
          },
          {
            key: "Tab",
            run: (view) => {
              if (completionStatus(view.state) === "active") {
                if (selectedCompletionIndex(view.state) == null && currentCompletions(view.state).length > 0) {
                  view.dispatch({ effects: setSelectedCompletion(0) });
                }
                if (acceptCompletion(view) || applyHighlightedCompletion(view)) return true;
              }
              if (hasNextSnippetField(view.state)) return nextSnippetField(view);
              return indentMore(view);
            },
            shift: (view) => {
              if (hasPrevSnippetField(view.state)) return prevSnippetField(view);
              return indentLess(view);
            },
          },
        ]),
      ),
    ],
    [models, engine, preferredTable, height, ariaLabel],
  );

  return (
    <CodeMirror
      ref={ref}
      value={value}
      height={height}
      theme="none"
      basicSetup={{
        lineNumbers,
        highlightActiveLineGutter: lineNumbers,
        foldGutter: lineNumbers,
        dropCursor: true,
        allowMultipleSelections: true,
        indentOnInput: true,
        bracketMatching: true,
        closeBrackets: true,
        autocompletion: false,
        rectangularSelection: true,
        crosshairCursor: true,
        highlightActiveLine: true,
        highlightSelectionMatches: true,
        closeBracketsKeymap: true,
        searchKeymap: true,
        foldKeymap: true,
        completionKeymap: false,
        lintKeymap: true,
        tabSize: 2,
      }}
      indentWithTab={false}
      extensions={extensions}
      onChange={onChange}
      placeholder={placeholder}
    />
  );
});
