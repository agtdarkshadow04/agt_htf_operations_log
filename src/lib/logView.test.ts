import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatLogDate, logExcerpt, logHref, logIdFromSearch, logPlaces } from './logView';

describe('log view helpers', () => {
  it('formats log dates as days in the reader\'s language, never shifted by time zones', () => {
    assert.equal(formatLogDate('2026-06-01', 'en'), 'Jun 1, 2026');
    assert.equal(formatLogDate('2026-06-01', 'de'), '01.06.2026');
    assert.equal(formatLogDate('not a date', 'en'), 'not a date');
  });

  it('cuts the first paragraph at a word for the card', () => {
    assert.equal(logExcerpt('Short text.\n\nSecond paragraph.'), 'Short text.');
    const long = `${'word '.repeat(80)}end`;
    const excerpt = logExcerpt(long, 50);
    assert.ok(excerpt.endsWith('…'));
    assert.ok([...excerpt].length <= 51);
    assert.equal(excerpt.includes('wor…'), false, 'never inside a word');
  });

  it('lists the places a log names, from the galaxy down', () => {
    assert.deepEqual(logPlaces({ galaxy: 'Hyades', region: ' Linannaq Terminus', system: '', planet: '' }), ['Hyades', 'Linannaq Terminus']);
  });

  it('reads and writes the ?log= deep link (FE-4)', () => {
    const id = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c';
    assert.equal(logHref(id), `?log=${id}`);
    assert.equal(logIdFromSearch(`?log=${id.toUpperCase()}`), id);
    assert.equal(logIdFromSearch('?log=nope'), null);
    assert.equal(logIdFromSearch(''), null);
  });
});

describe('pages (FE-4)', () => {
  it('reads and writes ?page=login', async () => {
    const { pageFromSearch, pageHref } = await import('./logView');
    assert.equal(pageHref('login'), '?page=login');
    assert.equal(pageFromSearch('?page=login'), 'login');
    assert.equal(pageFromSearch('?page=other'), null);
    assert.equal(pageFromSearch(''), null);
  });
});
