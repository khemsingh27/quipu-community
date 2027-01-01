type ClassValue = string | number | null | false | undefined;

/** Minimal className joiner — filters out falsy values. */
export function cn(...classes: ClassValue[]): string {
  return classes.filter(Boolean).join(" ");
}
