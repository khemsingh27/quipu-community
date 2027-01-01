/** The current local time as HH:MM:SS, used to stamp query log and history entries. */
export function nowTime(): string {
  const d = new Date();
  return [d.getHours(), d.getMinutes(), d.getSeconds()].map((n) => String(n).padStart(2, "0")).join(":");
}
