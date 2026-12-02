import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyFilters, feedHref, filtersFromSearch, ftsQuery, hasFilters, nameFilters, namePageOf, validateLogFilters } from './logSearch';

describe('feed search and filters (#13)', () => {
  it('reads and writes the filters of the address bar (FE-4), in a fixed order, leaving empty ones out', () => {
    const filters = filtersFromSearch('?galaxy=Hyades&q=%20academy%20&log=x&from=2026-01-01');
    assert.deepEqual(filters, { ...emptyFilters(), q: 'academy', galaxy: 'Hyades', from: '2026-01-01' });
    assert.equal(feedHref(filters), '?q=academy&galaxy=Hyades&from=2026-01-01');
    assert.equal(feedHref(emptyFilters()), '/');
    assert.equal(hasFilters(emptyFilters()), false);
    assert.equal(hasFilters({ ...emptyFilters(), traveller: 'IGravemind' }), true);
    assert.equal(feedHref({ ...emptyFilters(), traveller: 'Fulgre & Co' }), '?traveller=Fulgre+%26+Co');
  });

  it('checks the filters as the server does: lists, the galaxy, dates, their order and lengths', () => {
    const ok = validateLogFilters({ galaxy: ' hyades ', eventType: 'Base', significance: 'Major', from: '2026-01-01', to: '2026-01-01' });
    assert.ok(ok.ok);
    assert.equal(ok.value.galaxy, 'Hyades');

    const bad = validateLogFilters({
      eventType: 'base', significance: 'Huge', galaxy: 'Andromeda', from: '2026-02-30', to: '2026-1-1', q: 'x'.repeat(201), region: 'r'.repeat(101),
    });
    assert.ok(!bad.ok);
    assert.deepEqual(bad.errors.map((error) => [error.field, error.code]), [
      ['q', 'too_long'], ['region', 'too_long'], ['eventType', 'not_allowed'], ['significance', 'not_allowed'],
      ['galaxy', 'not_allowed'], ['from', 'invalid_format'], ['to', 'invalid_format'],
    ]);
    const reversed = validateLogFilters({ from: '2026-03-01', to: '2026-02-01' });
    assert.ok(!reversed.ok);
    assert.deepEqual(reversed.errors.map((error) => [error.field, error.code]), [['to', 'end_before_start']]);
  });

  it('turns a search into quoted prefix terms, so FTS5 syntax never reaches the index', () => {
    assert.equal(ftsQuery('Alba academy'), '"Alba"* "academy"*');
    assert.equal(ftsQuery('  HTF-Alba "OR" NEAR(x)* '), '"HTF"* "Alba"* "OR"* "NEAR"* "x"*');
    assert.equal(ftsQuery('Café 東京'), '"Café"* "東京"*');
    assert.equal(ftsQuery(' -- "" * '), null);
    assert.equal(ftsQuery('a b c d e f g h i j k l m n')?.split(' ').length, 12);
  });

  it('shows a traveller\'s or a civilization\'s page when that name is the only filter (#14)', () => {
    assert.deepEqual(namePageOf(filtersFromSearch('?traveller=%20Fulgre%20')), { kind: 'traveller', name: 'Fulgre' });
    assert.deepEqual(namePageOf(filtersFromSearch('?civilization=Galactic+Hub')), { kind: 'civilization', name: 'Galactic Hub' });
    assert.equal(namePageOf(filtersFromSearch('?traveller=Fulgre&galaxy=Hyades')), null, 'with other filters it is a search');
    assert.equal(namePageOf(filtersFromSearch('?galaxy=Hyades')), null);
    assert.equal(namePageOf(emptyFilters()), null);
    assert.equal(feedHref(nameFilters({ kind: 'traveller', name: 'AGT Dark Shadow' })), '?traveller=AGT+Dark+Shadow');
  });
});
