// Storage for zustand's persist middleware: the browser's localStorage, or a
// stand-in that saves nothing when there is no window (server rendering).
// `window` is checked on every call, not when the module loads.
export function storage() {
  if (typeof window === "undefined") {
    return {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
  }
  return window.localStorage;
}
