import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { agtStardate, canonicalGalaxy, EVENT_TYPES, GALAXIES, isGalacticCoordinates, isIsoDate, isPortalCode, normalizeName, portalCode, SIGNIFICANCES, splitNames } from './logFields';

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

describe('portal codes (#17, UI-14)', () => {
  it('turns galactic coordinates and a planet index into a portal code', () => {
    // The No Man's Sky wiki's worked example.
    assert.equal(portalCode('042F:0079:0D55:006D'), '006DFA556C30');
    assert.equal(portalCode('042F:0079:0D55:006D', 3), '306DFA556C30');
    assert.equal(portalCode('042f:0079:0d55:006d', 15), 'F06DFA556C30', 'lowercase coordinates, the last planet');
    // The galaxy's centre is all zeros but the system index; the edges wrap.
    assert.equal(portalCode('07FF:007F:07FF:0000'), '000000000000');
    assert.equal(portalCode('0000:0000:0000:0001'), '000181801801');
    assert.equal(portalCode('0FFF:00FF:0FFF:0FFF', 0), '0FFF80800800');
    assert.equal(portalCode(' 0245:007F:0BBA:040A '), '040A003BBA46', 'surrounding spaces are ignored');
  });

  it('gives no code for coordinates that are not valid or are outside the galaxy, or a bad planet index', () => {
    for (const coordinates of ['', 'TBA', '042F:0079:0D55', '1000:0079:0D55:006D', '042F:0100:0D55:006D', '042F:0079:1000:006D', '042F:0079:0D55:1000']) {
      assert.equal(portalCode(coordinates), null, coordinates);
    }
    for (const planet of [-1, 16, 1.5]) assert.equal(portalCode('042F:0079:0D55:006D', planet), null, String(planet));
  });

  it('recognizes a portal code as exactly 12 hexadecimal digits', () => {
    assert.ok(isPortalCode('006DFA556C30'));
    assert.ok(isPortalCode(' 006dfa556c30 '));
    for (const value of ['', 'TBA', '006DFA556C3', '006DFA556C30A', '006DFA556C3G', '006D FA556C30']) assert.ok(!isPortalCode(value), value);
  });
});
