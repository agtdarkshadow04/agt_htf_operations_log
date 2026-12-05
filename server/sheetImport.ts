/**
 * The Admin's sheet import (#11): one CSV download of the HTF Google Sheet, checked as text, parsed in memory and
 * discarded (the SEC-9 deviation, AGENTS.md), then previewed or imported in one transaction. A second import of the
 * same file adds nothing: each row's key (start date, title, reporting traveller) is stored with its log.
 */
import { CsvSyntaxError, parseCsv } from '../src/lib/csv';
import type { ImportProblem, ImportStatus } from '../src/lib/sheetImport';
import { readSheet } from '../src/lib/sheetImport';
import type { Db } from './db';
import { HttpError } from './http';
import type { UploadedFile } from './http';
import { existingImportKeys, insertLog, insertLogEvent, nextSortKey } from './repository';

/** At most 1 MiB per file (the sheet's whole archive is about 15 KB). */
export const IMPORT_MAX_BYTES = 1024 * 1024;

/** What browsers send for a `.csv` file: `application/vnd.ms-excel` on Windows with Excel installed. */
export const IMPORT_MEDIA_TYPES = ['text/csv', 'text/plain', 'application/vnd.ms-excel'] as const;

/** Problems listed in a report; the count is always complete. */
const MAX_LISTED_PROBLEMS = 200;

/** The text of an uploaded CSV file: an allowed media type, no NUL bytes, valid UTF-8; a byte order mark is ignored. */
export function importText(file: UploadedFile): string {
  const mediaType = file.mimeType.split(';')[0].trim().toLowerCase();
  if (!(IMPORT_MEDIA_TYPES as readonly string[]).includes(mediaType)) {
    throw new HttpError(400, 'invalid_csv', 'Upload the sheet downloaded as a CSV file (text/csv).');
  }
  const data = file.data ?? Buffer.alloc(0);
  if (data.includes(0)) throw new HttpError(400, 'invalid_csv', 'The file is not text.');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data);
  } catch {
    throw new HttpError(400, 'invalid_csv', 'The file is not UTF-8 text.');
  }
  return text;
}

export interface ImportLogSummary {
  row: number;
  status: ImportStatus;
  outcome: 'new' | 'already_imported';
  startDate: string;
  title: string;
  reportingTraveller: string;
}

export interface ImportReport {
  action: 'preview' | 'import';
  imported: boolean;
  /** Data rows read (empty rows are skipped). */
  rows: number;
  /** New logs by status: to be imported (preview) or imported. */
  counts: Record<ImportStatus, number>;
  alreadyImported: number;
  /** Discord announcements queued (#36). */
  announced: number;
  problemCount: number;
  problems: ImportProblem[];
  ignoredColumns: string[];
  logs: ImportLogSummary[];
}

/** Reads the text and compares it with the logs already stored. Writes nothing. */
function plan(db: Db, text: string) {
  let cells: string[][];
  try {
    cells = parseCsv(text);
  } catch (error) {
    if (error instanceof CsvSyntaxError) {
      throw new HttpError(400, 'csv_syntax', `The CSV file is malformed at row ${error.row}, column ${error.column}.`, undefined,
        { row: error.row, column: error.column });
    }
    throw error;
  }
  const sheet = readSheet(cells);
  const existing = existingImportKeys(db, sheet.rows.map((row) => row.key));
  const rows = sheet.rows.map((row) => ({ ...row, outcome: existing.has(row.key) ? 'already_imported' as const : 'new' as const }));
  return { sheet, rows };
}

function report(action: 'preview' | 'import', imported: boolean, planned: ReturnType<typeof plan>, announced = 0): ImportReport {
  const counts: Record<ImportStatus, number> = { published: 0, rejected: 0, submitted: 0 };
  for (const row of planned.rows) if (row.outcome === 'new') counts[row.status] += 1;
  return {
    action,
    imported,
    rows: planned.sheet.dataRows,
    counts,
    alreadyImported: planned.rows.filter((row) => row.outcome === 'already_imported').length,
    announced,
    problemCount: planned.sheet.problems.length,
    problems: planned.sheet.problems.slice(0, MAX_LISTED_PROBLEMS),
    ignoredColumns: planned.sheet.ignoredColumns,
    logs: planned.rows.map((row) => ({
      row: row.row, status: row.status, outcome: row.outcome, startDate: row.log.startDate, title: row.log.title.trim(),
      reportingTraveller: row.log.reportingTraveller.trim(),
    })),
  };
}

/** The slots up to the last filled one: empty slots between filled ones keep their positions. */
function withoutTrailingEmpty<T>(items: T[], isEmpty: (item: T) => boolean): T[] {
  let end = items.length;
  while (end > 0 && isEmpty(items[end - 1])) end -= 1;
  return items.slice(0, end);
}

/** What an import of this text would do. */
export function previewImport(db: Db, text: string): ImportReport {
  return report('preview', false, plan(db, text));
}

/**
 * Imports the new rows in one transaction, in file order after every log already stored (their `sort_key`, so the
 * published CSV keeps the sheet's order). Refused, with nothing written, while the file has any problem.
 */
export function runImport(db: Db, text: string, announce: (id: string) => boolean = () => false): ImportReport {
  const planned = plan(db, text);
  if (planned.sheet.problems.length > 0) {
    throw new HttpError(400, 'import_refused', `The file has ${planned.sheet.problems.length} problems; nothing was imported.`,
      undefined, { count: planned.sheet.problems.length });
  }
  const now = new Date().toISOString();
  let announced = 0;
  db.transaction(() => {
    let sortKey = nextSortKey(db);
    for (const row of planned.rows) {
      if (row.outcome !== 'new') continue;
      const id = insertLog(db, {
        ...row.log,
        links: withoutTrailingEmpty([...row.log.links], (link) => link === ''),
        images: withoutTrailingEmpty(row.log.images.map((image) => ({ ...image })),
          (image) => !image.url && !image.caption && !image.credit),
        planetIndex: null,
        status: row.status,
        sortKey,
        submittedAt: now,
        publishedAt: row.status === 'published' ? now : null,
        importKey: row.key,
      });
      // The sheet's Admin Notes become the private note of the log's first event (#9).
      insertLogEvent(db, id, { actorType: 'import', actorId: null, actorName: 'Sheet import', action: 'imported', note: row.adminNote });
      // #36: an imported published log is a first publication; it is announced only when the Admin asked.
      if (row.status === 'published' && announce(id)) announced += 1;
      sortKey += 1;
    }
  })();
  return report('import', true, planned, announced);
}
