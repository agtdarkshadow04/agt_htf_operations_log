import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedFields, fieldText, lineDiff } from './diff';

describe('revision diffs (#9)', () => {
  it('keeps, removes and adds lines in order', () => {
    assert.deepEqual(lineDiff('a\nb\nc', 'a\nc\nd'), [
      { kind: 'same', text: 'a' }, { kind: 'removed', text: 'b' }, { kind: 'same', text: 'c' }, { kind: 'added', text: 'd' },
    ]);
    assert.deepEqual(lineDiff('same', 'same'), [{ kind: 'same', text: 'same' }]);
    assert.deepEqual(lineDiff('old', 'new'), [{ kind: 'removed', text: 'old' }, { kind: 'added', text: 'new' }]);
  });

  it('lists only the fields a revision changes, comparing links and images as text', () => {
    const published = { title: 'T', body: 'B', links: ['https://a'], images: [{ url: 'https://i', caption: 'C', credit: 'K' }], planetIndex: null };
    assert.deepEqual(changedFields(published, { ...published }), []);
    assert.deepEqual(changedFields(published, { ...published, title: 'T2', links: ['https://a', 'https://b'], planetIndex: 3 }), ['title', 'planetIndex', 'links']);
    assert.equal(fieldText(published.images), 'https://i · C · K');
    assert.equal(fieldText(null), '');
  });
});
