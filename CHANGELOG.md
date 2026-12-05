# Changelog

All notable changes to HTF Operations Log are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html), as described in §21 of the
[AGT Web Application Specification](docs/agt-webapp-spec.md).

## [1.2.0] - Unreleased

### Added

- **Discord announcements** ([#36](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/36)): a log's
  first publication can be announced in a Discord channel through a webhook. Off by default (`discord.enabled`, a
  dashboard setting); it needs the new secret `AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL` (a
  `https://discord.com/api/webhooks/<id>/<token>` address; any other value stops the server at startup) and
  `site.publicUrl`. `discord.timeoutSeconds` (config file only, default 10) limits the wait for Discord. An
  announcement shows the log's title in bold, the start of its text with a **Read full log** link to its page, and its
  date with the stardate, place, significance, event type and reporting traveller; the text is never read as Discord
  formatting, so that link is its only link.
- **Notify Discord** beside every Publish: the review queue, My logs and the Manage page, and the Admin's Operations
  logs tab offer a ticked box on a log's first publication while announcements are available; unticking it publishes
  without an announcement. The Import tab offers it unticked for the imported published logs. Publishing again never
  announces a log twice.
- The publish routes take `notify` (default `true`) and answer `announcementQueued`; `POST /api/admin/import` takes
  `notify` (default `false`) and answers `announced`; member logs carry `firstPublishedAt`; `GET /api/settings/public`
  carries `discord.available`. The audit log records `notify` on publications and imports.
- `GET /api/admin/discord` (the status, what is missing, and the announcements by status) and
  `POST /api/admin/discord/test` behind **Send test message** in Settings; the new error code
  `409 discord_unavailable`.
- Announcements wait in an outbox (`log_announcements`, written in the publication's transaction) and are sent every
  15 seconds: at most 5 attempts with growing waits, Discord's `retry_after` honoured on `429`, then given up with a
  server log warning. A restore marks waiting announcements as failed (`restored`), so a backup never announces old
  logs. Migration `0009_discord_announcements` adds the outbox and `logs.first_published_at`, filled in for every log
  published before.

## [1.1.0] - 2026-12-05

### Added

- **The Manager role** ([#44](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/44)): a third member
  role above Archivist (`Traveller < Archivist < Manager`, MEM-1). Managers do everything Archivists do and also edit
  published logs directly, without a revision; each edit keeps the log's place in the CSV and adds an `edited` event
  to its history. While a revision is open, a Manager decides it first (accept or reject, beside its diff); a direct
  edit answers the new error code `409 revision_open` until then. The Admin assigns the role in the Members tab, and
  `iam.roleMap` can map an AGT tier to it (`config.example.yaml` now suggests `ADMIN: Manager`).
- **The Manage page** (`?page=manage`, Managers only): every log except other members' drafts, most recently changed
  first, with the feed's search and filters, a status filter and the number of matches
  (`GET /api/member/logs/manage`). Its search form suggests the names and places of every log it lists, in every
  status (`GET /api/member/logs/manage/facets`); the feed's suggestions still come from published logs only.
- **Propose a change on every published log**: the log page's review panel now offers an edit link on every
  published log: **Edit** for Managers, **Propose a change** for other members, **Edit the revision** when theirs is
  open.
- Migration `0008_manager_role` rebuilds the `members` table to allow the new role; the migration runner can now run a
  table rebuild with foreign keys off and checks every reference (`PRAGMA foreign_key_check`) before it commits.

### Fixed

- **Uploaded images are shown** ([#10](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/10)): an image
  uploaded to a log was stored and served, but the log's page, its card in the feed and the write page's preview showed
  "image unavailable" instead, because they only accepted absolute `http(s)` addresses and an upload's address is the
  app's own `/uploads/<id>.<ext>`. They now load uploaded images from the app; the published CSV and the Atom feed
  already linked them correctly.
- **The header's brand leads home** ([#43](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/43)):
  the HTF logo and the "Hyades Travellers Foundation / Operations Log" lockup are now one link to the home page,
  named after its visible text plus "home page", in all 10 languages. It opens the feed in place, clears the search and filters, and
  moves the focus to the feed's heading; a Ctrl/⌘-click or a middle click still opens a new tab.

## [1.0.0] - 2026-12-02

### Added

- **The app's skeleton** ([#4](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/4)), following the
  AGT Web Application Specification 7.0.1 and built from its reference implementation, AGT Event Calendar 3.1.0:
  - **Server:** Fastify 5 with a SQLite database (`better-sqlite3`), migrations at startup, the security headers,
    rate limits and an OpenAPI 3.1 document at `/api/openapi.json`.
  - **First run and the Admin:** setup with `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD`, sign-in, sessions and the
    password change.
  - **Admin dashboard** (`/admin`): **Settings**, **Server log**, **Audit log**, **Backup & restore** and **Account**
    tabs.
  - **Settings:** `site.title`, `site.supportUrl`, `site.historyAppUrl` (the AGT History App, default
    `https://history.nms-agt.com`), `site.maintainerName` and `site.maintainerUrl` (the footer's "Maintained by"
    credit, default HTF Internal Records Division), the backup limits and log retention.
  - **Public page** (`/`): the page chrome, display settings (language, time zone, text size) in all 10 locales,
    and links to the AGT History App and the maintainer.
  - **Deployment:** Docker Compose (service `htf-operations-log`, port 8083 on loopback, volume
    `htf-operations-log-data`) or a systemd service (`deploy/agt-htf-operations-log.service`), with a Caddy example.
- **HTF theme** ([#5](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/5)): teal accents on the AGT
  layout, with red kept for errors and danger and magenta for the AGT History App panel; the HTF logo in the header
  and as the favicon; the brand reads "Hyades Travellers Foundation" / "Operations Log", and the footer says "A
  subgroup of the Alliance of Galactic Travellers" in every language.
- **Operations logs and the public feed** ([#7](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/7)):
  - **Feed** (`/`): published logs newest first, 20 at a time, as cards with the significance, event type, date and
    AGT stardate, place, the start of the text and the reporting traveller.
  - **Log page** (`/?log=<id>`): the full log with its images, captions and credits, coordinates, mentioned travellers
    and civilizations, links, and a link to the AGT History App.
  - **API:** `GET /api/logs` (paged with `limit` and `cursor`) and `GET /api/logs/{id}`, public fields only.
  - **Rules** shared by the server and the browser: the significance levels, event types and the 256 galaxies of the
    AGT History App, the form's 1,500-character limit, dates, coordinates, links and images, and no field starting
    with `=`.
  - External images load lazily, without a referrer, with a note in place of an image that fails.
  - The restore preview counts the backup's operations logs.
- **Link to the main HTF website** in the footer, from the new dashboard setting `site.htfUrl` (default
  `https://www.nms-htf.com`).
- **The published CSV** ([#8](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/8)):
  `GET /api/published-logs.csv` returns every published log in exactly the format of the HTF Google Sheet's published
  ProcessedLogs CSV, byte for byte, so whatever reads the sheet's CSV, the AGT History App included, only needs the
  new URL. The public page links it in the footer as **Published logs (CSV)**.
- **Sheet import** ([#11](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/11)): the admin dashboard's
  new **Import** tab reads a CSV download of the HTF Google Sheet (the ProcessingLogs tab; the published
  ProcessedLogs CSV and Form Responses 1 work too), previews it with every problem's row and column, and imports the
  new rows in one transaction: `Publish?` Y as published, N as rejected (its Admin Notes kept as a private note), empty
  as waiting for review. Values are kept as in the sheet and the sheet's order is kept in the published CSV, so
  importing the sheet reproduces its published CSV byte for byte. Importing the same file again adds nothing.
  `POST /api/admin/import`, rate limited by `rateLimits.adminUploads`.
- Wide admin tables scroll inside their panel instead of widening the page on narrow screens.
- **Members and AGT sign-in** ([#6](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/6)):
  - **Roles:** Travellers write logs; Archivists also review and publish them. A member's Traveller name is the
    Reporting Traveller of their logs.
  - **Members tab** in the admin dashboard: create local members (username, Traveller name, role, password), search,
    edit, deactivate, set passwords and delete. Changing a role, deactivating and setting a password sign the member out.
  - **Sign-in page** (`/?page=login`) and an account button in the header with the member's details, the password
    change and Sign out.
  - **AGT sign-in** (off by default): members sign in with their AGT account through AGT IAM. New `config.yaml` keys
    `iam.baseUrl`, `iam.appId`, `iam.timeoutSeconds`, `iam.defaultRole` and `iam.roleMap`, the dashboard setting
    `iam.enabled`, and the secret `AGT_HTF_OPERATIONS_LOG_IAM_API_KEY`. Settings shows whether it works.
  - **API:** `POST /api/member/login`, `POST /api/member/iam/login`, `POST /api/member/logout`,
    `GET /api/member/session`, `POST /api/member/password`, `/api/admin/members` and `GET /api/admin/iam`;
    `GET /api/settings/public` gains `iam.signIn`.
  - Backups include members and their password hashes, never their sessions; a restore signs every member out.
- **Writing and review** ([#9](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/9)):
  - **Write a log** (`/?page=write`): one form with a live preview of the log's card and a character counter; drafts
    are saved on the server as you type and may be incomplete; **Submit for review** checks every field. A Traveller's
    logs carry their own Traveller name; Archivists may set any Reporting Traveller.
  - **My logs** (`/?page=my-logs`): your logs with their status and the reviewer's note; edit, withdraw, delete before
    publication, and resubmit after changes were requested or a rejection.
  - **Review** (`/?page=review`, Archivists): the queue of submitted logs, oldest first; publish (own logs too),
    request changes with a note, reject, edit and delete. Archivists unpublish and delete published logs from their
    page.
  - Each log's **history** for its author and Archivists; counts of what waits next to **My logs** and **Review**.
  - Every change at the log's version (`409 conflict` when someone changed it meanwhile); a log's place in the CSV is
    set at its first submission. The sheet import's Admin Notes become the first entry of a log's history.
  - **API:** `/api/member/logs` (list, counts, create, read, replace, delete) and its actions `submit`, `withdraw`,
    `publish`, `request-changes`, `reject` and `unpublish`.
  - **Revisions of published logs:** **Propose a change** turns an edit of a published log into a revision; the
    published text stays live, and in the CSV, until an Archivist accepts it. One open revision per log; the review
    queue shows it side by side with the published log; accept (own revisions too), request changes with a note,
    reject, or withdraw it. `PUT /api/member/logs/{id}/revision`, `POST …/revision/accept`, `…/request-changes`,
    `…/reject` and `DELETE …/revision`.
  - **The Admin's Operations logs tab**, now the dashboard's first tab: every log but members' drafts, filtered by
    status with counts, with publish, request changes, reject, unpublish and delete as an Archivist has them, and a
    preview of the published CSV. `GET /api/admin/operations-logs` and `/{id}`, `POST …/{id}/publish`,
    `…/request-changes`, `…/reject`, `…/unpublish`, and `DELETE …/{id}`.
- **Image uploads** ([#10](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/10)): a log's image can be
  a file uploaded in the write form as well as a web address. PNG, JPEG, WebP and GIF only, detected from their bytes
  (never SVG), at most `uploads.maxImageBytes` (10 MB), stored as `uploads/<id>.<ext>` (DATA-9) and served inline with
  `nosniff` (SEC-9). Until a published log shows it, an image is visible only to its uploader, the log's author,
  Archivists and the Admin. Unused uploads are deleted by a daily clean-up; uploads are in backups and restores, which
  refuse a backup missing one. The published CSV links them on `site.publicUrl`, which uploads need.
  `POST /api/member/uploads`, `GET /uploads/{name}`, migration `0007_uploads`, and the `config.yaml` keys
  `site.publicUrl`, `uploads.maxImageBytes` and `rateLimits.memberUploads`.
- **AGT History App promotion** ([#12](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/12)): the
  header button, the magenta banner on the feed and the footer link to `site.historyAppUrl`, and on every log page
  **Open in the AGT History App**.
- **Search and filters** on the feed ([#13](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/13)):
  full-text search (FTS5, words as prefixes) over titles, texts, places and names, and filters for event type,
  significance, galaxy, region, system, traveller, civilization and a range of start dates, combined and kept in the
  address (FE-4). `GET /api/logs` takes the same parameters and returns the matching `total`; `GET /api/logs/facets`
  lists the names the published logs use, for the form's suggestions.
- **Traveller and civilization pages** ([#14](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/14)):
  `?traveller=<name>` and `?civilization=<name>` show a name's record (logs, reported, mentioned in, period) above
  the feed of their logs, and every name on cards and log pages links there. `GET /api/travellers/{name}` and
  `GET /api/civilizations/{name}` return the record.
- **Atom feed** ([#15](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/15)):
  `GET /api/published-logs.atom`, the 50 most recently published logs, newest first, with absolute links on
  `site.publicUrl` (served only while it is set). Linked in the footer and from the page's head
  (`<link rel="alternate">`); nothing is ever sent out (SEC-14).
- **Timeline view** ([#16](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/16)):
  `?page=timeline` lists every published log by year, newest first, with AGT stardates, linking to each log and to
  the AGT History App for the full timeline. `GET /api/logs/timeline` returns it.
- **Portal glyphs** ([#17](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/17)): a log page shows
  the portal address of the log's galactic coordinates and planet index (0 when not given) in No Man's Sky portal
  glyphs, with the hex code as text beside them (UI-14); the write form previews it. Public logs now include
  `planetIndex`.
- **Statistics page** ([#18](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/18)): `?page=stats`
  counts published logs per year, significance, event type, region and reporting traveller in tables, each row
  linking to its logs. `GET /api/logs/stats` returns the counts.
- **Duplicate-log notice** ([#19](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/19)): saving a
  log returns a non-blocking notice (`duplicate_title`, `duplicate_date_system`) when another log has the same title,
  or the same start date and system, naming it; only logs the writer may see are compared.
- **Moving from the Google Sheet** ([#20](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/20)): the
  README's cut-over steps: install, pause the form, import the sheet, compare the published CSVs byte for byte, point
  the History App at the app, close the form, and keep the sheet as a read-only archive.
