import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { E2E_PORT } from './fixtures';

/**
 * Logs for the browser tests (#7), written straight into the server's database with plain SQL: until writing and
 * review (#9) and the sheet import (#11) exist, nothing else can create them, and the browser tests do not import
 * server code. SQLite's WAL lets this process write while the server runs. Only the columns the public pages read.
 */

interface TestLog {
  title: string;
  body: string;
  startDate: string;
  endDate: string;
  significance: string;
  eventType: string;
  galaxy: string;
  region: string;
  system: string;
  planet: string;
  coordinates: string;
  reportingTraveller: string;
  mentionedTravellers: string;
  mentionedCivilizations: string;
  links: string[];
  images: { url: string; caption: string; credit: string }[];
  status: string;
  publishedAt: string | null;
}

export interface Seed {
  /** The Major log with a same-origin image and a broken one. */
  major: string;
  /** A submitted (unpublished) log that must never show. */
  hidden: string;
  /** How many logs are published. */
  published: number;
}

const dir = () => {
  const value = process.env.HTF_E2E_DIR;
  if (!value) throw new Error('HTF_E2E_DIR is not set; run the tests with npm run test:e2e.');
  return value;
};
const seedFile = () => path.join(dir(), 'seed.json');

const base: TestLog = {
  title: 'Cartographical Survey Conducted',
  body: 'Extended survey occurred to map out inter-stellar distances in Zehkovs.\n\nA total of 41 systems were mapped.',
  startDate: '2025-10-31',
  endDate: '',
  significance: 'Low',
  eventType: 'Lore',
  galaxy: 'Hyades',
  region: 'Zehkovs',
  system: '',
  planet: '',
  coordinates: '',
  reportingTraveller: 'AGTDarkShadow04',
  mentionedTravellers: 'celabgalactic',
  mentionedCivilizations: 'Hyades Travellers Foundation',
  links: [],
  images: [],
  status: 'published',
  publishedAt: '2026-06-05T06:00:00.000Z',
};

export function seedLogs(): Seed {
  const db = new Database(path.join(dir(), 'data', 'agt-htf-operations-log.sqlite'));
  db.pragma('busy_timeout = 5000');
  try {
    const now = new Date().toISOString();
    const insert = (overrides: Partial<TestLog>) => {
      const log = { ...base, ...overrides };
      const id = randomUUID();
      db.prepare(`INSERT INTO logs (id, status, title, body, start_date, end_date, significance, event_type, galaxy, region,
        system, planet, coordinates, reporting_traveller, mentioned_travellers, mentioned_civilizations, published_at,
        created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        id, log.status, log.title, log.body, log.startDate, log.endDate, log.significance, log.eventType, log.galaxy,
        log.region, log.system, log.planet, log.coordinates, log.reportingTraveller, log.mentionedTravellers,
        log.mentionedCivilizations, log.publishedAt, now, now,
      );
      log.links.forEach((url, index) => db.prepare('INSERT INTO log_links (log_id, position, url) VALUES (?, ?, ?)').run(id, index + 1, url));
      log.images.forEach((image, index) => db.prepare('INSERT INTO log_images (log_id, position, url, caption, credit) VALUES (?, ?, ?, ?, ?)')
        .run(id, index + 1, image.url, image.caption, image.credit));
      // The search index and the names, as the repository keeps them (#13).
      const split = (value: string) => value.split(',').map((name) => name.trim()).filter(Boolean);
      const names: [string, string][] = [
        ['reporting_traveller', log.reportingTraveller.trim()],
        ...split(log.mentionedTravellers).map((name) => ['mentioned_traveller', name] as [string, string]),
        ...split(log.mentionedCivilizations).map((name) => ['civilization', name] as [string, string]),
      ];
      for (const [kind, name] of names) {
        db.prepare('INSERT OR IGNORE INTO log_names (log_id, kind, name, normalized_name) VALUES (?, ?, ?, ?)')
          .run(id, kind, name, name.replace(/\s+/g, ' ').toLowerCase());
      }
      db.prepare('INSERT INTO logs_fts (log_id, title, body, places, names) VALUES (?, ?, ?, ?, ?)').run(
        id, log.title, log.body, [log.galaxy, log.region, log.system, log.planet].filter(Boolean).join(' '), names.map(([, name]) => name).join(' '),
      );
      return id;
    };
    const major = insert({
      title: 'HTF/ITF Embassy Exchange',
      body: 'Following diplomatic talks, the Travellers Foundations agreed to establish embassies.\n\nOpen to the public, these embassies stand as testaments to friendship.',
      startDate: '2026-06-13', endDate: '2026-06-14', significance: 'Major', eventType: 'Embassy', galaxy: 'Isdoraijung',
      region: 'Umuiri Cloud', system: 'Isdoraijung Travellers Foundation Star', planet: 'ITF Capital', coordinates: '043D:0072:0D44:00FB',
      mentionedTravellers: 'AGTDarkShadow04, Fulgre', mentionedCivilizations: 'Hyades Travellers Foundation, Isdoraijung Travellers Foundation',
      links: ['https://nomanssky.fandom.com/wiki/HTF_Embassy_of_Isdoraijung_ITF'],
      images: [
        { url: `http://127.0.0.1:${E2E_PORT}/HtfLogo-256.webp`, caption: 'HTF Embassy of Isdoraijung ITF', credit: 'AGTDarkShadow04' },
        { url: `http://127.0.0.1:${E2E_PORT}/missing-image.png`, caption: 'ITF Embassy of Hyades HTF', credit: 'Fulgre' },
      ],
    });
    const hidden = insert({ title: 'Not Yet Reviewed Draft Log', status: 'submitted', publishedAt: null, startDate: '2030-01-01' });
    // Enough older logs for a second page (the feed shows 20 at a time).
    for (let index = 0; index < 21; index += 1) {
      insert({ title: `Survey Log Number ${index + 1}`, startDate: `2024-01-${String(index + 1).padStart(2, '0')}` });
    }
    const seed: Seed = { major, hidden, published: 22 };
    writeFileSync(seedFile(), JSON.stringify(seed));
    return seed;
  } finally {
    db.close();
  }
}

export const loadSeed = (): Seed => JSON.parse(readFileSync(seedFile(), 'utf8')) as Seed;
