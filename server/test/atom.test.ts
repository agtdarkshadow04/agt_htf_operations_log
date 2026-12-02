import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { asOperationOwner } from '../dataWrite';
import { ATOM_ENTRIES, xmlText } from '../atomFeed';
import { createTestServer, seedLog } from './helpers';
import type { TestServer } from './helpers';

// The Atom feed of published logs (#15): newest published first, absolute links on site.publicUrl, nothing sent
// anywhere (SEC-14).

const servers: TestServer[] = [];
after(async () => { for (const server of servers) await server.close(); });

const PUBLIC_URL = 'https://logs.example.org';

async function world(config = `site:\n  publicUrl: ${PUBLIC_URL}/\n  title: HTF <Operations> & Log\n`) {
  const test = await createTestServer({ config });
  servers.push(test);
  const feed = () => test.app.inject({ method: 'GET', url: '/api/published-logs.atom' });
  return { test, feed };
}

const entries = (xml: string) => xml.split('<entry>').slice(1);

describe('the Atom feed (#15)', () => {
  it('lists published logs, newest published first, with absolute links and escaped text', async () => {
    const { test, feed } = await world();
    const older = seedLog(test, { title: 'Older <log>', publishedAt: '2026-01-01T10:00:00.000Z', startDate: '2026-06-01' });
    const newer = seedLog(test, {
      title: 'Newer & "quoted"', body: 'First line.\n\nAn <b>embassy</b> \u0007opened.', publishedAt: '2026-02-01T10:00:00.000Z',
      startDate: '2025-01-01', endDate: '2025-01-03', reportingTraveller: 'Fulgre', eventType: 'Embassy', significance: 'Major',
      galaxy: 'Euclid', region: 'Sea of Zehkovs', system: '', planet: '',
    });
    seedLog(test, { title: 'Not published', status: 'submitted', publishedAt: null });

    const response = await feed();
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers['content-type'], 'application/atom+xml; charset=utf-8');
    const xml = response.body;
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="en">'));
    assert.ok(xml.includes(`<id>${PUBLIC_URL}/</id>`));
    assert.ok(xml.includes('<title type="text">HTF &lt;Operations&gt; &amp; Log</title>'));
    assert.ok(xml.includes(`<link rel="self" type="application/atom+xml" href="${PUBLIC_URL}/api/published-logs.atom"/>`));
    assert.ok(!xml.includes('Not published'));

    const [first, second] = entries(xml);
    assert.equal(entries(xml).length, 2);
    // Newest published first, whatever their start dates.
    assert.ok(first.includes(`<id>urn:uuid:${newer}</id>`));
    assert.ok(second.includes(`<id>urn:uuid:${older}</id>`));
    assert.ok(first.includes('<title type="text">Newer &amp; &quot;quoted&quot;</title>'));
    assert.ok(first.includes(`<link rel="alternate" type="text/html" href="${PUBLIC_URL}/?log=${newer}"/>`));
    assert.ok(first.includes('<published>2026-02-01T10:00:00.000Z</published>'));
    assert.ok(first.includes('<author><name>Fulgre</name></author>'));
    assert.ok(first.includes('<category term="Embassy"/>') && first.includes('<category term="Major"/>'));
    // Text content: the dates and place first, then the text; markup escaped, a control character dropped.
    assert.ok(first.includes('<content type="text">2025-01-01 – 2025-01-03 · Euclid › Sea of Zehkovs\n\nFirst line.\n\nAn &lt;b&gt;embassy&lt;/b&gt; opened.</content>'));
    assert.ok(second.includes('<title type="text">Older &lt;log&gt;</title>'));

    // The feed's updated time is its latest entry's.
    const latest = (test.context.db.prepare("SELECT max(updated_at) AS at FROM logs WHERE status = 'published'").get() as { at: string }).at;
    assert.ok(xml.includes(`  <updated>${latest}</updated>\n  <link rel="alternate"`));
  });

  it(`carries the ${ATOM_ENTRIES} most recently published logs`, async () => {
    const { test, feed } = await world();
    asOperationOwner(() => {
      for (let index = 0; index < ATOM_ENTRIES + 5; index += 1) {
        seedLog(test, { title: `Log ${index}`, publishedAt: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString() });
      }
    });
    const list = entries((await feed()).body);
    assert.equal(list.length, ATOM_ENTRIES);
    assert.ok(list[0].includes(`>Log ${ATOM_ENTRIES + 4}<`));
    assert.ok(list[ATOM_ENTRIES - 1].includes('>Log 5<'));
  });

  it('is empty but valid without logs, and missing without site.publicUrl', async () => {
    const { feed } = await world();
    const xml = (await feed()).body;
    assert.equal(entries(xml).length, 0);
    assert.match(xml, /<updated>\d{4}-\d{2}-\d{2}T[\d:.]+Z<\/updated>/);

    const off = await world('');
    const response = await off.feed();
    assert.equal(response.statusCode, 404);
    assert.equal(response.json().error, 'not_found');
    const settings = await off.test.app.inject({ method: 'GET', url: '/api/settings/public' });
    assert.equal(settings.json().atomFeed, false);
    const on = await (await world()).test.app.inject({ method: 'GET', url: '/api/settings/public' });
    assert.equal(on.json().atomFeed, true);
  });

  it('escapes every XML special character and drops what XML cannot carry', () => {
    assert.equal(xmlText(`<a href="x">&'</a>`), '&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;');
    assert.equal(xmlText('tab\tline\nok\u0000\u001f￿'), 'tab\tline\nok');
    assert.equal(xmlText('lone \ud800 surrogate, pair 😀'), 'lone  surrogate, pair 😀');
  });
});
