/**
 * RFC 4180 CSV, as Google Sheets writes it (docs/PLAN.md §5): rows separated by CRLF, no line break after the last
 * row, a cell quoted only when it contains a comma, a quote, CR or LF, quotes doubled. Shared by the published CSV
 * (#8) and the sheet import (#11). Pure, no DOM.
 */

const NEEDS_QUOTES = /[",\r\n]/;

/** One cell: quoted only when it has to be. Values are written as they are, never neutralized (§5). */
export function csvCell(value: string): string {
  return NEEDS_QUOTES.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

/** Rows joined with CRLF, without a final line break. */
export function writeCsv(rows: readonly (readonly string[])[]): string {
  return rows.map((row) => row.map(csvCell).join(',')).join('\r\n');
}

/** A CSV text that is not well formed; `row` and `column` are 1-based. */
export class CsvSyntaxError extends Error {
  constructor(readonly reason: 'unclosed_quote' | 'stray_quote', readonly row: number, readonly column: number) {
    super(`CSV syntax error (${reason}) at row ${row}, column ${column}.`);
  }
}

/**
 * Parses CSV text into rows of cells. Rows may end with CRLF, LF or CR; line breaks inside quoted cells are kept as
 * they are. A final line break does not add an empty row. A quote inside an unquoted cell, text after a closing quote
 * and an unclosed quote are errors: nothing is guessed. A leading byte order mark is the caller's to remove.
 */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let i = 0;
  const endCell = () => { row.push(cell); cell = ''; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  while (i < text.length) {
    const char = text[i];
    if (char === '"' && cell === '') {
      const startRow = rows.length + 1;
      const startColumn = row.length + 1;
      i += 1;
      for (;;) {
        if (i >= text.length) throw new CsvSyntaxError('unclosed_quote', startRow, startColumn);
        if (text[i] === '"') {
          if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
          i += 1;
          break;
        }
        cell += text[i];
        i += 1;
      }
      const next = text[i];
      if (next !== undefined && next !== ',' && next !== '\r' && next !== '\n') {
        throw new CsvSyntaxError('stray_quote', startRow, startColumn);
      }
      continue;
    }
    if (char === '"') throw new CsvSyntaxError('stray_quote', rows.length + 1, row.length + 1);
    if (char === ',') { endCell(); i += 1; continue; }
    if (char === '\r' || char === '\n') {
      endRow();
      i += char === '\r' && text[i + 1] === '\n' ? 2 : 1;
      continue;
    }
    cell += char;
    i += 1;
  }
  if (cell !== '' || row.length > 0 || (text.length > 0 && text[text.length - 1] === '"')) endRow();
  return rows;
}
