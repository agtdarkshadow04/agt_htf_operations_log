/**
 * Reading the HTF Google Sheet's CSV downloads for the Admin's import (#11, docs/PLAN.md §6.1 item 7). Pure: the
 * server parses the upload with `parseCsv()`, reads it here, and stores the rows; nothing is guessed. Any problem
 * refuses the whole import, so the Admin fixes the sheet and downloads it again.
 *
 * Every tab of the sheet works, because columns are found by their header names (trimmed, any case, in any order):
 * ProcessingLogs (with `Publish?` and `Admin Notes`), the published ProcessedLogs CSV, and Form Responses 1 (no
 * `Publish?`: every row is imported as submitted). Values are kept verbatim, leading spaces included, so the published
 * CSV comes out as the sheet published it; only the significance, event type and galaxy are stored in their canonical
 * spelling.
 */
import { canonicalGalaxy, isEventType, isGalacticCoordinates, isIsoDate, isSignificance, normalizeName } from './logFields';
import type { CsvLog } from './processedLogsCsv';
import { fromSheetDate } from './processedLogsCsv';
import { LOG_LIMITS, safeHttpUrl } from './validation';

/** The sheet's header names, trimmed. */
export const SHEET_COLUMNS = {
  publish: 'Publish?',
  adminNotes: 'Admin Notes',
  startDate: 'Start Date',
  significance: 'Significance',
  region: 'Region',
  system: 'System',
  planet: 'Planet',
  body: 'Body Text (1500 characters max.)',
  mentionedTravellers: 'Mentioned Traveller(s)',
  endDate: 'End Date',
  title: 'Title (4-6 words)',
  galaxy: 'Galaxy',
  eventType: 'Event Type',
  reportingTraveller: 'Reporting Traveller',
  coordinates: 'Galactic Coordinates',
  image1: 'Image 1',
  image2: 'Image 2',
  image3: 'Image 3',
  link1: 'Link 1',
  link2: 'Link 2',
  link3: 'Link 3',
  link4: 'Link 4',
  link5: 'Link 5',
  image1Caption: 'Image 1 Caption',
  image2Caption: 'Image 2 Caption',
  image3Caption: 'Image 3 Caption',
  image1Credit: 'Image 1 Credit',
  image2Credit: 'Image 2 Credit',
  image3Credit: 'Image 3 Credit',
  mentionedCivilizations: 'Mentioned Civilization(s)',
} as const;
type ColumnKey = keyof typeof SHEET_COLUMNS;

/** Columns a file must have; the others are empty when missing. */
const REQUIRED_COLUMNS: ColumnKey[] = ['startDate', 'significance', 'body', 'title', 'galaxy', 'eventType', 'reportingTraveller'];

/** The header is looked for in the first rows only (the sheet puts it in row 2). */
const HEADER_SEARCH_ROWS = 10;

export const IMPORT_PROBLEM_CODES = [
  'no_header', 'missing_column', 'required', 'invalid_date', 'end_before_start', 'not_allowed', 'invalid_url',
  'invalid_coordinates', 'too_long', 'starts_with_equals', 'invalid_publish', 'duplicate_row',
] as const;
export type ImportProblemCode = (typeof IMPORT_PROBLEM_CODES)[number];

/** A problem in the file: its 1-based row in the file and the sheet's column name (empty for the whole row or file). */
export interface ImportProblem { row: number; column: string; code: ImportProblemCode }

export type ImportStatus = 'published' | 'rejected' | 'submitted';

/** A row that can be imported. */
export interface SheetRow {
  /** The 1-based row in the file. */
  row: number;
  /** `Y` → published, `N` → rejected, empty → submitted (waiting for review). */
  status: ImportStatus;
  /** The sheet's `Admin Notes`, kept as a private review note. */
  adminNote: string;
  log: CsvLog;
  /** Identifies the row across imports: its start date, title and reporting traveller. */
  key: string;
}

export interface SheetReadResult {
  /** Data rows in the file (empty rows are skipped), with or without problems. */
  dataRows: number;
  rows: SheetRow[];
  problems: ImportProblem[];
  /** Header names the import does not use (such as `Timestamp`). */
  ignoredColumns: string[];
}

const comparable = (name: string) => name.trim().toLowerCase();

/**
 * A date as the sheet's downloads write it: `01-Jun-2026` (the published CSV), `6/1/2026` (month first, as the sheet
 * shows dates) or `2026-06-01`. Null for anything else.
 */
export function parseSheetDate(value: string): string | null {
  const text = value.trim();
  if (isIsoDate(text)) return text;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (us) {
    const iso = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
    return isIsoDate(iso) ? iso : null;
  }
  return fromSheetDate(text);
}

/** The key of a row: what makes two rows the same log, whatever else changed. */
export const importKey = (startDate: string, title: string, reportingTraveller: string): string =>
  JSON.stringify([startDate, normalizeName(title), normalizeName(reportingTraveller)]);

const codePoints = (value: string) => [...value].length;

/** Reads the parsed rows of a sheet download. */
export function readSheet(cells: readonly (readonly string[])[]): SheetReadResult {
  const problems: ImportProblem[] = [];
  const headerIndex = cells.slice(0, HEADER_SEARCH_ROWS).findIndex((row) => {
    const names = row.map(comparable);
    return names.includes(comparable(SHEET_COLUMNS.startDate)) && names.includes(comparable(SHEET_COLUMNS.title));
  });
  if (headerIndex < 0) return { dataRows: 0, rows: [], problems: [{ row: 1, column: '', code: 'no_header' }], ignoredColumns: [] };

  const header = cells[headerIndex];
  const headerRow = headerIndex + 1;
  const positions = new Map<ColumnKey, number>();
  const known = new Map(Object.entries(SHEET_COLUMNS).map(([key, name]) => [comparable(name), key as ColumnKey]));
  const ignoredColumns: string[] = [];
  header.forEach((name, index) => {
    const key = known.get(comparable(name));
    if (key && !positions.has(key)) positions.set(key, index);
    else if (name.trim()) ignoredColumns.push(name.trim());
  });
  for (const key of REQUIRED_COLUMNS) {
    if (!positions.has(key)) problems.push({ row: headerRow, column: SHEET_COLUMNS[key], code: 'missing_column' });
  }
  if (problems.length > 0) return { dataRows: 0, rows: [], problems, ignoredColumns };

  const rows: SheetRow[] = [];
  const seen = new Set<string>();
  let dataRows = 0;
  cells.slice(headerIndex + 1).forEach((line, offset) => {
    if (line.every((cell) => cell.trim() === '')) return;
    dataRows += 1;
    const row = headerRow + 1 + offset;
    const before = problems.length;
    const problem = (key: ColumnKey | '', code: ImportProblemCode) =>
      problems.push({ row, column: key ? SHEET_COLUMNS[key] : '', code });
    const value = (key: ColumnKey) => {
      const index = positions.get(key);
      return index === undefined ? '' : line[index] ?? '';
    };
    const text = (key: ColumnKey, max: number, options: { required?: boolean; formula?: boolean } = {}) => {
      const raw = value(key);
      if (options.required && raw.trim() === '') problem(key, 'required');
      else if (codePoints(raw.trim()) > max) problem(key, 'too_long');
      else if (options.formula && raw.trim().startsWith('=')) problem(key, 'starts_with_equals');
      return raw;
    };
    const url = (key: ColumnKey) => {
      const raw = value(key);
      if (raw.trim() && (codePoints(raw.trim()) > LOG_LIMITS.link || !safeHttpUrl(raw.trim()))) problem(key, 'invalid_url');
      return raw;
    };
    const date = (key: ColumnKey, required: boolean) => {
      const raw = value(key);
      if (raw.trim() === '') {
        if (required) problem(key, 'required');
        return '';
      }
      const iso = parseSheetDate(raw);
      if (!iso) problem(key, 'invalid_date');
      return iso ?? '';
    };
    const controlled = (key: ColumnKey, canonical: (raw: string) => string | null) => {
      const raw = value(key).trim();
      if (!raw) { problem(key, 'required'); return ''; }
      const result = canonical(raw);
      if (!result) problem(key, 'not_allowed');
      return result ?? '';
    };

    const publish = value('publish').trim().toUpperCase();
    if (publish !== '' && publish !== 'Y' && publish !== 'N') problem('publish', 'invalid_publish');
    const startDate = date('startDate', true);
    const endDate = date('endDate', false);
    if (startDate && endDate && endDate < startDate) problem('endDate', 'end_before_start');
    const coordinates = value('coordinates');
    if (coordinates.trim() && !isGalacticCoordinates(coordinates.trim())) problem('coordinates', 'invalid_coordinates');
    const title = text('title', LOG_LIMITS.title, { required: true, formula: true });
    const reportingTraveller = text('reportingTraveller', LOG_LIMITS.traveller, { required: true, formula: true });
    const log: CsvLog = {
      startDate,
      endDate,
      significance: controlled('significance', (raw) => (isSignificance(raw) ? raw : null)),
      region: text('region', LOG_LIMITS.place),
      system: text('system', LOG_LIMITS.place),
      planet: text('planet', LOG_LIMITS.place),
      body: text('body', LOG_LIMITS.body, { required: true }),
      mentionedTravellers: text('mentionedTravellers', LOG_LIMITS.names, { formula: true }),
      title,
      galaxy: controlled('galaxy', canonicalGalaxy),
      eventType: controlled('eventType', (raw) => (isEventType(raw) ? raw : null)),
      reportingTraveller,
      coordinates,
      mentionedCivilizations: text('mentionedCivilizations', LOG_LIMITS.names, { formula: true }),
      links: [url('link1'), url('link2'), url('link3'), url('link4'), url('link5')],
      images: ([['image1', 'image1Caption', 'image1Credit'], ['image2', 'image2Caption', 'image2Credit'], ['image3', 'image3Caption', 'image3Credit']] as const)
        .map(([image, caption, credit]) => ({
          url: url(image),
          caption: text(caption, LOG_LIMITS.caption, { formula: true }),
          credit: text(credit, LOG_LIMITS.caption, { formula: true }),
        })),
    };
    const adminNote = value('adminNotes');
    if (problems.length > before) return;
    const key = importKey(startDate, title, reportingTraveller);
    if (seen.has(key)) { problem('', 'duplicate_row'); return; }
    seen.add(key);
    rows.push({ row, status: publish === 'Y' ? 'published' : publish === 'N' ? 'rejected' : 'submitted', adminNote, log, key });
  });
  return { dataRows, rows, problems, ignoredColumns };
}
