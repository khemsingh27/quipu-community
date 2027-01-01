// CodeMirror styling for the SQL editor: the syntax token colours and the
// editor theme. Every colour is a --st-* CSS variable, so the editor follows
// the studio theme.

import { HighlightStyle } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView } from "@codemirror/view";

// Explicit token colours from the theme's own palette. Without this,
// CodeMirror falls back to its default *light-theme* highlight (dark purple
// keywords, dark green numbers), which is close to invisible on the dark
// input background.
export const sqlHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: "var(--st-syn-keyword)", fontWeight: "600" },
  { tag: [tags.typeName, tags.standard(tags.typeName), tags.className], color: "var(--st-syn-type)" },
  { tag: [tags.string, tags.special(tags.string)], color: "var(--st-syn-string)" },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: "var(--st-syn-number)" },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: "var(--st-syn-comment)", fontStyle: "italic" },
  { tag: [tags.operator, tags.punctuation, tags.separator, tags.bracket], color: "var(--st-syn-operator)" },
  { tag: [tags.variableName, tags.propertyName, tags.name], color: "var(--st-fg)" },
  { tag: [tags.function(tags.variableName), tags.standard(tags.name)], color: "var(--st-syn-type)" },
]);

/** `height` is the editor's own box height — the console and the per-table panel size their editors differently. */
export function createSqlEditorTheme(height: string) {
  return EditorView.theme({
    "&": {
      height,
      backgroundColor: "var(--st-input-bg)",
      color: "var(--st-fg)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-scroller": {
      fontFamily: "var(--st-mono)",
      fontSize: "13px",
      lineHeight: "1.6",
    },
    ".cm-content": {
      minHeight: height,
      padding: "12px 0",
      // The accent blue, not --st-fg (near-white, #e8e8ec) — that blinked
      // at near-max contrast against the near-black input background in
      // dark mode (#111114), which reads as a harsh flicker rather than a
      // normal cursor. Still easy to locate, without the glare.
      caretColor: "var(--st-accent)",
    },
    ".cm-line": {
      padding: "0 15px 0 7px",
    },
    ".cm-gutters": {
      backgroundColor: "var(--st-input-bg)",
      borderRight: "1px solid var(--st-border)",
      color: "var(--st-fg-faint)",
    },
    // Translucent on purpose: the selection is painted on a layer behind the
    // text lines, so an opaque line background (--st-row-hover is opaque in
    // the light theme) would hide the selection on the caret's own line.
    ".cm-activeLine, .cm-activeLineGutter": {
      backgroundColor: "var(--st-editor-line)",
    },
    // The cursor CodeMirror actually draws and animates is this element,
    // not the native text caret — drawSelection() (on by basicSetup default)
    // hides the real one (caret-color: transparent !important) and paints
    // its own, so caret-color above never controlled what you see. Left at
    // CodeMirror's own default this is a near-white ~#DDDDDD line — a
    // harsh, glaring blink against --st-input-bg's near-black in dark mode.
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--st-accent)",
    },
    ".cm-placeholder": {
      color: "var(--st-fg-faint)",
    },
    // !important: with theme="none" CodeMirror applies its built-in *light*
    // selection colours (#d7d4f0 focused / #d9d9d9 blurred) through selectors
    // more specific than any theme rule can match — light lavender behind the
    // near-white dark-mode text made selected code unreadable.
    ".cm-selectionBackground": {
      backgroundColor: "var(--st-editor-sel-blur) !important",
    },
    "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
      backgroundColor: "var(--st-editor-sel) !important",
    },
    ".cm-selectionMatch": {
      backgroundColor: "var(--st-accent-soft)",
    },
    ".cm-matchingBracket": {
      backgroundColor: "var(--st-accent-soft)",
      color: "var(--st-fg)",
    },
    ".cm-tooltip": {
      border: "1px solid var(--st-border-s)",
      borderRadius: "8px",
      backgroundColor: "var(--st-pal-bg)",
      color: "var(--st-fg)",
      boxShadow: "var(--st-card-shadow)",
    },
    ".cm-tooltip-autocomplete > ul": {
      fontFamily: "var(--st-mono)",
      fontSize: "12px",
      maxHeight: "280px",
    },
    ".cm-tooltip-autocomplete ul li": {
      padding: "4px 8px",
    },
    ".cm-tooltip-autocomplete ul li[aria-selected]": {
      backgroundColor: "var(--st-accent-soft)",
      color: "var(--st-fg)",
    },
    ".cm-completionDetail": {
      color: "var(--st-fg-muted)",
      marginLeft: "10px",
    },
    ".cm-diagnostic": {
      borderLeft: "3px solid var(--st-warn)",
    },
  });
}
