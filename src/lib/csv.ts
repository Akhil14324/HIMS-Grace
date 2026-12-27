/** Reading and writing small CSV files, as Excel saves them. Pure. */

export interface CsvRow {
  /** Where the row starts in the file, for telling people. */
  line: number;
  cells: string[];
}

/** Rows that are not empty. Handles quotes, commas and line breaks inside quotes, and Excel's leading mark. */
export function parseCsv(text: string): CsvRow[] {
  const rows: CsvRow[] = [];
  let row: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  const source = text.replace(/^\uFEFF/, "");
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push({ line: start, cells: row.map((c) => c.trim()) });
    row = [];
    cell = "";
    start = line;
  };
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ""; } else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\n") endRow();
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) endRow();
  return rows;
}

/** A spreadsheet runs a cell that starts like a formula, so such text gets a leading apostrophe. */
const cellOf = (value: string | number | null | undefined) => {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

export const toCsv = (rows: (string | number | null | undefined)[][]) => `\uFEFF${rows.map((r) => r.map(cellOf).join(",")).join("\r\n")}\r\n`;
