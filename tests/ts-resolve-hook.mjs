// Lets plain `node --experimental-strip-types` load the repo's TypeScript, which imports
// siblings without a file extension. Test-only; no dependency needed.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith(".") && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    for (const ending of [".ts", "/index.ts"]) {
      try {
        return await next(specifier + ending, context);
      } catch {
        /* try the next one, then the default resolution */
      }
    }
  }
  return next(specifier, context);
}
