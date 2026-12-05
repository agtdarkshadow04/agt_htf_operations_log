import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app';
import { parseConfigText, resolveConfig } from '../config';
import type { AppContext } from '../context';
import { OperationLock, asOperationOwner } from '../dataWrite';
import { openDatabase } from '../db';
import { LogStore } from '../logs';
import { insertLocalMember, insertLog } from '../repository';
import { hashPassword } from '../passwords';
import type { AdminMember, MemberRole } from '../../src/lib/api';
import type { StoredLog } from '../repository';
import { writeZip } from '../zip';
import { parseCsv } from '../../src/lib/csv';
import { fromSheetDate } from '../../src/lib/processedLogsCsv';

export const SETUP_PASSWORD = 'temporary-setup-password';
export const ADMIN = { username: 'admin', password: 'correct horse battery staple' };
export const CSRF = { 'x-agt-request': '1' };

export interface TestServer {
  app: FastifyInstance;
  context: AppContext;
  dir: string;
  close(): Promise<void>;
}

export async function createTestServer(
  options: { config?: string; setupPassword?: string | null; staticDir?: string; version?: string; iamApiKey?: string | null; discordWebhookUrl?: string | null } = {},
): Promise<TestServer> {
  const dir = mkdtempSync(path.join(tmpdir(), 'htf-test-'));
  const configText = options.config ?? '';
  const file = parseConfigText(configText);
  const config = resolveConfig(file, configText || null, path.join(dir, 'config.yaml'), dir);
  const context: AppContext = {
    config,
    db: openDatabase(config.databaseFile),
    logs: LogStore.open(config.logDatabaseFile),
    setupPassword: options.setupPassword === undefined ? SETUP_PASSWORD : options.setupPassword,
    iamApiKey: options.iamApiKey ?? null,
    discordWebhookUrl: options.discordWebhookUrl ?? null,
    version: options.version ?? 'test',
    operation: new OperationLock(),
  };
  const app = await buildApp(context, { staticDir: options.staticDir });
  return {
    app,
    context,
    dir,
    close: async () => {
      await app.close();
      context.db.close();
      context.logs.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function cookieFrom(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : String(header ?? '');
  return value.split(';')[0];
}

export async function setupAdmin(server: TestServer): Promise<string> {
  const response = await server.app.inject({
    method: 'POST',
    url: '/api/setup',
    headers: CSRF,
    payload: { setupPassword: SETUP_PASSWORD, ...ADMIN },
  });
  if (response.statusCode !== 201) throw new Error(`Setup failed: ${response.body}`);
  return cookieFrom(response);
}

export interface MultipartFile { name: string; fileName: string; contentType: string; data: Buffer }

export function multipart(fields: Record<string, string>, files: MultipartFile[] = []) {
  const boundary = `----agt${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const file of files) {
    chunks.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.fileName}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
    ));
    chunks.push(file.data, Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}

export async function makeZip(dir: string, name: string, files: { name: string; data?: Buffer | string }[]): Promise<Buffer> {
  const zipPath = path.join(dir, name);
  await writeZip(zipPath, files);
  return readFileSync(zipPath);
}

export const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** A published log as the sheet has it (the HTF Alba Research Academy row of the golden CSV). */
export function sampleLog(overrides: Partial<StoredLog> = {}): StoredLog {
  return {
    title: 'HTF Alba Research Academy',
    body: 'HTF Exploration Division IGravemind establishes the HTF Alba Research Academy.',
    startDate: '2026-06-20',
    endDate: '2026-06-24',
    significance: 'Low',
    eventType: 'Base',
    galaxy: 'Hyades',
    region: 'Oimudumu',
    system: 'AGT Momusthandi HTF',
    planet: 'Isma O29',
    coordinates: '0245:007F:0BBA:040A',
    planetIndex: null,
    reportingTraveller: 'IGravemind',
    mentionedTravellers: 'IGravemind',
    mentionedCivilizations: 'Hyades Travellers Foundation',
    links: ['https://nomanssky.fandom.com/wiki/HTF_Alba_Research_Academy'],
    images: [{ url: 'https://static.wikia.nocookie.net/nomanssky_gamepedia/images/6/6c/20260624113756_1.jpg', caption: 'HTF Alba Research Academy', credit: 'IGravemind' }],
    status: 'published',
    sortKey: null,
    submittedAt: '2026-06-24T10:00:00.000Z',
    publishedAt: '2026-06-24T12:00:00.000Z',
    ...overrides,
  };
}

/** Stores a log directly, as the data's owner would (seeding outside a request, BAK-8). */
export function seedLog(server: TestServer, overrides: Partial<StoredLog> = {}): string {
  return asOperationOwner(() => insertLog(server.context.db, sampleLog(overrides)));
}

/** The sheet's published CSV (docs/PLAN.md §5), the golden file the app's CSV must reproduce byte for byte. */
export const GOLDEN_CSV = readFileSync('tests/fixtures/sheet/ProcessedLogs.csv');

/**
 * The 16 logs of the golden file as stored logs, read by column position, numbered in file order. Values stay verbatim,
 * leading spaces included, as an import keeps them.
 */
export function goldenLogs(): StoredLog[] {
  return parseCsv(GOLDEN_CSV.toString('utf8')).slice(2).map((cells, index) => {
    const date = (value: string) => (value === '' ? '' : fromSheetDate(value) ?? '');
    return sampleLog({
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
      sortKey: index + 1,
    });
  });
}

// ------------------------------------------------------------------ members (#6)

export const MEMBER_PASSWORD = 'member password 1234';

/** Creates a local member directly, as the Members tab would. */
export async function createMember(server: TestServer, overrides: { username?: string; displayName?: string; role?: MemberRole; password?: string } = {}): Promise<AdminMember> {
  const input = { username: 'traveller1', displayName: 'Traveller One', role: 'Traveller' as MemberRole, password: MEMBER_PASSWORD, ...overrides };
  const passwordHash = await hashPassword(input.password);
  return asOperationOwner(() => insertLocalMember(server.context.db, {
    id: randomUUID(), username: input.username, displayName: input.displayName, role: input.role, passwordHash,
  }));
}

/** Signs a local member in and returns their cookie. */
export async function memberCookie(server: TestServer, username = 'traveller1', password = MEMBER_PASSWORD): Promise<string> {
  const response = await server.app.inject({ method: 'POST', url: '/api/member/login', headers: CSRF, payload: { username, password } });
  if (response.statusCode !== 200) throw new Error(`Member sign-in failed: ${response.body}`);
  return cookieFrom(response);
}
