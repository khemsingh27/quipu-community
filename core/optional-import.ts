// pg/mysql2/better-sqlite3/ssh2 are optional peerDependencies (see
// ../package.json) — a host that only ever connects to Postgres shouldn't
// need mysql2 or better-sqlite3 installed at all.
//
// A plain `await import("pg")` is still a literal specifier, and bundlers
// (webpack/Turbopack — what the dev harness and any Next.js host run on)
// statically resolve literal import() targets to build their module graph,
// even though the syntax is "dynamic". If the package isn't installed, the
// bundler fails the whole route's compilation at build/dev-server time —
// not just the code path that actually needed it, which defeats the entire
// point of making these optional.
//
// Building the import() call through `new Function` hides the specifier
// from that static analysis; Node still resolves it for real when the
// function is actually invoked, so a genuinely-missing package only ever
// surfaces as a runtime rejection — which every caller here already wraps
// in a try/catch that turns it into a short, specific StudioError.
//
// IMPORTANT: only ever pass a BARE package specifier ("pg", not
// "../drivers/executors/postgres"). Bare specifiers resolve by walking up
// node_modules from wherever this code is actually executing, which works
// under a bundler; a relative specifier would be resolved against the
// bundler's own compiled-output location (e.g. .next/dev/server/chunks/…),
// not the real source tree, and reliably fails to find anything.
const dynamicImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<unknown>;

export function optionalImport<T>(specifier: string): Promise<T> {
  return dynamicImport(specifier) as Promise<T>;
}
