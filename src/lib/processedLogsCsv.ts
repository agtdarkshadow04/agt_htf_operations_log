/**
 * The published CSV (#8, docs/PLAN.md §5): exactly what the Google Sheet's *Publish to web* CSV of ProcessedLogs
 * returns, so that whatever reads the sheet's CSV, the AGT History App included, only changes its URL.
 * `tests/fixtures/sheet/ProcessedLogs.csv` is the golden file; `processedLogsCsv.test.ts` rewrites it byte for byte.
 */
import { writeCsv } from './csv';
import { isIsoDate } from './logFields';

/** Row 1 of the sheet's CSV: this text and 29 empty cells. */
export const PROCESSED_LOGS_BANNER = 'Published reports are displayed here.';

/**
 * Row 2, the header, exactly as the sheet publishes it: every name starts with one space (the sheet's QUERY joins two
 * header rows), and `Significance` has a trailing space too.
 */
export const PROCESSED_LOGS_HEADER = [
  ' Publish?', ' Admin Notes', ' Start Date', ' Significance ', ' Region', ' System', ' Planet',
  ' Body Text (1500 characters max.)', ' Mentioned Traveller(s)', ' End Date', ' Title (4-6 words)', ' Galaxy',
  ' Event Type', ' Reporting Traveller', ' Galactic Coordinates', ' Image 1', ' Image 2', ' Link 1', ' Link 2',
  ' Link 3', ' Link 4', ' Link 5', ' Image 1 Caption', ' Image 2 Caption', ' Image 1 Credit', ' Image 2 Credit',
  ' Mentioned Civilization(s)', ' Image 3', ' Image 3 Caption', ' Image 3 Credit',
] as const;

export const PROCESSED_LOGS_WIDTH = PROCESSED_LOGS_HEADER.length;

/** English month abbreviations, as the sheet formats dates whatever the reader's language. */
export const SHEET_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** `2026-06-01` → `01-Jun-2026`; an empty date stays empty. */
export function toSheetDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return '';
  return `${match[3]}-${SHEET_MONTHS[Number(match[2]) - 1] ?? ''}-${match[1]}`;
}

/** `01-Jun-2026` → `2026-06-01`; null for anything else, including a day the month does not have. */
export function fromSheetDate(sheetDate: string): string | null {
  const match = /^(\d{2})-([A-Za-z]{3})-(\d{4})$/.exec(sheetDate);
  if (!match) return null;
  const month = SHEET_MONTHS.findIndex((name) => name.toLowerCase() === match[2].toLowerCase());
  if (month < 0) return null;
  const iso = `${match[3]}-${String(month + 1).padStart(2, '0')}-${match[1]}`;
  return isIsoDate(iso) ? iso : null;
}

/** A published log as the CSV needs it: stored values, five link slots and three image slots by position. */
export interface CsvLog {
  startDate: string;
  endDate: string;
  significance: string;
  region: string;
  system: string;
  planet: string;
  body: string;
  mentionedTravellers: string;
  title: string;
  galaxy: string;
  eventType: string;
  reportingTraveller: string;
  coordinates: string;
  mentionedCivilizations: string;
  /** Link 1..5; a missing slot is empty. */
  links: readonly string[];
  /** Image 1..3; a missing slot is empty. */
  images: readonly { url: string; caption: string; credit: string }[];
}

/** One data row, in the header's column order. `Publish?` is always `Y`; `Admin Notes` always empty (review notes are private). */
export function processedLogsRow(log: CsvLog): string[] {
  const link = (index: number) => log.links[index] ?? '';
  const image = (index: number) => log.images[index] ?? { url: '', caption: '', credit: '' };
  return [
    'Y', '', toSheetDate(log.startDate), log.significance, log.region, log.system, log.planet, log.body,
    log.mentionedTravellers, toSheetDate(log.endDate), log.title, log.galaxy, log.eventType, log.reportingTraveller,
    log.coordinates, image(0).url, image(1).url, link(0), link(1), link(2), link(3), link(4),
    image(0).caption, image(1).caption, image(0).credit, image(1).credit, log.mentionedCivilizations,
    image(2).url, image(2).caption, image(2).credit,
  ];
}

/** The whole CSV: banner, header and one row per log in the order given, CRLF between rows, no final line break. */
export function processedLogsCsv(logs: readonly CsvLog[]): string {
  const banner = [PROCESSED_LOGS_BANNER, ...Array<string>(PROCESSED_LOGS_WIDTH - 1).fill('')];
  return writeCsv([banner, [...PROCESSED_LOGS_HEADER], ...logs.map(processedLogsRow)]);
}
