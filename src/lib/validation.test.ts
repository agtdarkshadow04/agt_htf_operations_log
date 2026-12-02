import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isUuidV4, safeHttpUrl, validateLogInput } from './validation';

describe('isUuidV4', () => {
  it('accepts only RFC 9562 version 4 UUIDs (DATA-6)', () => {
    assert.equal(isUuidV4('3f2b8c1e-9d4a-4f6b-8a2c-1e5d7f9b0a3c'), true);
    assert.equal(isUuidV4('3F2B8C1E-9D4A-4F6B-8A2C-1E5D7F9B0A3C'), true, 'case-insensitive');
    assert.equal(isUuidV4('3f2b8c1e-9d4a-1f6b-8a2c-1e5d7f9b0a3c'), false, 'version 1');
    assert.equal(isUuidV4('3f2b8c1e-9d4a-4f6b-ca2c-1e5d7f9b0a3c'), false, 'variant 110x');
    assert.equal(isUuidV4('abcd'), false);
  });
});

describe('safeHttpUrl', () => {
  it('keeps absolute http and https URLs only (SEC-13)', () => {
    assert.equal(safeHttpUrl(' https://history.nms-agt.com '), 'https://history.nms-agt.com/');
    assert.equal(safeHttpUrl('http://example.com/a?b=c'), 'http://example.com/a?b=c');
    assert.equal(safeHttpUrl('javascript:alert(1)'), null);
    assert.equal(safeHttpUrl('ftp://example.com'), null);
    assert.equal(safeHttpUrl('/relative'), null);
    assert.equal(safeHttpUrl('https://user:pass@example.com'), null, 'no credentials');
    assert.equal(safeHttpUrl(''), null);
  });
});

describe('validateLogInput', () => {
  const valid = {
    title: '  HTF Alba Research Academy  ',
    body: 'HTF Exploration Division IGravemind establishes the HTF Alba Research Academy.\r\n\r\nSecond paragraph.',
    startDate: '2026-06-20',
    endDate: '2026-06-24',
    significance: 'Low',
    eventType: 'Base',
    galaxy: '',
    region: 'Oimudumu',
    system: 'AGT Momusthandi HTF',
    planet: 'Isma O29',
    coordinates: '0245:007f:0bba:040a',
    reportingTraveller: 'IGravemind',
    mentionedTravellers: 'IGravemind, , AGTDarkShadow04',
    mentionedCivilizations: 'Hyades Travellers Foundation',
    links: ['https://nomanssky.fandom.com/wiki/HTF_Alba_Research_Academy', ' '],
    images: [{ url: 'https://static.wikia.nocookie.net/x.jpg', caption: 'Academy', credit: 'IGravemind' }, { url: '', caption: '', credit: '' }],
  };

  it('normalizes a valid log', () => {
    const result = validateLogInput(valid);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.value.title, 'HTF Alba Research Academy');
    assert.equal(result.value.body, 'HTF Exploration Division IGravemind establishes the HTF Alba Research Academy.\n\nSecond paragraph.');
    assert.equal(result.value.galaxy, 'Hyades', 'the default galaxy');
    const isdoraijung = validateLogInput({ ...valid, galaxy: 'isdoraijung' });
    assert.equal(isdoraijung.ok && isdoraijung.value.galaxy, 'Isdoraijung', 'the canonical spelling');
    assert.equal(result.value.coordinates, '0245:007F:0BBA:040A');
    assert.equal(result.value.mentionedTravellers, 'IGravemind, AGTDarkShadow04');
    assert.deepEqual(result.value.links, ['https://nomanssky.fandom.com/wiki/HTF_Alba_Research_Academy']);
    assert.equal(result.value.images.length, 1);
    assert.deepEqual(result.notices, [], 'four words');
  });

  it('gives a notice, never an error, for a title outside 4–6 words', () => {
    const result = validateLogInput({ ...valid, title: 'HTF Restructuring' });
    assert.equal(result.ok, true);
    assert.deepEqual(result.notices.map((notice) => [notice.field, notice.code, notice.params]), [['title', 'word_count', { min: 4, max: 6, count: 2 }]]);
  });

  it('counts the body in code points, up to the form\'s 1,500', () => {
    assert.equal(validateLogInput({ ...valid, body: '😀'.repeat(1500) }).ok, true);
    const long = validateLogInput({ ...valid, body: 'x'.repeat(1501) });
    assert.equal(long.ok, false);
    if (!long.ok) assert.deepEqual(long.errors.map((error) => [error.field, error.code, error.params]), [['body', 'too_long', { max: 1500 }]]);
  });

  it('reports every invalid field with a code', () => {
    const result = validateLogInput({
      ...valid, title: '=HYPERLINK("x")', body: '', startDate: '01-Jun-2026', endDate: '2026-06-01', significance: 'Huge',
      eventType: '', galaxy: 'Andromeda', coordinates: '0804:0079', planetIndex: 16, reportingTraveller: '', links: ['javascript:alert(1)'],
      images: [{ url: 'ftp://x', caption: '=1+1', credit: '' }],
    });
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.deepEqual(result.errors.map((error) => `${error.field}:${error.code}`), [
      'title:starts_with_equals', 'body:required', 'startDate:invalid_format', 'significance:not_allowed', 'eventType:required',
      'galaxy:not_allowed', 'coordinates:invalid_format', 'planetIndex:out_of_range', 'reportingTraveller:required', 'links.0:invalid_url',
      'images.0.url:invalid_url', 'images.0.caption:starts_with_equals',
    ]);
    for (const error of result.errors) assert.ok(error.message.length > 0);
  });

  it('refuses an end date before the start date, and too many links or images', () => {
    const result = validateLogInput({
      ...valid, endDate: '2026-06-19', links: Array.from({ length: 6 }, (_, index) => `https://example.com/${index}`),
      images: Array.from({ length: 4 }, () => ({ url: 'https://example.com/i.png', caption: '', credit: '' })),
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.deepEqual(result.errors.map((error) => `${error.field}:${error.code}`), ['endDate:end_before_start', 'links:too_many', 'images:too_many']);
  });
});
