# Agent guide — HTF Operations Log

HTF Operations Log is the archive of the Hyades Travellers Foundation's operations logs: a React 19 + Vite public
UI (`index.html` → `src/`) and an admin dashboard (`admin.html` → `src/admin/`), both served, with the REST API under
`/api/`, by a **Fastify 5** server (`server/`, Node.js 26, TypeScript). It replaces the HTF Google Form and Google
Sheet: members will write logs, Archivists review and publish them, and the app publishes them as a CSV in exactly the
sheet's ProcessedLogs format so the AGT History App keeps reading them. The full plan, with every decision taken with
the maintainer, is [`docs/PLAN.md`](docs/PLAN.md); the work is tracked in #2, one sub-issue per step. This branch of
work has the skeleton (#4), the HTF theme (#5), the log data model with the public feed (#7), the published CSV
(#8), the sheet import (#11), members with AGT sign-in (#6), writing and review with revisions and the
Admin's Operations logs tab (#9), image uploads (#10), the History App promotion (#12), search and filters
(#13), traveller and civilization pages (#14), the Atom feed (#15), the timeline (#16), portal glyphs (#17), statistics (#18), the duplicate-log notice (#19), the header's home link (#43), the Manager role (#44), and Discord announcements (#36).

**Database: SQLite** (`better-sqlite3`, DATA-2): a few HTF writers, one process, no need for PostgreSQL features.
The server opens `storage.dataDir/storage.databaseFile` (default `data/agt-htf-operations-log.sqlite`) and applies
the migrations at startup. Deployment: Docker Compose (service `htf-operations-log`, port 8083 on loopback, volume
`htf-operations-log-data`) or a systemd service on Ubuntu/Debian (`deploy/agt-htf-operations-log.service`), with
`deploy/Caddyfile.example` for TLS (README, Installation).

This app follows the **[AGT Web Application Specification](docs/agt-webapp-spec.md) v7.0.1**
(`agtdarkshadow04/agt_webapp_specification@v7.0.1`). Read it before changing architecture, API, security, UI or
deployment. `docs/agt-webapp-spec.md` is a pinned copy of that tag: never edit it (SPEC-2; `server/test/assets.test.ts`
checks the bundled assets, `.gitattributes` keeps the copy byte-identical). Propose rule changes as a PR to the spec
repository (SPEC-4); move to a newer spec version in a PR of its own (SPEC-3). When the spec is silent, follow its
reference implementation `agtdarkshadow04/agt_event_calendar` at the spec's Reference version (3.1.0, also SQLite),
which this app was built from; members and AGT sign-in (#6) follow it too.

## Branches

- `main` is the default branch. Work on a feature branch and open a PR into `main`.

## Commands

Requires Node.js 26 and npm 11.20 or newer within npm 11 (`engines`, `engine-strict=true` in `.npmrc`). Install with
`npm ci`.

```bash
npm run check       # lint + test + build — run this before every commit
npm run lint        # tsc -b over the app, node and server projects (strict, no unused symbols; no ESLint)
npm test            # test:client (src/lib/*.test.ts) + test:server (server/test/*.test.ts)
npm run test:e2e    # build, then the Playwright browser tests in tests/e2e/ against the real server (needs Chromium)
npm run build       # Vite build → dist/, server bundle → dist-server/index.mjs
npm run dev:server  # build and run the server on 127.0.0.1:8083 (reads ./config.yaml if present; data in ./data/)
npm run dev         # Vite dev server on :5173, proxies /api/ to :8083
```

Run a single test file:

```bash
npx esbuild server/test/backup.test.ts --bundle --platform=node --target=node26 --format=esm --packages=external --loader:.sql=text --outdir=.test-build/server --out-extension:.js=.mjs && node --test .test-build/server/backup.test.mjs
npx playwright test tests/e2e/pages.spec.ts -g "name"   # one browser test file, or one test (after npm run build)
```

`npm run test:e2e` starts `node dist-server/index.mjs` itself on a fresh data directory with a test `config.yaml`
(`playwright.config.ts`); it needs Chromium (`npx playwright install --with-deps chromium`, or
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` pointing at an installed one). CI (`.github/workflows/ci.yml`) runs `npm ci`, the
install-script check (STACK-7) and `npm run check`, then `npm run test:e2e`, builds the image and starts the Compose
stack until it is healthy, and runs the README's *Local installation (Ubuntu/Debian)* commands, taken from its four
indented `bash` blocks, on a systemd runner (both TEST-8), on pull requests and pushes to `main`. A README change to
those blocks must keep the `local-install` job's substitutions applying. The release PR links the run on the release
commit for TEST-6 and TEST-8.
Releases use `.github/PULL_REQUEST_TEMPLATE/release.md` (VER-12, TEST-6 to TEST-9).

## Where things live

| Path | Purpose |
| --- | --- |
| `docs/agt-webapp-spec.md` | Pinned copy of the AGT Web Application Specification v7.0.1. Never edit |
| `docs/PLAN.md` | The development plan: decisions, data model, the CSV contract, features, deviations to come, steps |
| `CHANGELOG.md` | Release notes (Keep a Changelog 1.1.0), newest first; `server/test/version.test.ts` checks it against `package.json` |
| `config.example.yaml` | Every `config.yaml` key, commented out, with its default (CFG-4; `server/test/config.test.ts` checks it) |
| `server/index.ts` | Entry point and the only file that reads `process.env`: `AGT_HTF_OPERATIONS_LOG_CONFIG_FILE`, `_SETUP_PASSWORD`, `_IAM_API_KEY`, `_STATIC_DIR`; opens the log store and the database, refuses to start on a bad config or a failed restore (SRV-8), listens, shuts down on SIGTERM/SIGINT |
| `server/startup.ts` | Server log entries written at startup (version, migrations, config and setup-password warnings), the setup password check, the `restore-failed.json` check |
| `server/config.ts` | `config.yaml`: its TypeBox schema (unknown keys are errors), defaults (port 8083), and `EDITABLE_SETTINGS` (CFG-6), including `site.historyAppUrl`, `site.maintainerName`, `site.maintainerUrl` |
| `server/context.ts` | `AppContext` and the settings precedence: **config file > dashboard > default** (`settingStates()`, `setting()`, CFG-7) |
| `server/app.ts` | `buildApp()`: security headers and CSP (SEC-1..SEC-3), rate limits, the error handler, the public routes (`/api/health`, `/api/settings/public`), setup and admin sign-in, the static UI |
| `server/authentication.ts` | The one `onRequest` hook (AUTH-9, MEM-5): `authMode()` from the path; the Admin cookie `agt_htf_operations_log_session` on `/api/admin/*`, the member cookie `agt_htf_operations_log_member_session` on `/api/member/*` (one never grants the other), `request.member`, the CSRF header on every admin and member write and the sign-ins |
| `server/members.ts`, `server/memberRoutes.ts` | Members (#6, §9.4): `MemberAuthService` (local sign-in, sessions, the password change; AGT sign-in: `verifyIam()` in the route's `prepare` step, outside the write lock, `completeIamLogin()` inside the data write) and `AdminMemberService` (the Members tab; every access change ends the member's sessions, AUTH-4); the `/api/member/*` routes, `/api/admin/members*` and `GET /api/admin/iam` |
| `server/memberLogs.ts`, `server/memberLogRoutes.ts` | Writing and review (#9): `LogService` (drafts with the validator's draft mode, submit, withdraw, publish, request changes, reject, unpublish, delete; every change at a `version`, `409 conflict` otherwise; `sort_key` at the first submission; `log_events` for each step; duplicate notices from `similarLogs()`, #19, against logs the actor may see only; revisions of published logs: `revise()`, `acceptRevision()`, `requestRevisionChanges()`, `rejectRevision()`, `withdrawRevision()`; #44: Managers edit published logs directly, `409 revision_open` while a revision is open, and `listManaged()` and `managedFacets()` for the Manage page and its search suggestions) and the `/api/member/logs*` routes with their audit summaries (status and changed field names, never text or notes) |
| `server/adminLogRoutes.ts` | The Admin's Operations logs tab (#9): `GET /api/admin/operations-logs` (every status but drafts, most recently changed first, with the counts per status) and `/{id}`, and publish, request changes, reject, unpublish and delete through `LogService` as the actor `{ kind: 'admin' }`, which reviews like an Archivist |
| `server/iam.ts` | AGT sign-in (§9.5): `IamClient`, the only code besides `DiscordClient` that makes an outbound request (IAM-2), its answer mapping (IAM-4, IAM-5), `iamStatus()` and `parseExpiresIn()` |
| `server/discord.ts` | Discord announcements (#36, the deviation below): `checkDiscordWebhookUrl()` (startup refuses any other value), `discordStatus()`, `announcementPayload()` (one embed of public fields, no mentions), `DiscordClient` (no redirects, the timeout, a 64 KiB answer limit), `queueAnnouncement()` (inside the publication's transaction, first publications only), `sendDueAnnouncements()` (outside the data write; each result in its own short write; backoff, `retry_after`, 5 attempts) and `scheduleDiscordSender()` (a `runJob`, BAK-8); `GET /api/admin/discord` and `POST /api/admin/discord/test` are in `adminRoutes.ts` |
| `server/adminRoutes.ts`, `server/logRoutes.ts` | Admin API: session, logout, password, settings, backup and restore; the log routes (`/api/admin/logs/*`), which never edit or delete audit entries |
| `server/session.ts`, `server/passwords.ts` | Admin and member cookie sessions and the recovery session (BAK-11); scrypt hashes and the stored-hash check (AUTH-2) |
| `server/schemas.ts`, `server/openapi.ts` | TypeBox schemas of every route and `@fastify/swagger` (`/api/openapi.json`, API-10..API-13) |
| `server/db.ts`, `server/migrations/*.sql` | Numbered plain-SQL migrations (`MIGRATIONS`, `EXPECTED_TABLES`), version in `PRAGMA user_version`; a migration with `foreignKeysOff` (a table rebuild, 0008) runs with foreign keys off and `foreign_key_check` before it commits |
| `server/repository.ts` | All SQL of the main database (SRV-4): settings, the Admin, sessions, `app_secrets`, and the logs (`insertLog()` with its links, images, names and search entry; `getPublishedLog()`, `listPublishedLogs()` with API-8 positions; `listCsvLogs()`, the CSV's rows in `sort_key` order; `updateLogContent()`, `updateLogStatus()` and `deleteLog()` at a version; `log_events`; `log_revisions` (one open per log, at its own version); members' lists and badge counts; members and `member_sessions`) |
| `server/publicLogRoutes.ts` | `GET /api/logs` (the feed, paged with opaque cursors, searched and filtered with the parameters of `src/lib/logSearch.ts`, #13, with the matching `total`), `GET /api/logs/facets` (the names the form suggests), `GET /api/travellers/{name}` and `GET /api/civilizations/{name}` (#14: a name's record from `log_names`, `nameRecord()`), `GET /api/logs/timeline` (#16: every published log by year, compact, `listTimeline()`), `GET /api/logs/stats` (#18: counts by year, event type, significance, region and reporting traveller, `publishedLogStats()`) and `GET /api/logs/{id}`, published logs and public fields only (API-3); `GET /api/published-logs.csv` (#8) and `GET /api/published-logs.atom` (#15, `404` without `site.publicUrl`) |
| `server/atomFeed.ts` | The Atom feed (#15, RFC 4287): `atomFeed()` builds the XML of the `ATOM_ENTRIES` most recently published logs (`listRecentlyPublishedLogs()`), every link absolute on `site.publicUrl`; `xmlText()` escapes text and drops characters XML cannot carry |
| `server/sheetImport.ts` | The sheet import (#11): `importText()` (the SEC-9 deviation's checks: media type, no NUL, UTF-8, BOM ignored), `previewImport()` and `runImport()` (one transaction, `sort_key` after the stored logs, `import_key` so a second import adds nothing); `POST /api/admin/import` is in `adminRoutes.ts` |
| `server/dataWrite.ts` | The operation lock (`idle`/`backup`/`restore`/`restore_failed`), `withDataWrite()`, `assertDataWrite()`, `503 maintenance`, the job runner (BAK-8) |
| `server/uploads.ts` | Image uploads (#10, SEC-9, DATA-9): `detectImage()` (PNG, JPEG, WebP, GIF by magic bytes, with their dimensions), `checkImage()` (declared type and file name must agree), `storeUpload()` (file, then row), `uploadVisibility()` (public once a published log shows it; otherwise the uploader, those who may see a log showing it or its open revision, and the Admin), `cleanUpUploads()` and its daily job (a data write, BAK-8), `POST /api/member/uploads` (needs `site.publicUrl`) and `GET /uploads/{name}` (not an API route; the authentication hook's `viewer` mode reads either cookie without requiring one) |
| `server/backup.ts`, `server/zip.ts` | Backup and restore (§12): the archive, its checks (every stored upload in the archive with its size and SHA-256; files no row names dropped), the pre-restore backup, swap, rollback and `restore-failed.json`; the only ZIP reader and writer (SEC-10) |
| `server/logs.ts`, `server/audit.ts`, `server/migrations/logs/*.sql` | The log store (§13): server log and audit log, pino logger, retention, exports, the IP hash; the one `onResponse` audit hook |
| `server/test/` | `node:test` + Fastify `inject()`; `helpers.ts` has `createTestServer()`, `setupAdmin()`, `multipart()`, `makeZip()`, `sampleLog()`, `seedLog()`, and `GOLDEN_CSV` with `goldenLogs()` (the golden file's 16 logs as stored logs), `createMember()` and `memberCookie()`; `publishedCsv.test.ts` compares the endpoint with the golden file byte for byte; `members.test.ts` (MEM-1..MEM-10), `writing.test.ts` (#9: drafts, role × action × status, versions, history, the queue, badges, audit; #19: duplicate notices and their visibility limits), `revisions.test.ts` (#9: revisions of published logs), `atom.test.ts` (#15: order, absolute links, escaping, the entry limit, no feed without `site.publicUrl`), `search.test.ts` (#13: FTS5 prefixes, every filter, combined, paging, invalid filters, facets; #14: name records; #16: the timeline; #18: the statistics), `uploads.test.ts` (#10: detection, the upload route and its limits, uploads on logs, who sees them, the CSV's links, the clean-up, backups), `adminLogs.test.ts` (#9: the Admin's Logs tab), `manager.test.ts` (#44: direct edits, `revision_open`, the other roles, the Manage list, demotion ending sessions, the IAM role map) and `iam.test.ts` (IAM-1..IAM-11, against a fake AGT IAM on a loopback port) |
| `src/App.tsx` | The public page: UI-7 chrome with **Sign in** or the account button, the History App links, the footer, the settings and account dialogs, and the view: the feed, the log of `?log=<id>`, or the sign-in page `?page=login` (FE-4, no router) |
| `src/components/WritePage.tsx`, `MemberLogPages.tsx`, `LogHistory.tsx`, `LogReviewPanel.tsx`, `RevisionDiff.tsx`, `ConfirmDialog.tsx` | Writing and review (#9): `?page=write` (form, live preview, counter, autosaved drafts; a published log's revision), the side-by-side diff of a revision, `?page=my-logs` and `?page=review` (one list with each log's allowed actions), a log's history, the status and review actions on a published log's page, and the shared confirmation dialog (A11Y-2); #44: `?page=manage` (`ManagePage`: every log with search and a status filter) and the Manager's direct edit in `WritePage`, which decides an open revision first |
| `src/components/SignInPage.tsx`, `AccountDialog.tsx`, `TextField.tsx` | The member sign-in with the choice of a local or an AGT account (MEM-8, IAM-10), the account dialog (details, password change, sign out), and a labelled field with its help and error (A11Y-5) |
| `src/components/StatsPage.tsx` | Statistics (#18): `?page=stats`, tables of published logs per year, significance, event type, region and reporting traveller, each row linking to its logs; a single-series bar beside each count |
| `src/components/TimelinePage.tsx` | The timeline (#16): `?page=timeline`, every published log by year with its AGT stardate, linking to log pages and to the History App |
| `src/components/NameRecord.tsx`, `NameLink.tsx` | Traveller and civilization pages (#14): the record above the feed when a traveller or a civilization is the only filter (`namePageOf()`), and the name links on cards and log pages (`withName()` puts a link in a translated sentence) |
| `src/components/LogFeed.tsx`, `LogSearch.tsx`, `LogCard.tsx`, `LogPage.tsx`, `ExternalImage.tsx` | The feed with **Show more logs** and its search form (#13: words and filters, checked first with the server's rules, kept in the address bar by `App.tsx`), a log's card, its page, and external images (lazy, no referrer, a fallback, SEC-14) |
| `src/translations.ts`, `src/admin/i18n.ts` | Public and admin strings for all 10 locales (I18N-1..I18N-3); brand names in `COMMON_TRANSLATIONS` |
| `src/lib/` | Code shared with the server where it needs it: `logFields.ts` (significance levels, event types, the 256 galaxies, the AGT stardate, coordinates, names, and `portalCode()`/`isPortalCode()` for UI-14 portal addresses, #17), `logView.ts` (log dates, excerpts, places, the `?log=` link), `csv.ts` (the RFC 4180 reader and writer: CRLF rows, minimal quoting), `sheetImport.ts` (`readSheet()`: the sheet's tabs by header name, the row rules and problem codes, `importKey()`), `processedLogsCsv.ts` (the published CSV: banner, header, `DD-MMM-YYYY` dates, row mapping; its test rewrites the golden file byte for byte), `api.ts` (API types; `MEMBER_ROLES` and `roleAtLeast()`, MEM-1), `logRules.ts` (who may do what with a log in each status, and with its open revision: `allowedLogActions()`, `canSeeLog()`; the server enforces it, the UI only offers the allowed actions), `memberApi.ts` (the member UI's calls), `diff.ts` (the line diff and changed fields of a revision), `logSearch.ts` (#13: the search and filter parameters of the address bar and the API, `validateLogFilters()`, `namePageOf()` (#14: a traveller's or a civilization's page is the feed with that one filter), and `ftsQuery()`, which quotes each word as a prefix so FTS5 syntax never reaches the index), `uploads.ts` (the accepted image types, stored names, and `parseUploadUrl()` for an image `url` of `/uploads/<id>.<ext>`), `client.ts` (`apiRequest()`, FE-2), `errors.ts` (error and field codes, `errorText()`), `validation.ts` (shared validators, including the member and AGT credential rules), `settings.ts` (the `agt_htf_operations_log_settings` `localStorage` object), `maintenance.ts` (FE-5), `logs.ts` |
| `src/components/` | `SettingsModal.tsx`, `MaintenanceNotice.tsx`, `Icons.tsx` (FE-7), `useDialog.ts` (A11Y-2) |
| `src/admin/` | Admin dashboard: `AdminApp.tsx` (setup, sign-in, tabs: Operations logs, Members, Settings, Server log, Audit log, Import, Backup & restore, Account), the panels (`OperationsLogsPanel.tsx`: the logs by status with the review actions and the published CSV's preview; `MembersPanel.tsx`: MEM-7, with `src/components/ConfirmDialog.tsx`; `ImportPanel.tsx`: the sheet import's preview, problems and import), `admin.css` |
| `src/agt-base.css`, `src/htf-theme.css`, `src/styles.css` | The AGT base stylesheet, copied unmodified (UI-16); the HTF theme imported right after it (the deviation below); the app's own rules |
| `public/` | The HTF logo (`HtfLogo.png` as supplied; `HtfLogo-256.webp` for the header and `favicon-64.webp`, made from it once), the AGT logo, the fonts and their licence files (UI-15); `server/test/assets.test.ts` checks them all by SHA-256 |
| `tests/fixtures/sheet/ProcessedLogs.csv` | The sheet's published CSV: the golden file the app's CSV must match byte for byte (#8). Never edit; `.gitattributes` keeps its bytes |
| `tests/fixtures/sheet/ProcessingLogs.csv` | The sheet's ProcessingLogs tab as CSV (from the maintainer's export of the sheet; 16 Y rows, one N test row, empty rows), the import's input: `server/test/import.test.ts` imports it and gets the golden file back. Never edit |
| `tests/e2e/`, `playwright.config.ts` | Browser tests (TEST-6): `setup.e2e.ts` runs first-run setup and `seed.ts` writes test logs straight into the server's database (plain SQL, no server imports; it fills `log_names` and `logs_fts` too, as the repository does, so search finds them); `fixtures.ts` fails a test on any console error or CSP violation; `fake-iam.ts` is a fake AGT IAM that `playwright.config.ts` starts on port 4182 for `iam.spec.ts` (IAM-11) |
| `Dockerfile`, `docker-compose.yml`, `.env.example`, `deploy/` | DEP-1 image, DEP-2 Compose stack, the secrets template (DEP-4), the systemd unit (DEP-7) and the Caddy example (DEP-10) |

## Conventions and gotchas

- **Versioning (§21):** the app is pre-1.0 (VER-7): a change that VER-3 calls major bumps the minor version, everything
  else the patch version. Each PR sets `package.json` with `npm version X.Y.Z --no-git-tag-version` relative to the
  last released tag and adds its entries under `## [X.Y.Z] - Unreleased` in `CHANGELOG.md`; if `main` already
  carries an unreleased version at that level or higher, keep it (VER-8). Docs-only, test-only, CI and `AGENTS.md`
  changes need no bump (VER-6). Create tags and GitHub Releases only when the maintainer asks (VER-12).
- **Spec work:** cite rule IDs in commits and PRs (WF-2). One concern per PR (WF-3); each sub-issue of #2 is one or
  more PRs of its own. When a PR adds a deviation, add its row below in the same PR.
- **Server structure (SRV-1..SRV-3):** only `server/index.ts` reads `process.env`; a new variable must be in the CFG-2
  set (`AGT_HTF_OPERATIONS_LOG_*`). Everything else gets what it needs from the `AppContext` passed to `buildApp()`.
- **API routes:** every `/api/` route declares `config: { writesData }` (registration throws otherwise), TypeBox
  schemas (`params`, `querystring`, `body`, every success response and `default` via `errorResponses`), an
  `operationId`, `tags`, a `summary` and `security` (`SECURITY.*`). Response schemas list every field: the serializer
  drops undeclared ones, which also keeps public responses public (API-3). `server/test/openapi.test.ts` fails if a
  route is incomplete or its security is wrong. Multipart bodies are documented with `config.multipartBody`.
- **Errors (API-6, I18N-6):** throw `HttpError` with a snake_case code listed in `ERROR_CODES` / `ADMIN_ERROR_CODES`
  (`src/lib/errors.ts`) and field errors built with `fieldError()`. Every code needs an `error.<code>` / `field.<code>`
  string in all 10 locales. The UI shows errors only through `errorText()` / `fieldErrorText()` (admin:
  `errorMessage()` / `fieldMessage()`), never the English `message`.
- **Data writes (BAK-8):** `writesData: true` means the route changes the main database or `uploads/`; session rows and
  the log store are not data. Every writing function in `server/repository.ts` calls `assertDataWrite()` and throws
  outside `withDataWrite()`. Startup and restore write as the operation owner (`asOperationOwner()`).
- **Schema changes:** add `server/migrations/NNNN_<snake_case>.sql` (STRICT tables, `TEXT` UUIDv4 IDs from
  `crypto.randomUUID()`, ISO 8601 UTC times, `created_at`/`updated_at`; DATA-6..DATA-8), append it to `MIGRATIONS` and
  new tables to `EXPECTED_TABLES` in `server/db.ts`. Never edit a migration once it is on `main` in a release.
- **Configuration:** non-secret settings live in `config.yaml` (documented, commented out, in `config.example.yaml`);
  a dashboard-editable setting is an `EDITABLE_SETTINGS` entry plus its `config.yaml` key. Anything that writes the
  `settings` table must refuse or skip keys `config.yaml` defines (CFG-8).
- **Logging (§13):** user actions go to the audit log only, through `setAudit(request, { targetType, targetId,
  details })`; `details` hold names, changed field names and counts, never passwords, bodies or failed values.
  Server-caused entries use `app.log` with a `source`. Never `console.*` in the server.
- **Security:** never widen the CSP, never add CORS (SEC-6), never use `dangerouslySetInnerHTML` (SEC-11), no
  outbound requests from the server except `IamClient` to `iam.baseUrl` while AGT sign-in is on (IAM-2) and `DiscordClient` to the webhook while Discord announcements are on (#36), and no CDN
  assets (SEC-14). Never log, store or return the AGT password, AGT IAM's token or `AGT_HTF_OPERATIONS_LOG_IAM_API_KEY`
  (IAM-9); tests use a fake AGT IAM on a loopback port. Links from settings or content are shown only as
  absolute `http:`/`https:` URLs with `rel="noopener noreferrer"` (SEC-13, `safeHttpUrl()`).
- **Frontend (§14–§16):** no router, no state library (STACK-2), no CSS framework (STACK-3). Call the API only through
  `apiRequest()`; every dialog uses `useDialog()` (A11Y-2); `localStorage` only through `src/lib/settings.ts`. Never edit
  `src/agt-base.css`. Only `src/htf-theme.css` redefines its tokens and overrides its rules, and only those
  `server/test/assets.test.ts` lists; app CSS uses the tokens (teal accents) and `--htf-danger` for anything that means
  danger or an error, and `--htf-magenta` only where the plan says (the History App panel, Major badges).
- **Members (§9.4, §9.5):** roles are `Traveller < Archivist < Manager` (`src/lib/api.ts`); authorize member routes with
  `roleAtLeast()` on the server (`403 forbidden`), never by hiding UI. Handlers read `request.member`, never cookies.
  Anything that ends a member's access (password set, deactivation, role change, deletion, `iam.enabled` off) deletes
  their `member_sessions` rows in the same write (AUTH-4); role handling needs regression tests. A member's
  `displayName` is their Traveller name, the Reporting Traveller of a Traveller's logs; an AGT member's comes from AGT
  IAM. Member sessions are never backed up and every restore empties them (MEM-9).
- **Writing and review (#9):** the rules of who may do what live once in `src/lib/logRules.ts`; change them there, in
  `writing.test.ts` and `logRules.test.ts`. A draft is checked with `validateLogInput(raw, { draft: true })` (title,
  text, significance, event type and Reporting Traveller may be empty); submitting and publishing check the complete
  log. Every change takes the log's `version` and answers `409 conflict` when it is stale. Every step adds a
  `log_events` row; an author's own edits do not, a reviewer's do. Members never see other members' drafts (`404`).
  A published log is never edited in place by Travellers or Archivists: it changes through its one open revision (`log_revisions`, partial unique
  index), which carries its own `version` (`revisionVersion` in the API); accepting it applies the content with
  `updateLogContent()` and keeps `sort_key`. Managers (#44) edit a published log directly, once no revision is open
  (`409 revision_open`); their edits add an `edited` event. A new `log_events` action needs a migration that rebuilds the table
  (SQLite cannot change a CHECK constraint; 0006 shows how).
- **Translations (§17):** every string the UI shows comes from `src/translations.ts` or `src/admin/i18n.ts`, in all 10
  locales, with the same `{{placeholders}}`; `src/lib/translations.test.ts` and `adminTranslations.test.ts` fail on a
  missing key. Log content and setting values (names, titles) stay as entered.
- **Logs (#7):** the validation rules live in `validateLogInput()` (`src/lib/validation.ts`) and the controlled values
  in `src/lib/logFields.ts`; the significance levels, event types and galaxies are the AGT History App's, stored in
  English and translated only for display (`significance.*`, `eventType.*` strings). Optional text is stored as `''`,
  not NULL, and dates as `YYYY-MM-DD`, exactly as the CSV needs them. Every write of a log goes through the
  repository, which keeps `log_names` and `logs_fts` in step.
- **The published CSV (#8):** it must reproduce `tests/fixtures/sheet/ProcessedLogs.csv` byte for byte; `docs/PLAN.md`
  §5 lists every rule (CRLF rows, LF in cells, minimal quoting, no BOM, no final line break, space-prefixed headers).
  Values go out verbatim, never neutralized against formulas (validation refuses a leading `=` instead), and the
  `Admin Notes` column stays empty. A change to `processedLogsCsv.ts` or `listCsvLogs()` keeps both golden tests
  passing.
- **Tests:** server tests in `server/test/*.test.ts`, client tests next to their file in `src/lib/`, both `node:test`
  with `node:assert/strict`, read repository files by paths relative to the repository root. UI behaviour is tested in
  the browser (`tests/e2e/`, one worker, axe WCAG 2.2 AA, every UI-12 width). A UI change runs `npm run test:e2e`.
  Never skip or weaken a test to make a change pass (TEST-5).
- **Dependencies:** a new runtime dependency needs a reason in the PR (STACK-1). Every dependency with an install script
  needs an `allowScripts` decision (`npm install-scripts approve|deny <pkg>`, STACK-7); `esbuild` and `better-sqlite3`
  are approved.
- Update `README.md` when a change affects setup, configuration or user-visible behaviour.
- Commit subjects are short and imperative, with `Refs #<issue>` in the body when working from an issue.

## Deviations from the AGT web app spec

| Rule | What differs | Why |
| --- | --- | --- |
| UI-1, UI-5, UI-6, UI-7, UI-9, UI-16, §15 "one family" | **HTF theme.** `src/agt-base.css` stays an unmodified copy; `src/htf-theme.css`, imported right after it, (1) redefines the accent tokens: `--agt-orange` → `#4fd1c5` (10.6:1 on `--bg`), `--agt-red-orange` → `#0f766e` (white text 5.5:1), `--agt-red` → `#2dd4bf`, `--line`/`--line-strong` → the same teal at 0.22/0.55, and the root `color`; (2) overrides the base rules that hard-code red or orange (hover and focus glows, field borders and labels, the page background), the selectors `server/test/assets.test.ts` lists; (3) keeps red for errors and danger (`--htf-danger`, used by invalid fields, `.admin-notice.danger` and the admin's danger badges, pills and buttons). `--htf-magenta: #e05aa8` (5.8:1) marks the History App panel and, later, Major-significance badges. The HTF logo replaces the AGT logo as the header logo and favicon; the brand lockup reads "Hyades Travellers Foundation" / "Operations Log"; the footer says "A subgroup of the Alliance of Galactic Travellers". Layout, components and fonts stay AGT's; axe WCAG 2.2 AA checks every page with these colours | HTF identity, agreed with the maintainer, who holds the logo's copyright (#5) |
| Principle 1, SEC-14 | **Discord announcements** (#36). While `discord.enabled` is on (off by default) and `AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL` and `site.publicUrl` are set, the server posts a log's first publication (and the Admin's test message) to the Discord webhook, from `DiscordClient` in `server/discord.ts` only: `https://discord.com` or `discordapp.com` `/api/webhooks/<id>/<token>` only (`http://` only to a loopback host, for the tests' fake Discord; any other value refuses startup with one line, SRV-8), no redirects, a timeout (`discord.timeoutSeconds`), a 64 KiB answer limit, at most 5 attempts with backoff and Discord's `retry_after`, outside the data write (an outbox, `log_announcements`, written in the publication's transaction, BAK-8). The payload holds public fields only and `allowed_mentions: { parse: [] }`. The webhook URL is an app secret in `.env` (CFG-2, SEC-8): never in `config.yaml`, the database, backups, logs or responses (LOG-9). A default install still makes no outbound request. `server/test/discord.test.ts` checks it against a fake Discord on a loopback port | HTF members follow new logs in Discord (#36). Permanent, agreed with the maintainer in #36, worded like AGT sign-in's IAM-2 |
| SEC-9 | The Admin's sheet import (`POST /api/admin/import`, #11) accepts a CSV file: a download of the HTF Google Sheet. Only the Admin (`/api/admin/*` session, CSRF header, `rateLimits.adminUploads`); at most 1 MiB; media type `text/csv`, `text/plain` or `application/vnd.ms-excel` (what browsers send for `.csv` on Windows with Excel); checked as text (no NUL bytes, valid UTF-8, a BOM ignored), parsed in memory by `src/lib/csv.ts` and discarded: never written to disk, stored or served. `server/test/import.test.ts` covers each limit (401 without a session, 403 without the CSRF header, 413 over 1 MiB, binary and non-UTF-8 content, other media types, nothing left on disk) | Bringing in the sheet's archive (#2, #11) without the server fetching the sheet itself (SEC-14), as AGT Galactic Trivia's import does. Agreed in the plan (§8) |
| SEC-9 | An image on an unpublished log (a draft, a log in review, a rejected or unpublished log, an open revision) is visible to the member who uploaded it, the log's author and Archivists (never on another member's draft) as well as the Admin, not to the Admin only (`uploadVisibility()` in `server/uploads.ts`, #10); anyone else gets `404`. Once a published log shows it, it is public. `server/test/uploads.test.ts` checks each status and viewer | Authors and reviewers must see the images they write and review. Agreed in the plan (§8) |
