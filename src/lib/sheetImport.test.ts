import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseCsv, writeCsv } from './csv';
import { PROCESSED_LOGS_HEADER } from './processedLogsCsv';
import { SHEET_COLUMNS, importKey, parseSheetDate, readSheet } from './sheetImport';

const PROCESSING = parseCsv(readFileSync('tests/fixtures/sheet/ProcessingLogs.csv', 'utf8'));
const PROCESSED = parseCsv(readFileSync('tests/fixtures/sheet/ProcessedLogs.csv', 'utf8'));
const HEADER = PROCESSED_LOGS_HEADER.map((name) => name.trim());

/** A file with the sheet's header and one row; `values` by trimmed header name. */
function sheet(...rows: Record<string, string>[]): string[][] {
  const base: Record<string, string> = {
    'Publish?': 'Y', 'Start Date': '06/20/2026', Significance: 'Low', 'Body Text (1500 characters max.)': 'Body.',
    'Title (4-6 words)': 'A title of four words', Galaxy: 'Hyades', 'Event Type': 'Base', 'Reporting Traveller': 'IGravemind',
  };
  return [HEADER, ...rows.map((row) => HEADER.map((name) => ({ ...base, ...row })[name] ?? ''))];
}

describe('reading the sheet (#11)', () => {
  it('reads the ProcessingLogs tab: Y published, N rejected with its admin note, empty rows skipped', () => {
    const result = readSheet(PROCESSING);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.ignoredColumns, []);
    assert.equal(result.dataRows, 17);
    assert.equal(result.rows.filter((row) => row.status === 'published').length, 16);
    const rejected = result.rows.filter((row) => row.status === 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].adminNote, 'Test record with every field filled');
    assert.equal(rejected[0].row, 4, 'rows count from the top of the file');
    assert.equal(rejected[0].log.endDate, '2026-06-12');
    assert.equal(rejected[0].log.images[2].caption, 'Stwith Beta Surface Scan');
    assert.equal(rejected[0].log.links[4], 'https://nomanssky.fandom.com/wiki/Intergalactic_Travellers_Foundation');
  });

  it('reads the published ProcessedLogs CSV, whose header names start with a space', () => {
    const result = readSheet(PROCESSED);
    assert.deepEqual(result.problems, []);
    assert.equal(result.rows.length, 16);
    assert.ok(result.rows.every((row) => row.status === 'published'));
    assert.equal(result.rows[0].row, 3);
    assert.equal(result.rows[2].log.region, ' Linannaq Terminus', 'values stay verbatim');
    assert.deepEqual(result.rows.map((row) => row.key), readSheet(PROCESSING).rows.filter((row) => row.status === 'published').map((row) => row.key),
      'the same rows in both tabs have the same keys');
  });

  it('reads Form Responses 1: no Publish? column, so every row waits for review; unknown columns are ignored', () => {
    const form = [['Timestamp', ...HEADER.slice(2)], ['6/20/2026 10:00:00', ...sheet({})[1].slice(2)]];
    const result = readSheet(form);
    assert.deepEqual(result.problems, []);
    assert.deepEqual(result.ignoredColumns, ['Timestamp']);
    assert.equal(result.rows[0].status, 'submitted');
  });

  it('finds columns by name in any order and case, and stores controlled values canonically', () => {
    const header = [...HEADER].reverse().map((name) => name.toUpperCase());
    const row = [...sheet({ Galaxy: ' euclid ', Significance: 'Major' })[1]].reverse();
    const result = readSheet([header, row]);
    assert.deepEqual(result.problems, []);
    assert.equal(result.rows[0].log.galaxy, 'Euclid');
    assert.equal(result.rows[0].log.significance, 'Major');
  });

  it('reports every problem with its row and column, and imports nothing from a row with one', () => {
    const result = readSheet(sheet(
      { 'Start Date': '13/40/2026' },
      { 'Title (4-6 words)': '', Galaxy: 'Nowhere' },
      { 'End Date': '06/01/2026', 'Link 2': 'javascript:alert(1)', 'Galactic Coordinates': '12:34' },
      { 'Publish?': 'maybe', 'Image 1 Caption': '=HYPERLINK("x")', 'Event Type': 'Party' },
      { 'Body Text (1500 characters max.)': 'x'.repeat(1501) },
      {},
      {},
    ));
    assert.deepEqual(result.problems, [
      { row: 2, column: 'Start Date', code: 'invalid_date' },
      { row: 3, column: 'Title (4-6 words)', code: 'required' },
      { row: 3, column: 'Galaxy', code: 'not_allowed' },
      { row: 4, column: 'End Date', code: 'end_before_start' },
      { row: 4, column: 'Galactic Coordinates', code: 'invalid_coordinates' },
      { row: 4, column: 'Link 2', code: 'invalid_url' },
      { row: 5, column: 'Publish?', code: 'invalid_publish' },
      { row: 5, column: 'Event Type', code: 'not_allowed' },
      { row: 5, column: 'Image 1 Caption', code: 'starts_with_equals' },
      { row: 6, column: 'Body Text (1500 characters max.)', code: 'too_long' },
      { row: 8, column: '', code: 'duplicate_row' },
    ]);
    assert.equal(result.dataRows, 7);
    assert.deepEqual(result.rows.map((row) => row.row), [7]);
  });

  it('refuses a file without the header or with a required column missing', () => {
    assert.deepEqual(readSheet(parseCsv('just,some\ntext,here')).problems, [{ row: 1, column: '', code: 'no_header' }]);
    const missing = readSheet([HEADER.filter((name) => name !== SHEET_COLUMNS.galaxy)]);
    assert.deepEqual(missing.problems, [{ row: 1, column: 'Galaxy', code: 'missing_column' }]);
  });

  it('reads the dates the sheet writes', () => {
    assert.equal(parseSheetDate('06/01/2026'), '2026-06-01', 'month first, as the sheet shows dates');
    assert.equal(parseSheetDate('6/1/2026'), '2026-06-01');
    assert.equal(parseSheetDate('01-Jun-2026'), '2026-06-01');
    assert.equal(parseSheetDate(' 2026-06-01 '), '2026-06-01');
    assert.equal(parseSheetDate('31/12/2026'), null);
    assert.equal(parseSheetDate('2/30/2026'), null);
    assert.equal(parseSheetDate('June 1, 2026'), null);
  });

  it('keys a row by its start date, title and reporting traveller, ignoring case and spacing', () => {
    assert.equal(importKey('2026-06-01', ' HTF  HQ ', 'AGTDarkShadow04'), importKey('2026-06-01', 'htf hq', 'agtdarkshadow04 '));
    assert.notEqual(importKey('2026-06-01', 'HTF HQ', 'A'), importKey('2026-06-02', 'HTF HQ', 'A'));
  });

  it('round-trips through the CSV writer', () => {
    assert.deepEqual(readSheet(parseCsv(writeCsv(PROCESSING))).rows, readSheet(PROCESSING).rows);
  });
});
