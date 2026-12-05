# HTF Operations Log — development plan

Status: draft for review. This plan is for the maintainer and for the agents that build the app. It follows the
[AGT Web Application Specification](https://github.com/agtdarkshadow04/agt_webapp_specification) **v7.0.1**; rule
IDs below refer to that version.

## 1. What we are building

The Hyades Travellers Foundation (HTF), a subgroup of the Alliance of Galactic Travellers (AGT), keeps an archive of
operations logs. Today:

1. HTF Travellers submit a Google Form ([forms.gle/tuS31urhwviLCrsF9](https://forms.gle/tuS31urhwviLCrsF9)).
2. Responses land in **Form Responses 1**. The tab **ProcessingLogs** copies them with two extra columns,
   `Publish?` (Y/N) and `Admin Notes`, where the sheet admin reviews them.
3. **ProcessedLogs** is `QUERY(ProcessingLogs!A:AD, "SELECT * WHERE A = 'Y'", 2)`: the published rows. This tab is
   published to the web as CSV.
4. The AGT History App (history.nms-agt.com) reads that CSV by URL and shows the logs.

**HTF Operations Log** replaces steps 1–3 with a self-hosted AGT web app:

- a **public feed** of published logs, with a page for each log;
- **members** sign in (local account, or AGT account through AGT IAM) to **submit and edit** logs;
- **Archivists** review, edit and publish them;
- the app **publishes a CSV in exactly the ProcessedLogs format**, so whatever reads the sheet's CSV only needs its URL changed;
- it **links to the AGT History App** throughout and presents it as the complete viewing experience;
- it uses the **HTF logo and HTF accent colours** on the AGT layout (a recorded deviation, §8).

Decisions already taken with the maintainer:

| Question | Decision |
| --- | --- |
| CSV format | **ProcessedLogs**, reproduced byte for byte (§5) |
| Who publishes | A member role, **Archivist** (e.g. the HTF Internal Records Division), the **Manager** (from 1.1.0, #44), and the Admin |
| Images | **URLs and uploads**: URLs as today, plus PNG/JPEG/WebP/GIF uploads (SEC-9) |
| Theme | **AGT layout, HTF accents**: AGT components and layout; HTF logo, brand name and a **teal** accent everywhere the AGT theme uses orange or red, with **red kept for errors and danger** and **magenta** used sparingly (§8) |
| Edits to published logs | **Re-review**: the published text stays live, and in the CSV, until an Archivist accepts the edit. Exception from 1.1.0 (#44): a **Manager** edits a published log directly, and the edit reaches the log and the CSV at once (the history records it) |
| History App | Its internals are out of scope: the app publishes the CSV exactly as the sheet does, and links to the History App |
| HTF logo | `public/HtfLogo.png`, supplied by its copyright holder; README credit "HTF logo © AGTDarkShadow04, all rights reserved; used only in HTF apps" |
| Repository name | `agtdarkshadow04/agt_htf_operations_log` (NAME-2), renamed from `htf_operations_log`; GitHub redirects the old name |
| Reporting Traveller | A Traveller's logs always carry their own Traveller name; Archivists and the Admin may set any name (filing on someone's behalf) |
| Archivists' own logs | An Archivist may publish their own log or revision; the log's history records who did |
| 1.0 scope | The core (§6.1) and every addition in §6.2 |

## 2. Identity (NAME-1, NAME-2, §2.1)

| Item | Value |
| --- | --- |
| Slug | `htf-operations-log` (NAME-1: no `agt` prefix) |
| Display name (`site.title` default) | `HTF Operations Log` |
| Repository | `agtdarkshadow04/agt_htf_operations_log` (NAME-2), renamed from `htf_operations_log` |
| npm package | `agt-htf-operations-log` |
| Environment variables | `AGT_HTF_OPERATIONS_LOG_*` (setup password, IAM API key) |
| Cookies | `agt_htf_operations_log_session`, `agt_htf_operations_log_member_session` |
| `localStorage` | `agt_htf_operations_log_settings` |
| Compose service / volume / image | `htf-operations-log` / `htf-operations-log-data` / `agt-htf-operations-log:latest` |
| Local install | user `agt-htf-operations-log`, `/opt/agt-htf-operations-log`, `/etc/agt-htf-operations-log/`, `/var/lib/agt-htf-operations-log/`, `agt-htf-operations-log.service` |
| Default port | **8083** (next free in the §2.1 registry) |
| Database | **SQLite** (DATA-2): a handful of writers, one process, nothing needs PostgreSQL. Full-text search with SQLite FTS5 |

Before any code (NAME-1): register the slug in the spec's app registry with a PR to
`agtdarkshadow04/agt_webapp_specification` (SPEC-4).

## 3. Roles and access

Members follow §9.4 (MEM-1..MEM-10) and AGT sign-in follows §9.5 (IAM-1..IAM-12). Both kinds of account are
supported; AGT sign-in is off by default (`iam.enabled`).

| Who | Can |
| --- | --- |
| Visitor | Read the public feed, log pages, traveller/civilization pages, the CSV and the Atom feed |
| **Traveller** (member) | Everything a visitor can; write logs (always reported under their own Traveller name), keep drafts, submit them for review, edit their own logs until published, revise and resubmit rejected ones, propose changes to their own published logs; withdraw or delete their own logs before publication; upload images to their own logs |
| **Archivist** (member) | Everything a Traveller can; set any Reporting Traveller; see the review queue; edit any log that is submitted, has changes requested, is rejected or is unpublished; publish (their own logs included), request changes, reject, unpublish, delete; write review notes; propose a change to any published log and accept it, from the log's page |
| **Manager** (member, 1.1.0, #44) | Everything an Archivist can; the **Manage** page: every log but other members' drafts, imported logs included; edit any log directly in any status, published logs included, but never other members' drafts (in place, no revision; the history records the edit); publish and unpublish any log |
| **Admin** (AUTH-1) | The dashboard: members, settings, the sheet import, logs, backups. The Admin can also publish, request changes, reject, unpublish and delete from the **Operations logs** tab, but never edits content: the Admin stays separate from members, as the AGT spec has it |

- Roles are `Traveller < Archivist < Manager` in `src/lib/api.ts` with `roleAtLeast()` (MEM-1; Manager from 1.1.0,
  #44). Only the Admin creates local members; AGT members are created by their first sign-in (IAM-7).
- A Manager decides on a published log's open revision (accept or reject) before editing the log directly, so a
  proposed change never silently disappears. Other members' drafts stay private from Managers as from Archivists.
- `iam.defaultRole: Traveller`; `config.example.yaml` shows `iam.roleMap` keyed by IAM tiers
  (`READ`, `WRITE`, `SUBADMIN1`, `SUBADMIN2`, `ADMIN`), e.g. `SUBADMIN1`/`SUBADMIN2` → `Archivist` and, from 1.1.0,
  `ADMIN` → `Manager` (IAM-7). The default `iam.roleMap` stays empty: installations map tiers themselves.
- No security levels (MEM-2): every published log is public.
- No anonymous writes, so no ALTCHA (§11). The Google Form is closed at cut-over (§10).
- A member has a **Traveller name**: for AGT members their `username` (the AGT Traveller Name, MEM-6); for local
  members a `display_name` the Admin sets (MEM-7 allows extra fields). It is the **Reporting Traveller** of a
  Traveller's logs. Reporting Traveller is not the subject of a log: in the sheet, 9 of 16 published logs were
  reported by AGTDarkShadow04 about other Travellers, who go in **Mentioned Traveller(s)**.
- Deleting a member keeps their logs (the reporting traveller is text); the README says so (MEM-7).

## 4. Data model (SQLite, STRICT tables, DATA-6..DATA-9)

| Table | Columns (besides `id`, `created_at`, `updated_at`) |
| --- | --- |
| `logs` | `status` (`draft`, `submitted`, `changes_requested`, `published`, `rejected`, `unpublished`), `author_id` (member, nullable for imported logs), `title`, `body` (plain text with paragraphs, not Markdown: the CSV carries it raw), `start_date`, `end_date` (`YYYY-MM-DD` text), `significance`, `event_type`, `galaxy`, `region`, `system`, `planet`, `coordinates`, `planet_index` (0–15, optional, for portal glyphs only), `reporting_traveller`, `mentioned_travellers`, `mentioned_civilizations` (comma-separated text, exactly as the CSV needs), `sort_key` (integer, the CSV order, §5), `submitted_at`, `published_at`, `version` |
| `log_events` (arrives with #9) | `log_id`, `actor` (member, Admin or import), `action` (`created`, `submitted`, `changes_requested`, `resubmitted`, `published`, `rejected`, `unpublished`, `revision_accepted`, …), `note`; a log's history, shown to its author and to Archivists. Replaces a single overwritten review-note column |
| `log_names` | `log_id`, `kind` (`traveller` or `civilization`), `name`, `normalized_name`; derived from the comma-separated fields on every write, for traveller and civilization pages and filters |
| `logs_fts` | FTS5 index over title, body, places and names |
| `log_links` | `log_id`, `position` 1–5, `url` |
| `log_images` | `log_id`, `position` 1–3, `url` **or** `upload_id`, `caption`, `credit` |
| `uploads` | `owner_id`, `mime_type`, `size`, `sha256`, `width`, `height` (file at `data/uploads/<uuid>.<ext>`, DATA-9) |
| `log_revisions` | A proposed change to a published log: the full edited log as JSON, `author_id`, `status` (`submitted`, `changes_requested`, `accepted`, `rejected`), `base_version`. At most one open revision per log; a second edit updates it. Its notes go to `log_events` |
| `members`, `member_sessions` | §9.4 / §9.5, plus `display_name` (#6, migration 0004) |
| `settings`, `admin`, `sessions`, `app_secrets` | As in every AGT app |

Step 4 (#7) creates `logs`, `log_links`, `log_images`, `log_names` and `logs_fts`. The columns and tables that need
members or uploads arrive with them: `logs.author_id` (#6/#9), `log_events` and `log_revisions` (#9), and
`log_images.upload_id` with `uploads` (#10). The sheet import (#11) adds `logs.import_key` (the row's start date,
title and reporting traveller, unique, so a second import adds nothing) and `logs.admin_note` (the sheet's private
Admin Notes); #9 moved those notes into `log_events` (migration 0005) and added `logs.author_id`.

Controlled values live once in `src/lib/` and are shared by the form, the server and the import:

- **Significance:** `Major`, `Minor`, `Low`, `Event Detail`, `Insignificant`.
- **Event type:** `Political`, `Base`, `AGT Event`, `Anniversary`, `Community Event`, `Expedition`, `Lore`,
  `Org Notice`, `Knowledge`, `Exploration`, `Artistic`, `Natural Wonder`, `Heritage`, `Military`, `Embassy`.
- **Galaxy:** the 256 No Man's Sky galaxies, default `Hyades` (`GALAXIES` in `src/lib/logFields.ts`, from the list the
  maintainer supplied; matched ignoring case, stored in its canonical spelling).

These are the History App's own lists (from the sheet's *AGT Import History format* tab), so they change only in code,
together with the History App. Display labels are translated; the stored values stay English (they go into the CSV).

Validation (`src/lib/validation.ts`, FE-6): title required, with a non-blocking notice outside 4–6 words (9 of the 16
published titles have 2–3 words, so it never blocks, and the import skips it); body required, at most 1,500
characters counted as Unicode code points like the form (the longest published body has 734); start date required, end date not before it; galactic
coordinates `XXXX:XXXX:XXXX:XXXX` hex when given; links and image URLs `http:`/`https:` only (SEC-13).

## 5. The published CSV (the compatibility contract)

`GET /api/published-logs.csv` (public, no auth) returns what the sheet's *Publish to web* CSV of ProcessedLogs
returns today; consumers only change the URL. The app does not depend on how any consumer reads it.

The golden file is the real published CSV, committed unmodified as `tests/fixtures/sheet/ProcessedLogs.csv`
(10,195 bytes, 16 published logs; `.gitattributes` keeps its bytes). Its exact format:

| Aspect | Rule |
| --- | --- |
| Encoding | UTF-8, **no BOM** |
| Row separator | **CRLF** between rows; **no line break after the last row** |
| Line breaks inside a cell | **LF**, inside a quoted cell (body text paragraphs) |
| Quoting | Minimal: a cell is quoted only when it contains `,`, `"`, CR or LF; `"` is doubled. Rewriting the parsed file this way reproduces it byte for byte |
| Width | Every row has exactly **30 cells** |
| Row 1 | `Published reports are displayed here.` and 29 empty cells |
| Row 2, the header | Every cell starts with **one space** (`QUERY` joins two header rows): ` Publish?`, ` Admin Notes`, ` Start Date`, ` Significance ` (with a trailing space too), ` Region`, ` System`, ` Planet`, ` Body Text (1500 characters max.)`, ` Mentioned Traveller(s)`, ` End Date`, ` Title (4-6 words)`, ` Galaxy`, ` Event Type`, ` Reporting Traveller`, ` Galactic Coordinates`, ` Image 1`, ` Image 2`, ` Link 1` … ` Link 5`, ` Image 1 Caption`, ` Image 2 Caption`, ` Image 1 Credit`, ` Image 2 Credit`, ` Mentioned Civilization(s)`, ` Image 3`, ` Image 3 Caption`, ` Image 3 Credit` |
| Data rows | One per published log, in **original submission order** (the order of ProcessingLogs, not by date: the 2021 and 2020 logs sit mid-file), by `sort_key`: the import numbers rows in file order; a new log gets the next number at its first submission. A log keeps its place when it is edited, unpublished and published again |
| No published logs | Row 1 and the header only, still without a final line break |
| `Publish?` | Always `Y` |
| `Admin Notes` | **Always empty**: review notes are private. (In the sheet a note on a published row would be public) |
| Dates | `DD-MMM-YYYY`, English month abbreviations (`01-Jun-2026`); an empty end date is an empty cell |
| Values | Exactly as stored, including leading spaces from the sheet (` Linannaq Terminus`); the import keeps them. New input is trimmed |
| Uploaded images | The absolute URL on this app: `site.publicUrl` + `/uploads/<id>.<ext>` |

Tests: `src/lib/processedLogsCsv.test.ts` writes the 16 logs parsed from the golden file and compares the result
with its bytes, and covers the empty CSV and cells with quotes, commas and line breaks; a server test imports the golden file through the sheet import and compares
`GET /api/published-logs.csv` with it byte for byte. The response is `text/csv; charset=utf-8`, generated on each
request from the published logs, with SEC-3 caching.

Values are not neutralized against spreadsheet formulas (the sheet's CSV isn't, and consumers read raw values);
validation refuses a title, name or caption that starts with `=`.

Google's published CSV can be read by scripts on any website (it allows cross-origin reads); this app's CSV
cannot, because the spec forbids CORS (SEC-6). That only matters to a consumer that fetches the CSV from a browser
page, and would then be a deviation to decide.

Also offered: the same logs as JSON, paginated (API-8) and documented in OpenAPI, which is `GET /api/logs` (#7), so
no second JSON route was added (#8). Uploaded image URLs arrive with uploads (#10).

## 6. Features

### 6.1 Core

1. **Public feed** (`/`): published logs newest first by start date, as cards with title, AGT stardate and date,
   significance and event-type badges, location (galaxy › region › system › planet), first image, reporting
   traveller and an excerpt. Paginated (API-8). A History App banner at the top (6.1.5).
2. **Log page** (`?log=<id>`, FE-4): full text, all images with captions and credits, links, mentioned travellers and
   civilizations (each a link to their page), dates with the **AGT stardate** (`year + 1716` `.DD.MM`, as the
   sheet computes it), galactic coordinates, and **Open in the AGT History App**. Its author and Archivists also see
   its status and history (`log_events`).
3. **Writing and editing** (`?page=write`, `?page=my-logs`): one form with a live preview of the log card, a
   character counter, autosaved server-side drafts, **Submit for review**. Own logs list with status, the
   Archivist's note when changes are requested, edit, withdraw, delete before publication, revise and resubmit a
   rejected log. A **My logs** badge in the header counts logs waiting for the author (changes requested), because
   the server sends no email or messages. Editing a published log creates a
   **revision**: the published text stays live until an Archivist accepts it. Every change carries `version`
   (`409 conflict` otherwise). Every published log's page offers **Propose a change** to its author and to Archivists
   (1.1.0, #44), imported logs included; Managers get **Edit** there instead.
4. **Review queue** (`?page=review`, Archivists): submitted logs and revisions, oldest first, with a side-by-side
   diff for revisions; **Publish**, **Request changes** (note required), **Reject**, **Unpublish**, **Delete** (with a
   confirmation), and edit before publishing (the sheet's "Report Text (Edited)" step). The queue count shows in the header for Archivists.
5. **AGT History App promotion:** a header icon button and footer link; a banner on the feed ("See the complete HTF
   history, with the timeline and every AGT record, in the AGT History App"); a link on every log page. The URL is the
   setting `site.historyAppUrl` (default `https://history.nms-agt.com`).
6. **Maintainer credit in the footer:** "Maintained by HTF Internal Records Division", linked, next to the UI-7 support
   link. The sentence is translated ("Maintained by {{name}}"); the name and the link are the settings
   `site.maintainerName` (default `HTF Internal Records Division`) and `site.maintainerUrl` (default
   `https://www.nms-htf.com/about/divisions/internal-records`). An empty name hides the credit.
7. **Sheet import** (Admin, **Import** tab, as AGT Galactic Trivia #22): upload the CSV downloads of
   **ProcessingLogs**; preview, then import in one transaction. Rows keep the file's order (`sort_key`). `Y` rows
   become published, `N` rows `rejected`, empty ones `submitted`; the admin notes are kept privately
   (`logs.admin_note` until `log_events` arrives with #9). Values are kept as they are, leading spaces included. A
   second import of the same file adds nothing. The ProcessedLogs CSV and Form Responses 1 work too, since columns are
   found by name. A deviation from SEC-9 (CSV uploads), §8.
8. **Image uploads** (SEC-9): PNG/JPEG/WebP/GIF by magic bytes, 10 MB, at most 3 per log, served inline with
   `nosniff`. An image on an unpublished log is visible to its author, Archivists and the Admin only (a deviation:
   SEC-9 says Admin only, §8). Unreferenced uploads are removed by a daily job that enters the operation lock's
   activity (BAK-8); `uploads/` is part of every backup (DATA-10).
9. **External images** (image URLs, mostly the NMS wiki) are rendered with `loading="lazy"`,
   `referrerPolicy="no-referrer"` and a placeholder when they fail; the README says visitors' browsers load them
   from their hosts (SEC-14).
10. **Admin Logs tab**: every log in every status but draft; publish, request changes, reject, unpublish, delete; and a CSV preview, so the Admin can
   run the archive without a member account. It never edits content (the Admin stays separate from members).
11. **Manage page** (`?page=manage`, Managers, 1.1.0, #44): every log but other members' drafts, with the search and
   filters of 6.2 and a status filter; per log **Edit** (directly, published logs included), **Publish**/**Unpublish**,
   **Delete** and **History**. It is what makes the imported archive editable.

### 6.2 Additions (all in 1.0)

| Feature | Why | Cost |
| --- | --- | --- |
| **Search and filters** on the feed: text (FTS5), event type, significance, galaxy/region/system, traveller, civilization, date range; all in the URL | The archive grows; finding "every Base log in Oimudumu" is the main reader need | Medium |
| **Traveller and civilization pages** (`?traveller=`, `?civilization=`): every log that mentions or was reported by them | Gives each HTF Traveller a service record | Small |
| **Timeline view** by year and stardate | A quick overview; the History App stays the full experience | Small |
| **Portal glyphs** for a log's location (UI-14): from the galactic coordinates plus the optional planet index (0 when not given) | Lets readers travel to the site in game | Small |
| **Atom feed** (`/api/published-logs.atom`) | Discord bots and readers can follow new logs without the server sending anything (SEC-14 forbids webhooks) | Small |
| **Statistics** page: logs per year, type, region and traveller | Useful for HTF Directorate reports | Small |
| **Duplicate notice** when a new log has the same title or the same start date and system as another | Catches double submissions from the form era | Small |

Not suggested: email notifications sent by the server (SEC-14 forbids outbound requests; Discord announcements came
later as an agreed deviation, #36), comments
(moderation load), anonymous submissions (would need ALTCHA and a moderation queue, §11).

## 7. Architecture

Standard AGT layout (§4, §5), copied from the reference implementation `agt_event_calendar` v3.1.0 and from
`agt_trivia` for members, AGT sign-in and the CSV import: Fastify 5 + TypeBox, `better-sqlite3`, React 19 + Vite 8,
`index.html` (public and member UI) and `admin.html` (dashboard), `node:test` and Playwright, Docker Compose and
systemd. New pieces:

| Path | Purpose |
| --- | --- |
| `src/lib/logFields.ts` | Significance, event types, galaxies, the stardate and portal-code helpers |
| `src/lib/processedLogsCsv.ts` | The CSV writer for §5 (header constant, date format, row mapping), shared with the import's tests |
| `server/logs*.ts`, `server/review*.ts` | Log service, review workflow, revisions |
| `server/uploads.ts` | Upload detection, storage, serving, clean-up |
| `server/sheetImport.ts` | The import (ported from AGT Galactic Trivia) |
| `src/htf-theme.css` | The HTF theme (§8) |
| `public/HtfLogo.png`, `public/HtfLogo-256.webp`, `public/favicon-64.webp` | The logo as supplied (456 KB, 1000 px), and the header and favicon sizes made from it once and committed, so the build needs no image library (STACK-1); `assets.test.ts` checks all three by SHA-256 |

Config keys beyond the standard set (CFG-5): `site.publicUrl` (absolute URL used for upload links in the CSV and the
Atom feed; required once uploads exist; config file only), `uploads.maxImageBytes` (the spec's CFG-6 key),
`rateLimits.memberUploads`.

Dashboard-editable settings beyond the standard `site.title` and `site.supportUrl` (CFG-6), each an
`EDITABLE_SETTINGS` entry with its `config.yaml` key, resolved config file → Settings tab → default (CFG-7), and
returned by `GET /api/settings/public` for the UI:

| Key | Default | Rule |
| --- | --- | --- |
| `site.historyAppUrl` | `https://history.nms-agt.com` | An absolute `http:` or `https:` URL, like `site.supportUrl` |
| `site.maintainerName` | `HTF Internal Records Division` | 0–100 characters; empty hides the footer credit |
| `site.maintainerUrl` | `https://www.nms-htf.com/about/divisions/internal-records` | An absolute `http:` or `https:` URL |
| `site.htfUrl` | `https://www.nms-htf.com` | An absolute `http:` or `https:` URL; the footer's link to the main HTF website |

## 8. Deviations to record in `AGENTS.md`

| Rule | What differs | Why |
| --- | --- | --- |
| UI-1, UI-5, UI-6, UI-7, UI-9, UI-16, §15 "one family" | **HTF theme.** `src/agt-base.css` stays an unmodified copy; `src/htf-theme.css`, imported right after it, (1) redefines the accent tokens: `--agt-orange` → teal `#4fd1c5` (text accent, links, focus; 10.6:1 on `--bg`), `--agt-red-orange` → dark teal `#0f766e` (primary buttons, scrollbar; white text 5.5:1), `--agt-red` → `#2dd4bf` (primary and selected borders), `--line`/`--line-strong` → the same teal at 0.22/0.55, and the root `color`; (2) overrides the base rules that hard-code red (`rgba(255, 5, 0, …)` hover and focus glows, selected tabs, the page gradients) with teal; (3) puts **red back** where it means danger: `.field [aria-invalid='true']`, `.error-note`, `.field-error`, `.admin-notice.danger` and danger buttons use `--htf-danger: #ff0500`. A new token `--htf-magenta: #e05aa8` (5.8:1) marks Major-significance badges and the History App banner, nothing else. The HTF logo (`public/HtfLogo.png`, SHA-256 `451eaf5f…6561cb4`, and its committed 256 px and 64 px WebP copies, all checked by `server/test/assets.test.ts`) is the header logo and the favicon; the brand lockup reads "Hyades Travellers Foundation" / "Operations Log"; the footer says "A subgroup of the Alliance of Galactic Travellers". Layout, components and fonts are AGT's; `assets.test.ts` lists every overridden selector so a new spec version's base stylesheet is reviewed against them; axe WCAG 2.2 AA checks every page | HTF identity, agreed with the maintainer and the logo's copyright holder |
| SEC-9 | (a) The Admin's sheet import accepts two CSV files (text checked, at most 1 MiB, parsed in memory and discarded), as AGT Galactic Trivia does. (b) Images on unpublished logs are visible to their author and to Archivists as well as the Admin | (a) bringing in the existing archive; (b) authors and reviewers must see what they review |

## 9. Delivery plan

Tracked in agtdarkshadow04/agt_htf_operations_log#2, with a sub-issue per step and per addition; each is one or more PRs (WF-3). The app started at `0.1.0`
(VER-7) and released `1.0.0`. Testing the deployed 1.0.0 showed two gaps, so the cut-over moved to **1.1.0**: the
header brand did not link home (1.0.1, #43), and nobody could edit a published log written by someone else, the
imported archive included (the Manager role, 1.1.0, #44). Discord announcements (#36) follow in 1.2.0.

| Step | Contents | Depends on |
| --- | --- | --- |
| 0. Prerequisites | Registry PR on the spec repo (port 8083): agtdarkshadow04/agt_webapp_specification#90. Done: the repository rename; the HTF logo, its permission, the colours and the golden CSV (in this PR) | — |
| 1. Scaffold | The full AGT skeleton from the reference: config, first-run setup, Admin sessions, headers, rate limits, OpenAPI, logging and audit log, backup and restore, translations in all 10 locales, Docker, systemd, Caddy example, CI, README, AGENTS.md, CHANGELOG | 0 |
| 2. HTF theme | `htf-theme.css`, logo, brand lockup, footer with the maintainer credit (`site.maintainerName`, `site.maintainerUrl`), deviation rows, axe checks | 1 |
| 3. Members and AGT sign-in | §9.4 and §9.5, ported from AGT Galactic Trivia; roles Traveller and Archivist; display names | 1 |
| 4. Logs and the public feed | Schema, controlled values, public reads, feed and log page, stardates | 1 |
| 5. The CSV | `GET /api/published-logs.csv` and the golden-file test; the JSON list | 4 |
| 6. Writing and review | Drafts, submit, the review queue, revisions with diff, `log_events` history, the My logs badge, delete, versions, audit summaries, the Admin Logs tab | 3, 4 |
| 7. Images | Uploads, serving, visibility, clean-up, backup of `uploads/` | 6 |
| 8. Sheet import | The Import tab, preview, idempotent import, fixtures cut from the uploaded sheet | 4 |
| 9. History App promotion | `site.historyAppUrl`, banner, header/footer/log links | 4 |
| 10. Additions | Search and filters, traveller/civilization pages, Atom feed, timeline, glyphs, statistics, duplicate notice (each its own PR) | 4–6 |
| 11. Release 1.0.0 | Release PR with TEST-6..TEST-9 (done, `v1.0.0`) | all |
| 12. 1.0.1 | The header brand links to the home page (#43) | 11 |
| 13. 1.1.0: Manager | The Manager role and the Manage page; **Propose a change** on every published log; the `members` rebuild for the new role (#44) | 11 |
| 14. Cut-over on 1.1.0 | Deploy 1.1.0; import the sheet; compare the app's CSV with the sheet's byte for byte; point consumers of the sheet's CSV URL at the app; close the Google Form with a link to the app; keep the sheet read-only as an archive (#20) | 12, 13 |
| 15. 1.2.0: Discord | Discord announcements of first-published logs, a permanent deviation (#36) | 14 |

Every PR runs `npm run check`, and every UI change `npm run test:e2e` (TEST-6).

## 10. Open questions

None blocking. Decided with the maintainer: the CSV format (golden file in this PR), roles, images, the teal theme
with red errors and sparing magenta, re-review of edits, the logo and its credit, the repository name, who sets the
Reporting Traveller, Archivists publishing their own logs, the 1.0 scope, and (after 1.0.0) the Manager role, its
editing of published logs, the Admin staying separate, and the cut-over on 1.1.0. Raise new questions in the
sub-issue they belong to.
