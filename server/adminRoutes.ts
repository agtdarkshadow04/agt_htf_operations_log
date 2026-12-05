import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';
import { Value } from '@sinclair/typebox/value';
import { fieldError } from '../src/lib/errors';
import { setAudit } from './audit';
import { DiscordClient, discordStatus, queueAnnouncement, testPayload } from './discord';
import { CSRF_HEADER, endSession, recoverySessionOf, startSession } from './session';
import { discardBackup, downloadBackup, previewRestore, restoreBackup } from './backup';
import { EDITABLE_SETTINGS, SETTING_KEYS } from './config';
import type { SettingKey } from './config';
import type { AppContext } from './context';
import { isDefinedInConfig, setting, settingOrDefault, settingStates } from './context';
import { HttpError, readMultipart } from './http';
import { registerLogRoutes } from './logRoutes';
import { IMPORT_MAX_BYTES, importText, previewImport, runImport } from './sheetImport';
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, checkAdminPassword, hashPassword } from './passwords';
import { SECURITY, errorResponses } from './openapi';
import { announcementCounts, deleteAllSessions, deleteIamMemberSessions, deleteSetting, getAdmin, setSetting, updateAdminPassword } from './repository';
import {
  binaryResponse, DiscordStatusSchema, DiscordTestResultSchema, ImportFormSchema, ImportReportSchema, OkSchema, RestoreFormSchema, RestoreReportSchema, SessionSchema, SettingStateSchema, SettingsUpdateSchema,
} from './schemas';

/** OpenAPI metadata shared by admin routes. */
const read = (operationId: string, tags: string[], summary: string) =>
  ({ operationId, tags, summary, security: SECURITY.adminRead });
const write = (operationId: string, tags: string[], summary: string) =>
  ({ operationId, tags, summary, security: SECURITY.adminWrite });

/** Admin-only API. Every route requires a valid session; mutations also require the CSRF header. */
export async function registerAdminRoutes(fastify: FastifyInstance, context: AppContext): Promise<void> {
  const app = fastify.withTypeProvider<TypeBoxTypeProvider>();

  // The session and CSRF checks are the one authentication hook's (server/authentication.ts, AUTH-9).

  // ------------------------------------------------------------- account

  // Like every admin route except login, logout needs a valid session (AUTH-9), checked by the hook above.
  app.post('/api/admin/logout', {
    config: { writesData: false },
    schema: {
      operationId: 'logout', tags: ['auth'], summary: 'Ends the current admin session.',
      security: SECURITY.adminWrite,
      response: { 200: OkSchema, ...errorResponses },
    },
  }, async (request, reply) => {
    endSession(context, request, reply);
    return { ok: true as const };
  });

  app.get('/api/admin/session', {
    config: { writesData: false },
    schema: {
      ...read('getSession', ['admin'], 'Returns the signed-in admin, whether the setup password is still set, and the app version.'),
      response: { 200: SessionSchema, ...errorResponses },
    },
  }, async () => ({
    // While a restore is failed, only the recovery session gets here, and the data is not read (BAK-11).
    username: context.operation.state === 'restore_failed'
      ? context.operation.recovery?.username ?? null
      : getAdmin(context.db)?.username ?? null,
    setupPasswordStillSet: Boolean(context.setupPassword),
    csrfHeader: CSRF_HEADER,
    version: context.version,
  }));

  app.post('/api/admin/password', {
    schema: {
      ...write('changePassword', ['admin'], 'Changes the admin password and ends all other sessions.'),
      body: Type.Object({
        currentPassword: Type.String({ maxLength: MAX_PASSWORD_LENGTH }),
        newPassword: Type.String({ maxLength: MAX_PASSWORD_LENGTH }),
      }, { additionalProperties: false }),
      response: { 200: OkSchema, ...errorResponses },
    },
    config: { writesData: true, rateLimit: { max: context.config.rateLimits.login.max, timeWindow: context.config.rateLimits.login.windowMinutes * 60_000 } },
  }, async (request, reply) => {
    const admin = getAdmin(context.db);
    if (!admin || !(await checkAdminPassword(request.log, request.body.currentPassword, admin.password_hash))) {
      throw new HttpError(401, 'invalid_credentials', 'The current password is incorrect.');
    }
    if (request.body.newPassword.length < MIN_PASSWORD_LENGTH) {
      const error = fieldError('newPassword', 'too_short', 'The new password', { min: MIN_PASSWORD_LENGTH });
      throw new HttpError(400, 'validation_failed', error.message, [error]);
    }
    updateAdminPassword(context.db, await hashPassword(request.body.newPassword));
    deleteAllSessions(context.db);
    setAudit(request, { targetType: 'admin' });
    startSession(context, request, reply);
    return { ok: true as const };
  });

  // ------------------------------------------------------------- settings

  app.get('/api/admin/settings', {
    config: { writesData: false },
    schema: {
      ...read('listSettings', ['admin'], 'Lists dashboard settings with their effective value and source.'),
      response: { 200: Type.Array(SettingStateSchema), ...errorResponses },
    },
  }, async () => settingStates(context));

  /**
   * Updates dashboard settings. `null` resets a key to its default. The whole
   * request is rejected if any key is defined in config.yaml: the config file
   * always wins and is enforced here, not only in the UI.
   */
  app.put('/api/admin/settings', {
    config: { writesData: true },
    schema: {
      ...write('updateSettings', ['admin'],
        'Changes dashboard settings. Keys defined in config.yaml are rejected with 409 defined_in_config.'),
      body: SettingsUpdateSchema,
      response: { 200: Type.Array(SettingStateSchema), ...errorResponses },
    },
  }, async (request) => {
    const entries = Object.entries(request.body.values);
    for (const [key, value] of entries) {
      if (!(SETTING_KEYS as string[]).includes(key)) {
        throw new HttpError(400, 'unknown_setting', `${key} is not a setting that can be changed from the dashboard.`);
      }
      if (isDefinedInConfig(context, key)) {
        throw new HttpError(409, 'defined_in_config',
          `${key} is defined in the configuration file and cannot be changed from the dashboard.`, undefined, { key });
      }
      if (value !== null && !Value.Check(EDITABLE_SETTINGS[key as SettingKey].schema, value)) {
        throw new HttpError(400, 'invalid_setting', `${key} has an invalid value.`);
      }
    }
    const before = new Map(settingStates(context).map((state) => [state.key as string, state.value]));
    context.db.transaction(() => {
      for (const [key, value] of entries) {
        if (value === null) deleteSetting(context.db, key);
        else setSetting(context.db, key, value);
      }
      // IAM-8: turning AGT sign-in off ends every AGT member's sessions in the same write.
      if (before.get('iam.enabled') === true && setting(context, 'iam.enabled') === false) deleteIamMemberSessions(context.db);
    })();
    const after = settingStates(context);
    setAudit(request, {
      targetType: 'settings',
      details: {
        changes: entries.map(([key]) => ({
          key, old: before.get(key) ?? null, new: after.find((state) => state.key === key)?.value ?? null,
        })),
      },
    });
    return after;
  });

  // ------------------------------------------------------------- backup & restore

  app.get('/api/admin/backup', {
    config: { writesData: false, audit: true },
    schema: {
      ...read('downloadBackup', ['backup'], 'Downloads a backup ZIP (database, uploads, config.yaml, manifest).'),
      response: { 200: binaryResponse('The backup ZIP.', ['application/zip']), ...errorResponses },
    },
  }, async (request, reply) => {
    const backup = await downloadBackup(context);
    const stream = createReadStream(backup.path);
    stream.on('close', () => discardBackup(backup.path));
    setAudit(request, { targetType: 'backup', details: { fileName: backup.fileName, sizeBytes: statSync(backup.path).size } });
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', `attachment; filename="${path.basename(backup.fileName)}"`);
    // A stream is sent as is; the response schema only documents it.
    return reply.send(stream as unknown as string);
  });

  app.post('/api/admin/restore', {
    config: { writesData: false, multipartBody: RestoreFormSchema },
    schema: {
      ...write('restoreBackup', ['backup'],
        'Previews or restores a backup. A restore replaces all data and the admin account, and ends every session.'),
      response: { 200: RestoreReportSchema, ...errorResponses },
    },
  }, async (request, reply) => {
    const form = await readMultipart(request, {
      fileFields: ['backup'],
      maxFileBytes: settingOrDefault(context, 'backup.maxZipBytes'),
      toDisk: context.config.backupsDir,
    });
    try {
      const file = form.files.get('backup');
      if (!file?.path) throw new HttpError(400, 'file_required', 'Choose the backup ZIP file to upload.');
      const action = form.fields.action ?? 'preview';
      if (action !== 'preview' && action !== 'restore') throw new HttpError(400, 'invalid_request', 'action must be preview or restore.');
      setAudit(request, { targetType: 'backup', details: { action, fileSizeBytes: statSync(file.path).size } });
      const report = action === 'preview' ? await previewRestore(context, file.path) : await restoreBackup(context, file.path, {
          ownActivity: 1,
          // Recorded when the restore starts; a recovery restore keeps the one already recorded (BAK-11).
          session: context.operation.state === 'restore_failed' ? null : recoverySessionOf(context, request),
          log: request.log,
        });
      setAudit(request, {
        details: {
          backupCreatedAt: report.createdAt,
          backupAppVersion: report.appVersion,
          upgradedFromSchemaVersion: report.upgradedFromSchemaVersion,
          counts: report.counts,
          ignoredSettings: report.ignoredSettings.map((item) => item.key),
          droppedFiles: report.droppedFiles.length,
          configIncluded: report.config.included,
          preRestoreBackup: report.preRestoreBackup,
          warnings: report.warnings.length,
        },
      });
      if (action === 'restore') endSession(context, request, reply);
      return report;
    } finally {
      form.cleanup();
    }
  });

  // ------------------------------------------------------------- sheet import (#11)

  // One CSV download of the sheet, read in memory and discarded (the SEC-9 deviation): never written to disk or kept.
  app.post('/api/admin/import', {
    config: {
      writesData: true,
      multipartBody: ImportFormSchema,
      rateLimit: { max: context.config.rateLimits.adminUploads.max, timeWindow: context.config.rateLimits.adminUploads.windowMinutes * 60_000 },
    },
    schema: {
      ...write('importSheet', ['import'],
        'Previews or imports the HTF Google Sheet\'s logs from one of its CSV downloads. Any problem refuses the import; rows already imported are skipped.'),
      response: { 200: ImportReportSchema, ...errorResponses },
    },
  }, async (request) => {
    const form = await readMultipart(request, { fileFields: ['file'], maxFileBytes: IMPORT_MAX_BYTES });
    const file = form.files.get('file');
    if (!file?.data) throw new HttpError(400, 'file_required', 'Choose the CSV file to upload.');
    const action = form.fields.action ?? 'preview';
    if (action !== 'preview' && action !== 'import') throw new HttpError(400, 'invalid_request', 'action must be preview or import.');
    const notifyField = form.fields.notify ?? 'false';
    if (notifyField !== 'true' && notifyField !== 'false') throw new HttpError(400, 'invalid_request', 'notify must be true or false.');
    const notify = notifyField === 'true';
    setAudit(request, { targetType: 'import', details: { action, fileSizeBytes: file.data.length } });
    const text = importText(file);
    const report = action === 'preview'
      ? previewImport(context.db, text)
      : runImport(context.db, text, (id) => queueAnnouncement(context, context.db, id, notify));
    setAudit(request, {
      details: {
        rows: report.rows, counts: report.counts, alreadyImported: report.alreadyImported, problems: report.problemCount,
        ...(action === 'import' ? { notify, announced: report.announced } : {}),
      },
    });
    return report;
  });

  // ------------------------------------------------------------- Discord announcements (#36)

  app.get('/api/admin/discord', {
    config: { writesData: false },
    schema: {
      ...read('getDiscordStatus', ['admin'], 'Returns Discord announcements\' status: whether they are on, available, what is missing, and the announcements by status.'),
      response: { 200: DiscordStatusSchema, ...errorResponses },
    },
  }, async () => ({ ...discordStatus(context), announcements: announcementCounts(context.db) }));

  // Sends one test message now, outside any data write; the webhook URL never appears in the answer or the logs.
  app.post('/api/admin/discord/test', {
    config: {
      writesData: false,
      rateLimit: { max: context.config.rateLimits.adminUploads.max, timeWindow: context.config.rateLimits.adminUploads.windowMinutes * 60_000 },
    },
    schema: {
      ...write('testDiscord', ['admin'], 'Sends a test message to the Discord webhook, when announcements are available.'),
      response: { 200: DiscordTestResultSchema, ...errorResponses },
    },
  }, async (request) => {
    setAudit(request, { targetType: 'discord' });
    if (!discordStatus(context).available || !context.discordWebhookUrl || !context.config.publicUrl) {
      throw new HttpError(409, 'discord_unavailable', 'Discord announcements are off or not configured.');
    }
    const client = new DiscordClient(context.discordWebhookUrl, context.config.discord.timeoutSeconds);
    const result = await client.send(testPayload(context.config.publicUrl, setting(context, 'site.title')));
    const answer = result.ok ? { sent: true, error: '' } : { sent: false, error: result.reason };
    setAudit(request, { details: answer });
    return answer;
  });

  // ------------------------------------------------------------- logs

  registerLogRoutes(app, context);
}
