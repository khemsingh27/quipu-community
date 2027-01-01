// Applies the completion that is highlighted in the open autocomplete list. It
// replaces the selection, or else the word before the caret. The editor's Tab
// key calls it after the built-in acceptCompletion.

import { completionStatus, currentCompletions, selectedCompletionIndex } from "@codemirror/autocomplete";
import type { EditorView } from "@codemirror/view";

function currentCompletionRange(view: EditorView): { from: number; to: number } {
  const selection = view.state.selection.main;
  if (!selection.empty) return { from: selection.from, to: selection.to };
  const to = selection.head;
  const line = view.state.doc.lineAt(to);
  const prefix = line.text.slice(0, to - line.from);
  const match = /[A-Za-z_][\w$]*$/.exec(prefix);
  return { from: match ? to - match[0].length : to, to };
}

export function applyHighlightedCompletion(view: EditorView): boolean {
  if (completionStatus(view.state) !== "active") return false;
  const completions = currentCompletions(view.state);
  if (completions.length === 0) return false;
  const completion = completions[selectedCompletionIndex(view.state) ?? 0];
  if (!completion) return false;
  const { from, to } = currentCompletionRange(view);
  if (typeof completion.apply === "function") {
    completion.apply(view, completion, from, to);
    return true;
  }
  const insert = completion.apply ?? completion.label;
  view.dispatch({
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    scrollIntoView: true,
  });
  return true;
}
