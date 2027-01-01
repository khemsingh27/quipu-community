import { Writable } from "node:stream";
import { format } from "node:util";

// stdout is the MCP protocol channel: one stray byte (a console.log, a
// library banner) breaks the client's JSON parsing. So the real stdout is
// captured ONCE here and handed only to the protocol transport; afterwards
// process.stdout.write and console.log/info/debug are redirected to stderr.

export function protectStdout(): Writable {
  const realWrite = process.stdout.write.bind(process.stdout) as (chunk: unknown, cb?: (err?: Error | null) => void) => boolean;

  const protocolChannel = new Writable({
    write(chunk, _encoding, callback) {
      realWrite(chunk, callback);
    },
  });

  const toStderr = (text: string): void => {
    try {
      process.stderr.write(`[quipu-mcp] (stray stdout) ${text.slice(0, 2000)}\n`);
    } catch {
      // ignore
    }
  };

  (process.stdout as { write: unknown }).write = (chunk: unknown, encodingOrCb?: unknown, cb?: unknown): boolean => {
    const text = typeof chunk === "string" ? chunk : Buffer.isBuffer(chunk) || chunk instanceof Uint8Array ? Buffer.from(chunk).toString("utf8") : String(chunk);
    toStderr(text.trimEnd());
    const done = typeof encodingOrCb === "function" ? encodingOrCb : typeof cb === "function" ? cb : undefined;
    if (done) (done as () => void)();
    return true;
  };
  for (const method of ["log", "info", "debug", "dir", "table"] as const) {
    (console as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => toStderr(format(...args));
  }
  return protocolChannel;
}
