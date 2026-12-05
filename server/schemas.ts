/**
 * TypeBox schemas for every API request and response. Fastify uses them to
 * validate requests and serialize responses, and @fastify/swagger turns them
 * into the OpenAPI document at /api/openapi.json (see server/openapi.ts).
 *
 * Response schemas list every field: Fastify's serializer drops properties a
 * schema does not declare, which keeps internal fields out of public responses.
 * Request schemas only check shape; the shared rules in src/lib/validation.ts
 * still produce the per-field messages.
 */
import { Type } from '@sinclair/typebox';
import type { TSchema } from '@sinclair/typebox';
import { MEMBER_ROLES } from '../src/lib/api';
import { ADMIN_ERROR_CODES, ERROR_CODES, FIELD_CODES } from '../src/lib/errors';
import { LOG_STATUSES } from '../src/lib/logRules';

const Nullable = <T extends TSchema>(schema: T) => Type.Union([schema, Type.Null()]);
const Uuid = Type.String({ format: 'uuid', description: 'Lowercase RFC 9562 version 4 UUID.' });
const Timestamp = Type.String({ description: 'ISO 8601 UTC timestamp ending in Z.' });

// ------------------------------------------------------------------ shared

const codeList = (codes: readonly string[]) => codes.map((code) => `\`${code}\``).join(', ');
const ParamsSchema = Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean()]));

/** A field-level validation error, also used for `notices` (API-2, API-6). */
export const FieldErrorSchema = Type.Object({
  field: Type.String({ description: 'The request property; dotted for nested ones (`links.2`).' }),
  code: Type.String({ description: `Field code: ${codeList(FIELD_CODES)}. Clients translate it (I18N-6).` }),
  message: Type.String({ description: 'English text; clients show it only for a code they do not know.' }),
  params: Type.Optional(ParamsSchema),
}, { description: 'Field error or notice.' });

export const ErrorBodySchema = Type.Object({
  error: Type.String({
    description: `Stable snake_case error code: ${codeList([...ERROR_CODES, ...ADMIN_ERROR_CODES])}. Clients translate it (I18N-6).`,
  }),
  message: Type.String({ description: 'English, human-readable message; clients show it only for a code they do not know.' }),
  fields: Type.Optional(Type.Array(FieldErrorSchema, { description: 'Per-field errors, for `validation_failed`.' })),
  params: Type.Optional(Type.Record(Type.String(), Type.Union([Type.String(), Type.Number(), Type.Boolean()]), {
    description: 'Values the translated text needs: `{ retryAfterSeconds }` for `rate_limited` and `maintenance` (with a '
      + '`Retry-After` header), `{ maxBytes }` for `file_too_large` and `field_too_large`, `{ key }` for `defined_in_config`.',
  })),
}, { description: 'Error response.' });

export const OkSchema = Type.Object({ ok: Type.Literal(true) });
export const IdParams = Type.Object({ id: Type.String({ maxLength: 64 }) }, { additionalProperties: false });
export const NoContent = Type.Null({ description: 'No content.' });
export const BinaryFile = Type.String({ format: 'binary' });

/** A binary success response with the given media types (errors stay JSON through the `default` response). */
export const binaryResponse = (description: string, mediaTypes: string[]) => ({
  description,
  content: Object.fromEntries(mediaTypes.map((mediaType) => [mediaType, { schema: BinaryFile }])),
});

// ------------------------------------------------------------------ operations logs (#7)

const LogImageSchema = Type.Object({
  url: Type.String({ description: 'Absolute http(s) URL of the image; visitors\' browsers load it directly (SEC-14).' }),
  caption: Type.String(),
  credit: Type.String({ description: 'Who made the image.' }),
});

/** A published log as the public sees it: only these fields are ever sent (API-3). */
export const ApiLogSchema = Type.Object({
  id: Uuid,
  title: Type.String(),
  body: Type.String({ description: 'Plain text; paragraphs are separated by line breaks.' }),
  startDate: Type.String({ description: 'Date as YYYY-MM-DD.' }),
  endDate: Type.String({ description: 'Date as YYYY-MM-DD, or empty.' }),
  significance: Type.String({ description: 'Major, Minor, Low, Event Detail or Insignificant.' }),
  eventType: Type.String(),
  galaxy: Type.String(),
  region: Type.String(),
  system: Type.String(),
  planet: Type.String(),
  coordinates: Type.String({ description: 'Galactic coordinates XXXX:XXXX:XXXX:XXXX, or empty.' }),
  planetIndex: Nullable(Type.Integer({ minimum: 0, maximum: 15, description: 'The planet\'s index in its system (0–15), the first digit of the portal code (#17); null when not given.' })),
  reportingTraveller: Type.String(),
  mentionedTravellers: Type.Array(Type.String()),
  mentionedCivilizations: Type.Array(Type.String()),
  links: Type.Array(Type.String()),
  images: Type.Array(LogImageSchema),
  publishedAt: Timestamp,
});

export const LogPageSchema = Type.Object({
  items: Type.Array(ApiLogSchema),
  nextCursor: Nullable(Type.String()),
  total: Type.Integer({ description: 'How many published logs match the filters in all (#13).' }),
});

const FeedFilter = (description: string, maxLength = 400) => Type.Optional(Type.String({ maxLength, description }));

export const LogListQuery = Type.Object({
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 300, description: 'The nextCursor of the previous page, with the same filters.' })),
  q: FeedFilter('Words searched in the title, text, places and names; each matches as a prefix, and all must match (at most 200 characters).'),
  eventType: FeedFilter('One of the event types, exactly.'),
  significance: FeedFilter('One of the significance levels, exactly.'),
  galaxy: FeedFilter('A galaxy, ignoring case.'),
  region: FeedFilter('A region, ignoring case (at most 100 characters).'),
  system: FeedFilter('A system, ignoring case (at most 100 characters).'),
  traveller: FeedFilter('A traveller who reported the log or is mentioned in it (at most 100 characters).'),
  civilization: FeedFilter('A civilization the log mentions (at most 100 characters).'),
  from: FeedFilter('Logs that start on or after this date, `YYYY-MM-DD`.', 10),
  to: FeedFilter('Logs that start on or before this date, `YYYY-MM-DD`.', 10),
}, { additionalProperties: false });

const StatRowSchema = Type.Object({ key: Type.String(), count: Type.Integer() });
const StatTopSchema = Type.Object({
  rows: Type.Array(StatRowSchema, { description: 'The most frequent first, at most 25.' }),
  distinct: Type.Integer({ description: 'How many different values there are in all.' }),
});

export const LogStatsSchema = Type.Object({
  total: Type.Integer({ description: 'Published logs.' }),
  years: Type.Array(StatRowSchema, { description: 'By the year of the start date, newest first.' }),
  eventTypes: Type.Array(StatRowSchema, { description: 'Every event type, in the History App\'s order, with 0 for none.' }),
  significances: Type.Array(StatRowSchema, { description: 'Every significance, from Major down, with 0 for none.' }),
  regions: StatTopSchema,
  travellers: Type.Object({ ...StatTopSchema.properties }, { description: 'Reporting travellers.' }),
});

const TimelineEntrySchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  title: Type.String(),
  startDate: Type.String({ description: '`YYYY-MM-DD`.' }),
  endDate: Type.String({ description: '`YYYY-MM-DD`, or empty.' }),
  significance: Type.String(),
  eventType: Type.String(),
});

export const TimelineSchema = Type.Object({
  years: Type.Array(Type.Object({
    year: Type.Integer({ description: 'The year of the logs\' start dates.' }),
    stardateYear: Type.Integer({ description: 'The AGT stardate year: the year plus 1716.' }),
    logs: Type.Array(TimelineEntrySchema, { description: 'Newest start date first.' }),
  }), { description: 'Newest year first.' }),
});

export const NameRecordSchema = Type.Object({
  name: Type.String({ description: 'The name as the logs spell it.' }),
  logs: Type.Integer({ description: 'Published logs that name them.' }),
  reported: Type.Integer({ description: 'Of those, the logs the traveller reported (0 for a civilization).' }),
  mentioned: Type.Integer({ description: 'Of those, the logs that mention them.' }),
  firstDate: Type.String({ description: 'The earliest start date, `YYYY-MM-DD`.' }),
  lastDate: Type.String({ description: 'The latest start date, `YYYY-MM-DD`.' }),
});

export const LogFacetsSchema = Type.Object({
  regions: Type.Array(Type.String()),
  systems: Type.Array(Type.String()),
  travellers: Type.Array(Type.String(), { description: 'Reporting and mentioned travellers.' }),
  civilizations: Type.Array(Type.String()),
});

// ------------------------------------------------------------------ settings

export const PublicSettingsSchema = Type.Object({
  siteTitle: Type.String(),
  supportUrl: Type.String(),
  historyAppUrl: Type.String({ description: 'The AGT History App (`site.historyAppUrl`).' }),
  maintainerName: Type.String({ description: 'The footer\'s "Maintained by" name; empty hides the credit.' }),
  maintainerUrl: Type.String({ description: 'Link of the maintainer credit.' }),
  htfUrl: Type.String({ description: 'The main HTF website (`site.htfUrl`).' }),
  iam: Type.Object({ signIn: Type.Boolean({ description: 'True while AGT sign-in is on and configured (IAM-1).' }) }),
  atomFeed: Type.Boolean({ description: 'True while the Atom feed is served (`site.publicUrl` is set, #15).' }),
  uploads: Type.Object({
    enabled: Type.Boolean({ description: 'True while members can upload images (`site.publicUrl` is set, #10).' }),
    maxImageBytes: Type.Integer({ description: 'The largest image accepted (`uploads.maxImageBytes`).' }),
  }),
  discord: Type.Object({
    available: Type.Boolean({ description: 'True while Discord announcements are on and configured (#36): publish actions offer Notify Discord.' }),
  }),
});

export const SettingStateSchema = Type.Object({
  key: Type.String(),
  value: Type.Unknown(),
  source: Type.Union([Type.Literal('config'), Type.Literal('dashboard'), Type.Literal('default')]),
  locked: Type.Boolean({ description: 'True when config.yaml defines the key; the dashboard cannot change it.' }),
  default: Type.Unknown(),
  description: Type.String(),
});

export const SettingsUpdateSchema = Type.Object({
  values: Type.Record(Type.String(), Type.Unknown(), {
    description: 'Setting key → new value, or null to reset it to its default.',
  }),
}, { additionalProperties: false });

// ------------------------------------------------------------------ auth & setup

export const SetupStatusSchema = Type.Object({ adminExists: Type.Boolean(), setupPasswordConfigured: Type.Boolean() });
export const UsernameSchema = Type.Object({ username: Type.String() });
export const SessionSchema = Type.Object({
  username: Nullable(Type.String()),
  setupPasswordStillSet: Type.Boolean({ description: 'True while the setup password is still in the environment.' }),
  csrfHeader: Type.String(),
  version: Type.String({ description: 'The app version (SemVer), as in `package.json`.' }),
});

// ------------------------------------------------------------------ backup & restore

export const RestoreFormSchema = Type.Object({
  backup: Type.String({ format: 'binary', description: 'Backup ZIP downloaded from GET /api/admin/backup.' }),
  action: Type.Optional(Type.Union([Type.Literal('preview'), Type.Literal('restore')], { default: 'preview' })),
});

// ------------------------------------------------------------------ sheet import (#11)

export const UploadFormSchema = Type.Object({
  file: Type.String({ format: 'binary', description: 'One PNG, JPEG, WebP or GIF image (detected from its bytes; never SVG), at most `uploads.maxImageBytes` (10 MB).' }),
});

export const UploadSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  url: Type.String({ description: 'The image\'s path on this app, `/uploads/<id>.<ext>`: put it in a log image\'s `url`.' }),
  mimeType: Type.Union([Type.Literal('image/png'), Type.Literal('image/jpeg'), Type.Literal('image/webp'), Type.Literal('image/gif')]),
  size: Type.Integer({ description: 'Bytes.' }),
  width: Type.Integer(),
  height: Type.Integer(),
});

export const ImportFormSchema = Type.Object({
  file: Type.String({ format: 'binary', description: 'A CSV download of the HTF sheet (ProcessingLogs, ProcessedLogs or Form Responses 1), at most 1 MiB: text/csv, text/plain or application/vnd.ms-excel.' }),
  action: Type.Optional(Type.Union([Type.Literal('preview'), Type.Literal('import')], { default: 'preview' })),
  notify: Type.Optional(Type.Union([Type.Literal('true'), Type.Literal('false')], { default: 'false', description: 'Announce the imported published logs on Discord (#36); off by default.' })),
});

const ImportStatusSchema = Type.Union([Type.Literal('published'), Type.Literal('rejected'), Type.Literal('submitted')]);

export const ImportReportSchema = Type.Object({
  action: Type.Union([Type.Literal('preview'), Type.Literal('import')]),
  imported: Type.Boolean({ description: 'True once the new logs are stored.' }),
  rows: Type.Integer({ description: 'Data rows in the file; empty rows are skipped.' }),
  counts: Type.Object({ published: Type.Integer(), rejected: Type.Integer(), submitted: Type.Integer() },
    { description: 'New logs by status: Publish? Y is published, N rejected, empty submitted for review.' }),
  alreadyImported: Type.Integer({ description: 'Rows an earlier import already brought in; they are skipped.' }),
  announced: Type.Integer({ description: 'Discord announcements the import queued (#36); 0 for a preview.' }),
  problemCount: Type.Integer(),
  problems: Type.Array(Type.Object({
    row: Type.Integer({ description: '1-based row in the file.' }),
    column: Type.String({ description: 'The sheet\'s column name; empty for the whole row or file.' }),
    code: Type.String({ description: 'no_header, missing_column, required, invalid_date, end_before_start, not_allowed, invalid_url, invalid_coordinates, too_long, starts_with_equals, invalid_publish or duplicate_row.' }),
  }), { description: 'At most the first 200 problems; any problem refuses the import.' }),
  ignoredColumns: Type.Array(Type.String()),
  logs: Type.Array(Type.Object({
    row: Type.Integer(),
    status: ImportStatusSchema,
    outcome: Type.Union([Type.Literal('new'), Type.Literal('already_imported')]),
    startDate: Type.String(),
    title: Type.String(),
    reportingTraveller: Type.String(),
  })),
});

export const RestoreReportSchema = Type.Object({
  createdAt: Timestamp,
  appVersion: Type.String(),
  schemaVersion: Type.Integer(),
  upgradedFromSchemaVersion: Nullable(Type.Integer()),
  counts: Type.Record(Type.String(), Type.Integer(), { description: 'Rows per content table of the backup.' }),
  adminUsername: Nullable(Type.String()),
  ignoredSettings: Type.Array(Type.Object({ key: Type.String(), reason: Type.String() })),
  droppedFiles: Type.Array(Type.String()),
  config: Type.Object({
    included: Type.Boolean(),
    applied: Type.Literal(false, { description: 'config.yaml is never restored.' }),
    text: Nullable(Type.String()),
    identical: Type.Boolean(),
    diff: Type.Array(Type.String()),
  }),
  preRestoreBackup: Nullable(Type.String()),
  warnings: Type.Array(Type.String(), {
    description: 'Restore only: set-aside paths that could not be deleted and must be deleted by hand (BAK-4 step 6.2).',
  }),
});

// ------------------------------------------------------------------ logs

const Details = Type.Record(Type.String(), Type.Unknown(), { description: 'JSON summary; never secrets or bulk content.' });
const LogLevelSchema = Type.Union([Type.Literal('info'), Type.Literal('warn'), Type.Literal('error'), Type.Literal('fatal')]);
const OutcomeSchema = Type.Union([
  Type.Literal('success'), Type.Literal('denied'), Type.Literal('rate_limited'), Type.Literal('failure'),
]);
const ActorTypeSchema = Type.Union([Type.Literal('admin'), Type.Literal('member'), Type.Literal('anonymous')]);
const FilterText = Type.String({ minLength: 1, maxLength: 200 });
const TimeFilter = Type.String({ minLength: 1, maxLength: 40, description: 'ISO 8601 UTC timestamp.' });
const ExportFormat = Type.Union([Type.Literal('jsonl'), Type.Literal('csv')], { default: 'jsonl' });
const paging = {
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 64, description: 'Opaque cursor from nextCursor.' })),
};

export const ServerLogEntrySchema = Type.Object({
  id: Uuid,
  at: Timestamp,
  level: LogLevelSchema,
  source: Type.String({ description: 'Subsystem: startup, shutdown, config, migrations, retention, backup, http or server.' }),
  message: Type.String(),
  requestId: Nullable(Type.String({ description: 'Request ID shared with the audit entry of the same request.' })),
  details: Details,
}, { additionalProperties: false });

export const AuditEntrySchema = Type.Object({
  id: Uuid,
  at: Timestamp,
  lastAt: Timestamp,
  count: Type.Integer({ description: 'Number of identical events; failed attempts within 60 seconds are coalesced.' }),
  actorType: ActorTypeSchema,
  actor: Nullable(Type.String({ description: 'Admin username, or the AGT username of an anonymous submitter.' })),
  ipHash: Nullable(Type.String({ description: 'Pseudonymous client address (HMAC); never the raw IP.' })),
  client: Type.Union([Type.Literal('web'), Type.Literal('api')]),
  action: Type.String({ description: 'The operationId of the route.' }),
  method: Type.String(),
  route: Type.String({ description: 'Route pattern, without the query string.' }),
  targetType: Nullable(Type.String()),
  targetId: Nullable(Type.String()),
  outcome: OutcomeSchema,
  statusCode: Type.Integer(),
  requestId: Nullable(Type.String()),
  details: Details,
}, { additionalProperties: false });

const serverLogFilters = {
  level: Type.Optional(LogLevelSchema),
  source: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  from: Type.Optional(TimeFilter),
  to: Type.Optional(TimeFilter),
  q: Type.Optional(FilterText),
};

const auditLogFilters = {
  actorType: Type.Optional(ActorTypeSchema),
  action: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
  outcome: Type.Optional(OutcomeSchema),
  targetType: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  targetId: Type.Optional(Type.String({ minLength: 1, maxLength: 64 })),
  from: Type.Optional(TimeFilter),
  to: Type.Optional(TimeFilter),
  q: Type.Optional(FilterText),
};

export const ServerLogQuerySchema = Type.Object({ ...serverLogFilters, ...paging }, { additionalProperties: false });
export const ServerLogExportQuerySchema = Type.Object({ ...serverLogFilters, format: Type.Optional(ExportFormat) }, { additionalProperties: false });
export const AuditLogQuerySchema = Type.Object({ ...auditLogFilters, ...paging }, { additionalProperties: false });
export const AuditLogExportQuerySchema = Type.Object({ ...auditLogFilters, format: Type.Optional(ExportFormat) }, { additionalProperties: false });

export const ServerLogPageSchema = Type.Object({ items: Type.Array(ServerLogEntrySchema), nextCursor: Nullable(Type.String()) });
export const AuditLogPageSchema = Type.Object({ items: Type.Array(AuditEntrySchema), nextCursor: Nullable(Type.String()) });
export const ServerLogSummarySchema = Type.Object({
  unseenWarnings: Type.Integer({ description: 'warn entries since the last "seen" marker.' }),
  unseenErrors: Type.Integer({ description: 'error and fatal entries since the last "seen" marker.' }),
});

// ------------------------------------------------------------------ members (#6, spec §9.4, §9.5)

const MemberRoleSchema = Type.Union([Type.Literal('Traveller'), Type.Literal('Archivist'), Type.Literal('Manager')], { description: 'Traveller < Archivist < Manager (MEM-1).' }) satisfies { anyOf: { const: (typeof MEMBER_ROLES)[number] }[] };
const AuthSourceSchema = Type.Union([Type.Literal('local'), Type.Literal('agt_iam')]);

export const MemberSessionSchema = Type.Object({
  id: Uuid,
  username: Type.String({ description: 'A local member\'s username; an AGT member\'s Traveller Name (MEM-6).' }),
  displayName: Type.String({ description: 'The member\'s Traveller name: the Reporting Traveller of their logs.' }),
  role: MemberRoleSchema,
  authSource: AuthSourceSchema,
}, { description: 'The signed-in member.' });

export const AdminMemberSchema = Type.Object({
  ...MemberSessionSchema.properties,
  isActive: Type.Boolean(),
  agtTravellerId: Nullable(Type.String({ description: 'AGT members only: their AGT traveller ID (IAM-7).' })),
  iamPermission: Nullable(Type.String({ description: 'AGT members only: their AGT IAM tier at the last sign-in.' })),
  createdAt: Timestamp,
  updatedAt: Timestamp,
}, { description: 'A member as the Admin sees them (MEM-7).' });

export const MemberLoginSchema = Type.Object({
  username: Type.String({ maxLength: 256 }),
  password: Type.String({ maxLength: 1024 }),
}, { additionalProperties: false });

export const IamLoginSchema = Type.Object({
  travellerName: Type.String({ minLength: 1, maxLength: 42, description: 'Sent to AGT IAM unchanged, never trimmed (IAM-6).' }),
  password: Type.String({ minLength: 1, maxLength: 42 }),
}, { additionalProperties: false });

export const MemberPasswordChangeSchema = Type.Object({
  currentPassword: Type.String({ maxLength: 1024 }),
  password: Type.String({ maxLength: 1024 }),
}, { additionalProperties: false });

export const MemberListQuery = Type.Object({
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  cursor: Type.Optional(Type.String({ maxLength: 512 })),
  q: Type.Optional(Type.String({ maxLength: 100, description: 'Searches usernames and Traveller names.' })),
}, { additionalProperties: false });

export const MemberPageSchema = Type.Object({ items: Type.Array(AdminMemberSchema), nextCursor: Nullable(Type.String()) });

export const MemberCreateSchema = Type.Object({
  username: Type.String({ maxLength: 256 }),
  displayName: Type.String({ maxLength: 256, description: 'The member\'s Traveller name.' }),
  role: MemberRoleSchema,
  password: Type.String({ maxLength: 1024 }),
}, { additionalProperties: false });

export const MemberReplaceSchema = Type.Object({
  displayName: Type.String({ maxLength: 256 }),
  role: MemberRoleSchema,
  isActive: Type.Boolean(),
}, { additionalProperties: false });

export const MemberPasswordSchema = Type.Object({ password: Type.String({ maxLength: 1024 }) }, { additionalProperties: false });

export const MemberResultSchema = Type.Object({ member: AdminMemberSchema, notices: Type.Array(FieldErrorSchema) });

export const IamStatusSchema = Type.Object({
  enabled: Type.Boolean({ description: 'The effective `iam.enabled` setting.' }),
  available: Type.Boolean({ description: 'Enabled and configured: members can sign in with their AGT account.' }),
  missing: Type.Array(Type.Union([Type.Literal('baseUrl'), Type.Literal('appId'), Type.Literal('apiKey')])),
}, { description: 'AGT sign-in\'s status (IAM-1).' });

// ------------------------------------------------------------------ Discord announcements (#36)

export const DiscordStatusSchema = Type.Object({
  enabled: Type.Boolean({ description: 'The effective `discord.enabled` setting.' }),
  available: Type.Boolean({ description: 'Enabled and configured: first publications can be announced.' }),
  missing: Type.Array(Type.Union([Type.Literal('webhookUrl'), Type.Literal('publicUrl')]), {
    description: '`webhookUrl`: AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL is not set; `publicUrl`: site.publicUrl is not set.',
  }),
  announcements: Type.Object({ pending: Type.Integer(), sent: Type.Integer(), failed: Type.Integer() },
    { description: 'Announcements by status.' }),
}, { description: 'Discord announcements\' status (#36). Never the webhook URL.' });

export const DiscordTestResultSchema = Type.Object({
  sent: Type.Boolean(),
  error: Type.String({ description: 'Empty when sent; otherwise a code: timeout, unreachable, response_too_large, rate_limited or http_<status>.' }),
});

// ------------------------------------------------------------------ writing and review (#9)

const LogStatusSchema = Type.Union([
  Type.Literal('draft'), Type.Literal('submitted'), Type.Literal('changes_requested'), Type.Literal('published'),
  Type.Literal('rejected'), Type.Literal('unpublished'),
]);

/** A log's content as an author or Archivist writes it. Every field is optional for a draft; the rules are `validateLogInput()`. */
const logContentFields = {
  title: Type.Optional(Type.String({ maxLength: 1000 })),
  body: Type.Optional(Type.String({ maxLength: 10_000 })),
  startDate: Type.Optional(Type.String({ maxLength: 20 })),
  endDate: Type.Optional(Type.String({ maxLength: 20 })),
  significance: Type.Optional(Type.String({ maxLength: 50 })),
  eventType: Type.Optional(Type.String({ maxLength: 50 })),
  galaxy: Type.Optional(Type.String({ maxLength: 100 })),
  region: Type.Optional(Type.String({ maxLength: 1000 })),
  system: Type.Optional(Type.String({ maxLength: 1000 })),
  planet: Type.Optional(Type.String({ maxLength: 1000 })),
  coordinates: Type.Optional(Type.String({ maxLength: 50 })),
  planetIndex: Type.Optional(Nullable(Type.Integer())),
  reportingTraveller: Type.Optional(Type.String({ maxLength: 1000, description: 'Ignored for Travellers: their logs carry their own Traveller name.' })),
  mentionedTravellers: Type.Optional(Type.String({ maxLength: 5000, description: 'Comma-separated names.' })),
  mentionedCivilizations: Type.Optional(Type.String({ maxLength: 5000, description: 'Comma-separated names.' })),
  links: Type.Optional(Type.Array(Type.String({ maxLength: 5000 }), { maxItems: 10 })),
  images: Type.Optional(Type.Array(Type.Object({
    url: Type.String({ maxLength: 5000 }), caption: Type.String({ maxLength: 1000 }), credit: Type.String({ maxLength: 1000 }),
  }, { additionalProperties: false }), { maxItems: 10 })),
};

export const LogCreateSchema = Type.Object(logContentFields, { additionalProperties: false });
export const LogUpdateSchema = Type.Object({
  version: Type.Integer({ minimum: 1, description: 'The version the change is based on; `409 conflict` when the log changed meanwhile.' }),
  ...logContentFields,
}, { additionalProperties: false });
export const LogVersionSchema = Type.Object({ version: Type.Integer({ minimum: 1 }) }, { additionalProperties: false });
export const LogPublishSchema = Type.Object({
  version: Type.Integer({ minimum: 1 }),
  notify: Type.Optional(Type.Boolean({ default: true, description: 'Announce the log on Discord if this is its first publication and announcements are available (#36).' })),
}, { additionalProperties: false });
export const LogNoteSchema = Type.Object({
  version: Type.Integer({ minimum: 1 }),
  note: Type.Optional(Type.String({ maxLength: 5000, description: 'A review note for the author: required to request changes.' })),
}, { additionalProperties: false });
export const LogDeleteQuery = Type.Object({ version: Type.Integer({ minimum: 1 }) }, { additionalProperties: false });

export const LogEventSchema = Type.Object({
  id: Uuid,
  actorType: Type.Union([Type.Literal('member'), Type.Literal('admin'), Type.Literal('import')]),
  actorName: Type.String({ description: 'The member\'s Traveller name, the Admin\'s username, or "Sheet import".' }),
  action: Type.String({ description: 'imported, created, submitted, withdrawn, changes_requested, resubmitted, published, rejected, unpublished or edited.' }),
  note: Type.String({ description: 'A review note, or empty.' }),
  createdAt: Timestamp,
});

/** A log's content as stored: what a revision proposes (#9). */
const LogContentSchema = Type.Object({
  title: Type.String(), body: Type.String(), startDate: Type.String(), endDate: Type.String(), significance: Type.String(),
  eventType: Type.String(), galaxy: Type.String(), region: Type.String(), system: Type.String(), planet: Type.String(),
  coordinates: Type.String(), planetIndex: Nullable(Type.Integer()), reportingTraveller: Type.String(),
  mentionedTravellers: Type.String(), mentionedCivilizations: Type.String(), links: Type.Array(Type.String()),
  images: Type.Array(LogImageSchema),
});

/** A published log's open revision: the published text stays live until an Archivist accepts it. */
export const RevisionSchema = Type.Object({
  id: Uuid,
  status: Type.Union([Type.Literal('submitted'), Type.Literal('changes_requested')]),
  version: Type.Integer({ description: 'The revision\'s own version; its actions take it as `revisionVersion`.' }),
  authorName: Type.String({ description: 'Who proposed it: a Traveller name or the Admin\'s username.' }),
  content: LogContentSchema,
  submittedAt: Timestamp,
  updatedAt: Timestamp,
});

/** A log as its author, Archivists and the Admin see it. */
export const MemberLogSchema = Type.Object({
  id: Uuid,
  status: LogStatusSchema,
  version: Type.Integer(),
  authorId: Nullable(Uuid),
  authorName: Nullable(Type.String({ description: 'The author\'s Traveller name; null for imported logs and deleted members.' })),
  imported: Type.Boolean(),
  title: Type.String(),
  body: Type.String(),
  startDate: Type.String(),
  endDate: Type.String(),
  significance: Type.String(),
  eventType: Type.String(),
  galaxy: Type.String(),
  region: Type.String(),
  system: Type.String(),
  planet: Type.String(),
  coordinates: Type.String(),
  planetIndex: Nullable(Type.Integer()),
  reportingTraveller: Type.String(),
  mentionedTravellers: Type.String(),
  mentionedCivilizations: Type.String(),
  links: Type.Array(Type.String(), { description: 'Link 1..5 by position; a position may be empty in imported logs.' }),
  images: Type.Array(LogImageSchema),
  sortKey: Nullable(Type.Integer({ description: 'The log\'s place in the published CSV, given at its first submission.' })),
  submittedAt: Nullable(Timestamp),
  publishedAt: Nullable(Timestamp),
  firstPublishedAt: Type.Union([Timestamp, Type.Null()], { description: 'When the log was first published (#36); null while it never was, so its next publication can be announced on Discord.' }),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  events: Type.Array(LogEventSchema, { description: 'The log\'s history, oldest first.' }),
  revision: Nullable(RevisionSchema),
  actions: Type.Array(Type.String(), { description: 'What the caller may do now: edit, submit, withdraw, publish, requestChanges, reject, unpublish, delete, revise, withdrawRevision, acceptRevision, requestRevisionChanges, rejectRevision.' }),
});

export const MemberLogResultSchema = Type.Object({ log: MemberLogSchema, notices: Type.Array(FieldErrorSchema) });
export const PublishResultSchema = Type.Object({
  log: MemberLogSchema,
  notices: Type.Array(FieldErrorSchema),
  announcementQueued: Type.Boolean({ description: 'True when the publication queued a Discord announcement (#36).' }),
});
export const MemberLogPageSchema = Type.Object({ items: Type.Array(MemberLogSchema), nextCursor: Nullable(Type.String()) });
export const MemberLogListQuery = Type.Object({
  scope: Type.Optional(Type.Union([Type.Literal('mine'), Type.Literal('queue')], { default: 'mine', description: '`mine`: the caller\'s logs, last changed first; `queue`: submitted logs, oldest first (Archivists).' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
}, { additionalProperties: false });
export const MemberLogCountsSchema = Type.Object({
  changesRequested: Type.Integer({ description: 'The caller\'s logs whose reviewer asked for changes.' }),
  review: Nullable(Type.Integer({ description: 'Submitted logs waiting for review; null for Travellers.' })),
});

export const RevisionUpdateSchema = Type.Object({
  version: Type.Integer({ minimum: 1, description: 'The published log\'s version.' }),
  revisionVersion: Type.Optional(Type.Integer({ minimum: 1, description: 'The open revision\'s version; required while one is open.' })),
  ...logContentFields,
}, { additionalProperties: false });
export const RevisionActionSchema = Type.Object({
  revisionVersion: Type.Integer({ minimum: 1 }),
  note: Type.Optional(Type.String({ maxLength: 5000, description: 'A note for the revision\'s author: required to request changes.' })),
}, { additionalProperties: false });
export const RevisionWithdrawQuery = Type.Object({ revisionVersion: Type.Integer({ minimum: 1 }) }, { additionalProperties: false });

// ------------------------------------------------------------------ the Admin's Logs tab (#9)

export const AdminLogListQuery = Type.Object({
  status: Type.Optional(Type.Union([
    Type.Literal('submitted'), Type.Literal('changes_requested'), Type.Literal('published'), Type.Literal('rejected'), Type.Literal('unpublished'),
  ], { description: 'Only logs in this status. Drafts are private to their authors and never listed.' })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200, default: 50 })),
  cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 300 })),
}, { additionalProperties: false });

/** The Manage page (#44): the feed's filters (#13), a status, and paging. */
export const ManagedLogListQuery = Type.Object({
  ...LogListQuery.properties,
  status: Type.Optional(Type.Union(LOG_STATUSES.map((status) => Type.Literal(status)), {
    description: 'Only logs in this status. `draft` lists only the caller\'s own drafts: other members\' drafts stay private.',
  })),
}, { additionalProperties: false });

export const ManagedLogPageSchema = Type.Object({
  items: Type.Array(MemberLogSchema),
  nextCursor: Nullable(Type.String({ description: 'The nextCursor of the previous page, with the same filters.' })),
  total: Type.Integer({ description: 'How many logs match the filters and status in all.' }),
});

export const AdminLogPageSchema = Type.Object({
  items: Type.Array(MemberLogSchema),
  nextCursor: Nullable(Type.String()),
  counts: Type.Object({
    draft: Type.Integer(), submitted: Type.Integer(), changes_requested: Type.Integer(), published: Type.Integer(),
    rejected: Type.Integer(), unpublished: Type.Integer(),
  }, { description: 'Logs per status; drafts are only counted.' }),
});
