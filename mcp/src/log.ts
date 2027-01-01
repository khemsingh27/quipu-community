import { redactForLog } from "./runtime";

// Diagnostics go to stderr, never stdout (stdout is the protocol channel).
// Callers pass short fixed phrases and error codes; redactForLog masks any
// known password as a last line of defence.

let realStderrWrite: (chunk: string) => void = (chunk) => void process.stderr.write(chunk);

export function log(message: string): void {
  try {
    realStderrWrite(`[quipu-mcp] ${redactForLog(message).slice(0, 2000)}\n`);
  } catch {
    // stderr gone: nothing sensible left to do
  }
}
