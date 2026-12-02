import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseCsv } from './csv';
import {
  PROCESSED_LOGS_BANNER, PROCESSED_LOGS_HEADER, fromSheetDate, processedLogsCsv, processedLogsRow, toSheetDate,
} from './processedLogsCsv';
import type { CsvLog } from './processedLogsCsv';

const GOLDEN = readFileSync('tests/fixtures/sheet/ProcessedLogs.csv');

/** The logs of a ProcessedLogs CSV, read by column position (the import, #11, reads by header name). */
function logsFromProcessedLogs(text: string): CsvLog[] {
  return parseCsv(text).slice(2).map((cells) => {
    const date = (value: string) => (value === '' ? '' : fromSheetDate(value) ?? `invalid ${value}`);
    return {
      startDate: date(cells[2]), significance: cells[3], region: cells[4], system: cells[5], planet: cells[6],
      body: cells[7], mentionedTravellers: cells[8], endDate: date(cells[9]), title: cells[10], galaxy: cells[11],
      eventType: cells[12], reportingTraveller: cells[13], coordinates: cells[14],
      links: [cells[17], cells[18], cells[19], cells[20], cells[21]],
      images: [
        { url: cells[15], caption: cells[22], credit: cells[24] },
        { url: cells[16], caption: cells[23], credit: cells[25] },
        { url: cells[27], caption: cells[28], credit: cells[29] },
      ],
      mentionedCivilizations: cells[26],
    };
  });
}

const log = (overrides: Partial<CsvLog> = {}): CsvLog => ({
  startDate: '2026-06-01', endDate: '', significance: 'Low', region: '', system: '', planet: '', body: 'Body.',
  mentionedTravellers: '', title: 'A title of four words', galaxy: 'Hyades', eventType: 'Lore',
  reportingTraveller: 'AGTDarkShadow04', coordinates: '', mentionedCivilizations: '', links: [], images: [],
  ...overrides,
});

describe('the published CSV (docs/PLAN.md §5)', () => {
  it('reproduces the sheet\'s published CSV byte for byte', () => {
    assert.equal(createHash('sha256').update(GOLDEN).digest('hex'), '364888e2e6dbb4b88bcf86526bb8260b8b8453a47cc1f3692c69915cba674873');
    const logs = logsFromProcessedLogs(GOLDEN.toString('utf8'));
    assert.equal(logs.length, 16);
    assert.ok(logs.every((entry) => !entry.startDate.startsWith('invalid') && !entry.endDate.startsWith('invalid')));
    const written = Buffer.from(processedLogsCsv(logs), 'utf8');
    assert.equal(written.length, GOLDEN.length);
    assert.ok(written.equals(GOLDEN), 'identical bytes');
  });

  it('writes the banner and the header only, without a final line break, when nothing is published', () => {
    const csv = processedLogsCsv([]);
    const [banner, header] = csv.split('\r\n');
    assert.equal(banner, `${PROCESSED_LOGS_BANNER}${','.repeat(29)}`);
    assert.equal(header, PROCESSED_LOGS_HEADER.join(','));
    assert.equal(csv.split('\r\n').length, 2);
    assert.equal(csv.endsWith('\n'), false);
    assert.ok(GOLDEN.toString('utf8').startsWith(`${csv}\r\n`), 'the same two rows as the sheet');
  });

  it('has 30 cells in every row, Y for Publish? and never an admin note', () => {
    const row = processedLogsRow(log());
    assert.equal(row.length, 30);
    assert.equal(PROCESSED_LOGS_HEADER.length, 30);
    assert.equal(row[0], 'Y');
    assert.equal(row[1], '');
    for (const line of parseCsv(GOLDEN.toString('utf8'))) assert.equal(line.length, 30);
  });

  it('quotes commas, quotes and line breaks in values, keeping LF inside cells', () => {
    const csv = processedLogsCsv([log({ title: 'Say "hello", HTF', body: 'One.\n\nTwo.', mentionedCivilizations: 'A, B' })]);
    const row = csv.split('\r\n').slice(2).join('\r\n');
    assert.ok(row.includes('"One.\n\nTwo."'));
    assert.ok(row.includes('"Say ""hello"", HTF"'));
    assert.ok(row.includes(',"A, B",'));
    assert.deepEqual(parseCsv(csv)[2], processedLogsRow(log({ title: 'Say "hello", HTF', body: 'One.\n\nTwo.', mentionedCivilizations: 'A, B' })));
  });

  it('puts links and images in their slots, keeping empty positions', () => {
    const row = processedLogsRow(log({
      links: ['', 'https://example.com/2'],
      images: [{ url: 'https://example.com/1.png', caption: 'C1', credit: 'K1' }, { url: '', caption: '', credit: '' }, { url: 'https://example.com/3.png', caption: 'C3', credit: 'K3' }],
    }));
    const cell = (name: string) => row[PROCESSED_LOGS_HEADER.indexOf(name as never)];
    assert.equal(cell(' Link 1'), '');
    assert.equal(cell(' Link 2'), 'https://example.com/2');
    assert.equal(cell(' Link 5'), '');
    assert.equal(cell(' Image 1'), 'https://example.com/1.png');
    assert.equal(cell(' Image 1 Caption'), 'C1');
    assert.equal(cell(' Image 1 Credit'), 'K1');
    assert.equal(cell(' Image 2'), '');
    assert.equal(cell(' Image 3'), 'https://example.com/3.png');
    assert.equal(cell(' Image 3 Caption'), 'C3');
    assert.equal(cell(' Image 3 Credit'), 'K3');
  });

  it('formats dates as DD-MMM-YYYY with English months, and reads them back', () => {
    assert.equal(toSheetDate('2026-06-01'), '01-Jun-2026');
    assert.equal(toSheetDate('2025-09-18'), '18-Sep-2025');
    assert.equal(toSheetDate(''), '');
    assert.equal(fromSheetDate('01-Jun-2026'), '2026-06-01');
    assert.equal(fromSheetDate('31-dec-2025'), '2025-12-31');
    assert.equal(fromSheetDate('31-Jun-2026'), null);
    assert.equal(fromSheetDate('1-Jun-2026'), null);
    assert.equal(fromSheetDate('01-Juni-2026'), null);
  });
});
