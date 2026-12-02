import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CsvSyntaxError, csvCell, parseCsv, writeCsv } from './csv';

describe('CSV', () => {
  it('quotes only cells with a comma, a quote, CR or LF, and doubles quotes', () => {
    assert.equal(csvCell('plain text'), 'plain text');
    assert.equal(csvCell(' leading space'), ' leading space');
    assert.equal(csvCell('a, b'), '"a, b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell('one\ntwo'), '"one\ntwo"');
    assert.equal(csvCell('one\rtwo'), '"one\rtwo"');
    assert.equal(csvCell('=SUM(A1)'), '=SUM(A1)', 'never neutralized: consumers read raw values');
  });

  it('joins rows with CRLF and adds no final line break', () => {
    assert.equal(writeCsv([['a', 'b'], ['', 'c,d']]), 'a,b\r\n,"c,d"');
    assert.equal(writeCsv([]), '');
  });

  it('parses quoted cells, doubled quotes, line breaks inside cells and empty cells', () => {
    assert.deepEqual(parseCsv('a,"b, c","say ""hi""",\r\n"one\ntwo",,""'), [
      ['a', 'b, c', 'say "hi"', ''],
      ['one\ntwo', '', ''],
    ]);
  });

  it('accepts CRLF, LF and CR row endings, and ignores one final line break', () => {
    assert.deepEqual(parseCsv('a\r\nb\nc\rd\r\n'), [['a'], ['b'], ['c'], ['d']]);
    assert.deepEqual(parseCsv(''), []);
    assert.deepEqual(parseCsv('\r\n'), [['']]);
    assert.deepEqual(parseCsv('""'), [['']]);
  });

  it('round-trips what it writes', () => {
    const rows = [[' x', 'a,b', '"q"', 'l1\nl2', ''], ['', '', '', '', 'end']];
    assert.deepEqual(parseCsv(writeCsv(rows)), rows);
  });

  it('refuses malformed text with the row and column', () => {
    assert.throws(() => parseCsv('a,"open\r\nb'), (error: unknown) =>
      error instanceof CsvSyntaxError && error.reason === 'unclosed_quote' && error.row === 1 && error.column === 2);
    assert.throws(() => parseCsv('a\r\nb,"x"y'), (error: unknown) =>
      error instanceof CsvSyntaxError && error.reason === 'stray_quote' && error.row === 2 && error.column === 2);
    assert.throws(() => parseCsv('a,b"c'), (error: unknown) =>
      error instanceof CsvSyntaxError && error.reason === 'stray_quote' && error.row === 1 && error.column === 2);
  });
});
