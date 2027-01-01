// Linter for the SQL editor. One pass over the text tracks quotes and
// comments and reports unmatched parentheses, unclosed quotes and unclosed
// block comments. It does not parse SQL.

import type { Diagnostic } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";

export function lintSql(view: EditorView): Diagnostic[] {
  const doc = view.state.doc.toString();
  const diagnostics: Diagnostic[] = [];
  const parens: number[] = [];
  let state: "normal" | "single" | "double" | "lineComment" | "blockComment" = "normal";
  let start = 0;

  for (let i = 0; i < doc.length; i += 1) {
    const ch = doc[i];
    const next = doc[i + 1];
    if (state === "lineComment") {
      if (ch === "\n") state = "normal";
      continue;
    }
    if (state === "blockComment") {
      if (ch === "*" && next === "/") {
        state = "normal";
        i += 1;
      }
      continue;
    }
    if (state === "single") {
      if (ch === "'" && next === "'") {
        i += 1;
      } else if (ch === "'") {
        state = "normal";
      }
      continue;
    }
    if (state === "double") {
      if (ch === '"' && next === '"') {
        i += 1;
      } else if (ch === '"') {
        state = "normal";
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      state = "lineComment";
      i += 1;
    } else if (ch === "/" && next === "*") {
      state = "blockComment";
      start = i;
      i += 1;
    } else if (ch === "'") {
      state = "single";
      start = i;
    } else if (ch === '"') {
      state = "double";
      start = i;
    } else if (ch === "(") {
      parens.push(i);
    } else if (ch === ")") {
      if (parens.length) {
        parens.pop();
      } else {
        diagnostics.push({ from: i, to: i + 1, severity: "error", source: "SQL", message: "Unmatched closing parenthesis" });
      }
    }
  }

  if (state === "single" || state === "double") {
    diagnostics.push({ from: start, to: doc.length, severity: "error", source: "SQL", message: "Unclosed string or identifier quote" });
  } else if (state === "blockComment") {
    diagnostics.push({ from: start, to: doc.length, severity: "warning", source: "SQL", message: "Unclosed block comment" });
  }
  for (const pos of parens) {
    diagnostics.push({ from: pos, to: pos + 1, severity: "warning", source: "SQL", message: "Unclosed opening parenthesis" });
  }
  return diagnostics;
}
