const count = (n: number) => n.toLocaleString("en-US");

/** The toast after an export. `rows` is what the server put in the file, null when it didn't say. */
export function exportMessage(input: { fileName: string; rows: number | null; total: number; hasBinary: boolean }): string {
  const { fileName, rows, total, hasBinary } = input;
  const saved =
    rows === null
      ? `Exported ${fileName}`
      : rows < total
        ? `Exported the first ${count(rows)} of ${count(total)} rows to ${fileName}`
        : `Exported ${fileName} (${count(rows)} row${rows === 1 ? "" : "s"})`;
  return hasBinary ? `${saved}. Binary columns are left out` : saved;
}
