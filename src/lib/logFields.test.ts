import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EVENT_TYPES, GALAXIES, SIGNIFICANCES, agtStardate, canonicalGalaxy, isGalacticCoordinates, isIsoDate, normalizeName, splitNames } from './logFields';

describe('log fields', () => {
  it('computes the AGT stardate as the sheet does: year + 1716, then day and month', () => {
    assert.equal(agtStardate('2019-03-09'), '3735.09.03', 'the sheet\'s own example');
    assert.equal(agtStardate('2025-09-18'), '3741.18.09');
    assert.equal(agtStardate('2026-06-13'), '3742.13.06');
    assert.equal(agtStardate(''), '');
    assert.equal(agtStardate('2026-02-30'), '', 'not a real date');
  });

  it('accepts only real YYYY-MM-DD dates', () => {
    assert.equal(isIsoDate('2024-02-29'), true);
    assert.equal(isIsoDate('2023-02-29'), false);
    assert.equal(isIsoDate('01-Jun-2026'), false);
    assert.equal(isIsoDate('2026-6-1'), false);
  });

  it('checks galactic coordinates', () => {
    assert.equal(isGalacticCoordinates('0804:0079:0801:0211'), true);
    assert.equal(isGalacticCoordinates('043d:0072:0d44:00fb'), true);
    assert.equal(isGalacticCoordinates('0804:0079:0801'), false);
    assert.equal(isGalacticCoordinates('0804-0079-0801-0211'), false);
  });

  it('splits and normalizes comma-separated names', () => {
    assert.deepEqual(splitNames('Hyades Travellers Foundation, Gravemind Expeditionary Force'),
      ['Hyades Travellers Foundation', 'Gravemind Expeditionary Force']);
    assert.deepEqual(splitNames(' AGTDarkShadow04 ,, Celab99 '), ['AGTDarkShadow04', 'Celab99']);
    assert.deepEqual(splitNames(''), []);
    assert.equal(normalizeName('  IGravemind  '), 'igravemind');
    assert.equal(normalizeName('Hyades  Travellers'), 'hyades travellers');
  });

  it('has the History App\'s lists', () => {
    assert.deepEqual([...SIGNIFICANCES], ['Major', 'Minor', 'Low', 'Event Detail', 'Insignificant']);
    assert.equal(EVENT_TYPES.length, 15);
    for (const type of ['Lore', 'Org Notice', 'Exploration', 'Base', 'Embassy']) assert.ok((EVENT_TYPES as readonly string[]).includes(type), type);
  });

  it('has the 256 galaxies in game order, and matches them ignoring case', () => {
    assert.equal(GALAXIES.length, 256);
    assert.equal(new Set(GALAXIES).size, 256);
    assert.deepEqual([GALAXIES[0], GALAXIES[4], GALAXIES[18], GALAXIES[70], GALAXIES[255]],
      ['Euclid', 'Hyades', 'Isdoraijung', "Ovna'uesed", 'Odyalutai']);
    assert.equal(canonicalGalaxy(' hyades '), 'Hyades');
    assert.equal(canonicalGalaxy('ISDORAIJUNG'), 'Isdoraijung');
    assert.equal(canonicalGalaxy('Andromeda'), null);
  });
});
