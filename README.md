# HTF Operations Log

> **AI Disclosure:** This software was created using generative AI.

HTF Operations Log is the archive of operations logs of the Hyades Travellers Foundation (HTF), a subgroup of the
Alliance of Galactic Travellers (AGT) in No Man's Sky. It replaces the Google Form and Google Sheet that HTF
Travellers have used to submit their logs, and it publishes the logs as a CSV in the same format as the sheet, so the
[AGT History App](https://history.nms-agt.com) keeps reading them. The History App remains the most complete way to
explore HTF history, and this app links to it throughout.

It runs completely locally, with **Docker Compose** or as a **systemd service** on Ubuntu/Debian: a Fastify server
with a SQLite database serves the public pages and an admin dashboard.

> **Status: 1.0.0, in release.** The first release of the app that replaces the HTF Google Form and Sheet: the
> public feed with search, filters, the timeline, statistics, traveller and civilization pages, portal glyphs and an
> Atom feed; the published CSV the AGT History App reads; members with optional AGT sign-in, who write logs that
> Archivists review and publish, and Managers edit any log directly; image uploads; and the admin dashboard
> (operations logs, members, settings, logs, the sheet import, backup & restore). See [Moving from the Google Sheet](#moving-from-the-google-sheet) for the
> cut-over, the [development plan](docs/PLAN.md) and the tracking issue
> [#2](https://github.com/agtdarkshadow04/agt_htf_operations_log/issues/2).

It wears the HTF colours, teal with a touch of magenta, on the standard AGT layout.

- No cloud services, no third-party CDNs, and no outbound requests from the server, except to AGT IAM while
  [AGT sign-in](#agt-sign-in) is on (it is off by default).
- All data lives in one data directory: a Docker volume, or `/var/lib/agt-htf-operations-log` for a local installation.

## Contents

- [Installation](#installation)
- [First run](#first-run)
- [Configuration reference](#configuration-reference)
- [Admin dashboard](#admin-dashboard)
- [Members](#members)
- [AGT sign-in](#agt-sign-in)
- [Discord announcements](#discord-announcements)
- [Operations logs](#operations-logs)
- [Backup & restore](#backup--restore)
- [Logs](#logs)
- [Content safety](#content-safety)
- [Development](#development)
- [Troubleshooting](#troubleshooting)
- [Credits](#credits)

## Installation

Choose one method: [Docker Compose](#docker-compose) (recommended) or a [local installation](#local-installation-ubuntudebian) on Ubuntu 24.04 LTS or Debian 12/13.

### Docker Compose

Requirements: Docker with the Compose plugin.

Installations run released versions. Replace `vX.Y.Z` below with the latest release from the [releases page](https://github.com/agtdarkshadow04/agt_htf_operations_log/releases); never run `main` in production.

```bash
git clone https://github.com/agtdarkshadow04/agt_htf_operations_log.git
cd agt_htf_operations_log
git checkout vX.Y.Z
cp config.example.yaml config.yaml
cp .env.example .env
```

Edit `.env` and set a temporary `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` (see [First run](#first-run)). Edit `config.yaml` if you need anything other than the defaults; every key is optional.

```bash
docker compose up -d --build
```

The app is served over plain HTTP on port 8083 of this host only: `http://localhost:8083/`. The admin dashboard is at `http://localhost:8083/admin`. To make it reachable from other machines, put a TLS proxy in front (see [TLS and reverse proxies](#tls-and-reverse-proxies)).

What `docker-compose.yml` sets up:

| Item | Details |
| --- | --- |
| Volume `htf-operations-log-data` → `/app/data` | SQLite database, log store, uploads and automatic pre-restore backups. Survives restarts and image upgrades. |
| `./config.yaml` → `/app/config.yaml` | Mounted **read-only**. |
| `env_file: .env` | Secrets and bootstrap values only (`AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD`). |
| Port `127.0.0.1:8083` | One HTTP port, published on the host's loopback interface only. Inside the container the app listens on `0.0.0.0` (`AGT_HTF_OPERATIONS_LOG_SERVER_HOST`, set by the `Dockerfile`). |
| Healthcheck | `GET /api/health`. |
| User | The container runs as the non-root `node` user with a read-only root filesystem. |

### Local installation (Ubuntu/Debian)

The app runs as a hardened systemd service under its own system user. Paths:

| Path | Contents |
| --- | --- |
| `/opt/agt-htf-operations-log` | The code and the built app |
| `/etc/agt-htf-operations-log/config.yaml` | Configuration |
| `/etc/agt-htf-operations-log/.env` | Secrets and bootstrap values (`AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD`), readable only by root |
| `/var/lib/agt-htf-operations-log` | Database, log store, uploads and automatic pre-restore backups (created by systemd) |

1. Install Node.js 26 from NodeSource, plus Git and the build tools for the SQLite driver:

   ```bash
   curl -fsSL https://deb.nodesource.com/setup_26.x -o /tmp/nodesource_setup.sh
   sudo -E bash /tmp/nodesource_setup.sh
   sudo apt-get install -y nodejs git build-essential python3
   ```

2. Create the system user, then download the latest release and build it. Replace `vX.Y.Z` with the latest release from the [releases page](https://github.com/agtdarkshadow04/agt_htf_operations_log/releases):

   ```bash
   sudo useradd --system --home-dir /var/lib/agt-htf-operations-log --shell /usr/sbin/nologin agt-htf-operations-log
   sudo git clone https://github.com/agtdarkshadow04/agt_htf_operations_log.git /opt/agt-htf-operations-log
   sudo git -C /opt/agt-htf-operations-log checkout vX.Y.Z
   cd /opt/agt-htf-operations-log
   sudo npm ci
   sudo npm run build
   sudo npm prune --omit=dev
   ```

3. Create the configuration:

   ```bash
   sudo mkdir -p /etc/agt-htf-operations-log
   sudo cp config.example.yaml /etc/agt-htf-operations-log/config.yaml
   sudo cp .env.example /etc/agt-htf-operations-log/.env
   sudo chmod 600 /etc/agt-htf-operations-log/.env
   ```

   Edit `/etc/agt-htf-operations-log/config.yaml` and set the data directory (the service can only write there):

   ```yaml
   storage:
     dataDir: /var/lib/agt-htf-operations-log
   ```

   Edit `/etc/agt-htf-operations-log/.env` and set a temporary `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` (see [First run](#first-run)).

4. Install and start the service:

   ```bash
   sudo cp deploy/agt-htf-operations-log.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now agt-htf-operations-log
   ```

The app is served over plain HTTP on port 8083, listening on `127.0.0.1` only: `http://localhost:8083/`, and the admin dashboard at `http://localhost:8083/admin`. To make it reachable from other machines, put a TLS proxy in front (see [TLS and reverse proxies](#tls-and-reverse-proxies)). Logs: `journalctl -u agt-htf-operations-log`.

### TLS and reverse proxies

The app serves **plain HTTP only**, so by default it is reachable **only from the host it runs on**: a local installation listens on `127.0.0.1` (`server.host`), and Docker Compose publishes the port on `127.0.0.1` only. To serve it to other machines, put your own TLS-terminating reverse proxy (Caddy, nginx, Traefik, …) in front of it. Never expose the plain HTTP port itself: the admin password would cross the network unencrypted. If a login or setup request arrives over plain HTTP from another machine, the server log gets a `security` warning.

1. Install the proxy on the same host. [`deploy/Caddyfile.example`](deploy/Caddyfile.example) is a complete Caddy configuration, including automatic certificates; it proxies to `127.0.0.1:8083`.
2. Set `server.trustProxy` in `config.yaml` to the address the app sees the proxy connect from, so client IPs and HTTPS are detected: `127.0.0.1` for a local installation, or the Docker network's gateway or the proxy container's address/CIDR with Docker.
3. Keep `session.secureCookie: auto` (the default): the admin session cookie is then marked `Secure` for HTTPS requests.

Only if the proxy runs on **another machine**, make the app listen where that proxy can reach it: set `server.host` to that interface's address (local installation), or change the published address in `docker-compose.yml` (for example `"192.0.2.10:8083:8083"`, Docker). Then restrict that port to the proxy's address with a firewall.

### Upgrading

Every release is a `vX.Y.Z` tag; [`CHANGELOG.md`](CHANGELOG.md) lists what changed. A new major version (the first number) may need action from you; minor and patch versions never do.

1. Read the **Upgrade notes** in [`CHANGELOG.md`](CHANGELOG.md) for every version between yours and the new one. The dashboard header shows the version you run.
2. Download a backup (see [Backup & restore](#backup--restore)) and keep it until the new version works. You need it to roll back.
3. Check out the new release tag and rebuild. Database migrations run automatically at startup.

Docker Compose:

```bash
git fetch --tags
git checkout vX.Y.Z
docker compose up -d --build
```

Local installation:

```bash
cd /opt/agt-htf-operations-log
sudo git fetch --tags
sudo git checkout vX.Y.Z
sudo npm ci
sudo npm run build
sudo npm prune --omit=dev
sudo systemctl restart agt-htf-operations-log
```

### Rolling back

Downgrading in place is not supported: when the newer version has migrated the database, the previous version refuses to start (`Database schema version N is newer than this application supports`). To go back, run the previous release on a fresh database and restore the backup you took before the upgrade:

1. Stop the app, check out the previous release tag and move the database aside. The files are kept in `rollback/` in the data directory, so nothing is deleted.

   Docker Compose:

   ```bash
   docker compose down
   git checkout vX.Y.Z
   docker compose run --rm --no-deps --entrypoint sh htf-operations-log -c 'mkdir -p /app/data/rollback && mv /app/data/agt-htf-operations-log.sqlite* /app/data/rollback/'
   ```

   Local installation:

   ```bash
   sudo systemctl stop agt-htf-operations-log
   cd /opt/agt-htf-operations-log
   sudo git checkout vX.Y.Z
   sudo -u agt-htf-operations-log sh -c 'mkdir -p /var/lib/agt-htf-operations-log/rollback && mv /var/lib/agt-htf-operations-log/agt-htf-operations-log.sqlite* /var/lib/agt-htf-operations-log/rollback/'
   ```

   If the error names the log store (`Log store schema version …`), move `logs.sqlite*` aside the same way.

2. Set `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` in `.env` again and rebuild and start the previous version: `docker compose up -d --build`, or `sudo npm ci && sudo npm run build && sudo npm prune --omit=dev && sudo systemctl start agt-htf-operations-log`.
3. Create a temporary admin account at `/admin` (see [First run](#first-run)), then restore the backup under **Backup & restore → Restore** (see [Restore](#restore)). The restore brings back your data, settings and admin account.
4. Remove `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` from `.env` again and restart.

## First run

1. Set a temporary setup password in `.env` (`/etc/agt-htf-operations-log/.env` for a local installation):

   ```dotenv
   AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD=some-long-random-value
   ```

2. Start the app and open `/admin`. Because no admin account exists yet, the dashboard shows a setup screen.
3. Enter the setup password, then choose the admin **username** (1–64 characters; surrounding spaces are removed) and a **new** admin password (12–1024 characters). The setup password does not become the admin password and cannot be reused as it.
4. **Remove `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` from `.env` and restart**: `docker compose up -d` with Docker, or `sudo systemctl restart agt-htf-operations-log` for a local installation.

The setup password is used **only on first run**. Once the admin account exists it is ignored permanently and the setup endpoint is disabled, even if the variable is still set. While it is still set, the server logs a warning at every startup and the dashboard shows a reminder to remove it. If no admin exists and the variable is unset or empty, setup is refused with a message telling you to set it and restart.

There is exactly one admin account. Its password is stored only as a salted one-way scrypt hash; the plaintext is never stored or logged. The admin can change it under **Account**.

## Configuration reference

Configuration comes from three places:

- **`config.yaml`** (mounted read-only with Docker; `/etc/agt-htf-operations-log/config.yaml` for a local installation) for everything that is not secret. It is validated at startup against a schema: an invalid value or an unknown key stops the server with an error naming the bad key. A missing file means "all defaults".
- **The process environment**, for the variables below only. `.env` holds the operator's secrets and bootstrap values; the others are set by the shipped `Dockerfile`, systemd unit or development tooling, and you change them only by editing those files.
- **Dashboard settings** for the keys in the second table below, unless `config.yaml` defines them.

| Variable | Set by | Purpose |
| --- | --- | --- |
| `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` | You, in `.env` | First-run setup only (see [First run](#first-run)). At most 1024 characters: while no admin exists, a longer value stops the server. |
| `AGT_HTF_OPERATIONS_LOG_IAM_API_KEY` | You, in `.env` | The API key of the App ID that `iam.appId` names, for [AGT sign-in](#agt-sign-in). Sent only to `iam.baseUrl`; never logged or returned. |
| `AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL` | You, in `.env` | The Discord webhook of [Discord announcements](#discord-announcements) (`https://discord.com/api/webhooks/<id>/<token>`; any other value stops the server). Sent only to Discord; never logged, stored, backed up or returned. |
| `AGT_HTF_OPERATIONS_LOG_CONFIG_FILE` | `Dockerfile` / systemd unit | Path of `config.yaml` (default `./config.yaml`). |
| `AGT_HTF_OPERATIONS_LOG_SERVER_HOST` | `Dockerfile` | Listen address when `server.host` is not in `config.yaml`. The Docker image sets `0.0.0.0`. |
| `AGT_HTF_OPERATIONS_LOG_STATIC_DIR` | Development only | Override path to the built `dist/`. |
| `NODE_ENV` | `Dockerfile` / systemd unit | `production`. |

`.env` is git-ignored and never included in backups. `config.example.yaml` documents every key with its default.

### Precedence: the config file always wins

Settings in the second table can also be changed in the dashboard (**Settings**). When `config.yaml` defines one of them:

- the dashboard shows it as read-only, marked "Set in the configuration file", and
- the API rejects any attempt to change it with `409`, for example: *"`site.title` is defined in the configuration file and cannot be changed from the dashboard."*

This is enforced on the server. No API path, migration, backup restore or bulk update can override a key defined in the config file.

### Config-file-only keys

| Key | Default | Description |
| --- | --- | --- |
| `server.host` | `127.0.0.1` | Listen address. When unset, `AGT_HTF_OPERATIONS_LOG_SERVER_HOST` is used if set (`0.0.0.0` in the Docker image), else `127.0.0.1`, so a default installation is reachable from its own host only. See [TLS and reverse proxies](#tls-and-reverse-proxies). |
| `server.port` | `8083` | Listen port (the app's port in the AGT app registry). |
| `server.trustProxy` | `false` | `true`, or the proxy's IP/CIDR (string or list), when behind a reverse proxy. |
| `server.logLevel` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `storage.dataDir` | `data` | Data directory, relative to the working directory (`/app` in Docker). |
| `storage.databaseFile` | `agt-htf-operations-log.sqlite` | SQLite file, relative to `dataDir`. |
| `storage.uploadsDir` | `uploads` | Uploaded files, relative to `dataDir`. |
| `storage.backupsDir` | `backups` | Automatic pre-restore backups and temporary files, relative to `dataDir`. |
| `storage.logDatabaseFile` | `logs.sqlite` | Log store (server log and audit log), relative to `dataDir`. Never part of a backup. |
| `session.ttlHours` | `12` | Admin and member session lifetime. |
| `session.secureCookie` | `auto` | `auto` marks the cookie `Secure` for HTTPS requests; `true`/`false` force it. |
| `rateLimits.login` | `max: 10`, `windowMinutes: 15` | Sign-in and password-change attempts per client; the Admin's sign-in, the member sign-in, AGT sign-in and each password change count separately. |
| `rateLimits.setup` | `max: 10`, `windowMinutes: 15` | First-run setup attempts per client. |
| `rateLimits.adminUploads` | `max: 120`, `windowMinutes: 15` | Admin uploads per client: sheet imports (previews included). |
| `rateLimits.memberUploads` | `max: 60`, `windowMinutes: 15` | Image uploads per client by members. |
| `site.publicUrl` | none | The app's public address, for example `https://logs.nms-htf.com`. The published CSV links uploaded images with it, and the [Atom feed](#the-atom-feed) its entries; members can upload images and the Atom feed is served only while it is set. See [Images](#images). |
| `iam.baseUrl` | none | AGT IAM's address: `https://`, or `http://` only to a loopback host; no credentials, query or fragment. |
| `iam.appId` | none | The App ID registered for this app in AGT IAM. |
| `iam.timeoutSeconds` | `10` | How long to wait for AGT IAM's answer (1–60). |
| `discord.timeoutSeconds` | `10` | How long to wait for Discord's answer (1–60). See [Discord announcements](#discord-announcements). |
| `iam.defaultRole` | `Traveller` | The role of an AGT IAM tier `iam.roleMap` does not list. |
| `iam.roleMap` | `{}` | AGT IAM tier → role (`Traveller`, `Archivist` or `Manager`), as AGT IAM sends the tier, case included. See [AGT sign-in](#agt-sign-in). |

### Keys that can also be set in the dashboard

| Key | Default | Description |
| --- | --- | --- |
| `site.title` | `HTF Operations Log` | Browser tab title. |
| `site.supportUrl` | `https://www.nms-agt.com/support` | Support link in the header and footer. |
| `site.historyAppUrl` | `https://history.nms-agt.com` | The AGT History App, linked from the header, the page and the footer. |
| `site.maintainerName` | `HTF Internal Records Division` | The footer's "Maintained by" credit. An empty value hides it. |
| `site.maintainerUrl` | `https://www.nms-htf.com/about/divisions/internal-records` | Link of the maintainer credit. |
| `site.htfUrl` | `https://www.nms-htf.com` | The main HTF website, linked from the footer. |
| `iam.enabled` | `false` | [AGT sign-in](#agt-sign-in). Turning it off signs every AGT member out. |
| `discord.enabled` | `false` | [Discord announcements](#discord-announcements) of first-published logs. |
| `uploads.maxImageBytes` | `10485760` | Largest image a member can upload (1024–10485760, 10 MB). |
| `backup.maxZipBytes` | `209715200` | Maximum backup ZIP upload (200 MB). |
| `backup.maxUncompressedBytes` | `1073741824` | Maximum total uncompressed ZIP size (zip-bomb protection). |
| `backup.maxEntries` | `10000` | Maximum number of ZIP entries. |
| `logs.serverRetentionDays` | `30` | Days server log entries are kept (1–3650). |
| `logs.serverMaxEntries` | `100000` | Maximum number of server log entries (1000–10000000); the oldest are deleted first. |
| `logs.auditRetentionDays` | `365` | Days audit log entries are kept (30–3650). The minimum of 30 stops anyone from erasing recent history by shortening it. |
| `logs.auditMaxEntries` | `1000000` | Maximum number of audit log entries (10000–10000000); failed, denied and rate-limited entries are deleted before successful ones. |

## Admin dashboard

Open `/admin` and sign in. The dashboard has these tabs:

- **Operations logs** (the first tab): every log in the archive by status, the most recently changed first, with its
  author and its open revision, and the review actions an Archivist has: **Publish**, **Request changes**, **Reject**,
  **Unpublish** and **Delete**, so the archive can be run without a member account. Members' drafts stay private: the
  tab only counts them. Below the list, **Published CSV** shows how many logs the AGT History App reads and the first
  rows of the CSV, with a link to the file. In the logs' history, the Admin's steps carry the Admin's username.
- **Members**: create, edit, deactivate and delete member accounts. See [Members](#members).
- **Settings**: the dashboard-editable keys above. Keys defined in `config.yaml` are read-only. Under `iam.enabled`, it
  shows whether AGT sign-in works and, if not, what is missing.
- **Server log**: warnings, errors and other entries the server recorded by itself. A badge on the tab (red when there are errors) and a link in the header show new warnings and errors; opening the tab marks them as seen. See [Logs](#logs).
- **Audit log**: what users did, read-only. See [Logs](#logs).
- **Import**: bring in the logs of the HTF Google Sheet. See [Importing the Google Sheet](#importing-the-google-sheet).
- **Backup & restore**: see below.
- **Account**: change the admin password (other sessions are signed out).

## Members

Members sign in on the public site, with **Sign in** in the header (`/?page=login`). There are three roles, each with
everything the one before it can do:

| Role | Can |
| --- | --- |
| **Traveller** | Write logs, always reported under their own Traveller name, and submit them for review. See [Writing and review](#writing-and-review) |
| **Archivist** | Everything a Traveller can; set any Reporting Traveller; review, publish, unpublish, edit and delete logs; propose a change to any published log and accept it |
| **Manager** | Everything an Archivist can; the **Manage** page, and editing any log directly, published and imported logs included. See [Managing logs](#managing-logs) |

The Admin is not a member, and a member is never the Admin. There is no self-registration: you create **local
members** in the **Members** tab, with a username (3–64 characters: `a`–`z`, digits, `.`, `_` and `-`; sign-in ignores
case and surrounding spaces), a **Traveller name** (the Reporting Traveller of their logs), a role and a first password
(at least 12 characters). **AGT members** are created by their first [AGT sign-in](#agt-sign-in).

While signed in, a member's name and role are in the header; the account button opens their account: their details,
**Change password** (local members; their other sessions are signed out), and **Sign out**.

In the **Members** tab you can search members, change a local member's Traveller name, role and whether they are active,
set their password, and delete them. Changing a role, deactivating a member and setting their password sign them out
everywhere. Deleting a member signs them out and removes their account; their logs stay, with their Reporting
Traveller, which is text. An AGT member's name, role and password come from AGT IAM: you can only activate, deactivate
or delete them.

## AGT sign-in

With AGT sign-in on, members can also sign in with their **AGT account**: their Traveller Name and AGT password, checked
by AGT IAM, the AGT community's identity service. It is **off by default**; while it is off, the server makes no
outbound request at all.

### Setting it up

1. In AGT IAM, register an App ID for this app **without** the `census:update` capability, and assign tiers to the
   travellers who may sign in. Note the App ID and its API key.
2. In `config.yaml`, set `iam.baseUrl` (AGT IAM's address, `https://`), `iam.appId`, and, if you like, `iam.roleMap`
   and `iam.defaultRole` (below).
3. In `.env`, set `AGT_HTF_OPERATIONS_LOG_IAM_API_KEY` to the App ID's API key, and restart.
4. Turn on `iam.enabled` in **Settings** (or set `iam.enabled: true` in `config.yaml`). Settings shows whether AGT
   sign-in works and, if not, what is missing; so does a warning in the server log at startup.

The sign-in page then offers a choice between **Local account** and **AGT account**.

### Roles

Every AGT sign-in sets the member's role again from their AGT IAM tier. `iam.roleMap` maps a tier, exactly as AGT IAM
sends it (case included), to a role; any other tier gets `iam.defaultRole` (`Traveller`). The tier `NOACCESS` never
signs in, and no tier ever makes anyone the installation Admin. The default map is empty: nobody gets more than
`iam.defaultRole` until you map tiers. For example, to make AGT IAM's sub-admins Archivists and its admins Managers:

```yaml
iam:
  roleMap:
    SUBADMIN1: Archivist
    SUBADMIN2: Archivist
    ADMIN: Manager
```

A changed role signs the member out of their other sessions.

### What is sent and stored

At each AGT sign-in, and only then, the server sends one request to `<iam.baseUrl>/api/v1/auth/verify` with the
Traveller Name and password as typed, `iam.appId`, and the API key. It waits at most `iam.timeoutSeconds`, follows no
redirect and never retries. The password goes only to AGT IAM: it is never stored or logged, and neither are AGT IAM's
token or the API key.

The app stores only the member's AGT traveller ID, Traveller Name, tier, role and the time of their last sign-in. A
member's session ends after `session.ttlHours`, or sooner when AGT IAM says so; there is no automatic re-sign-in.

### Turning it off

Turning `iam.enabled` off signs every AGT member out at once. Their accounts stay, and they can sign in again when it is
back on. While AGT sign-in is on but not working (for example without the API key), AGT members cannot use their
sessions either.

## Discord announcements

The app can announce a log in a Discord channel when it is **published for the first time**. It is **off by
default**; while it is off, the server sends nothing to Discord.

### Setting it up

1. In Discord, open the channel's settings, **Integrations → Webhooks**, create a webhook and copy its URL
   (`https://discord.com/api/webhooks/<id>/<token>`).
2. In `.env`, set `AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL` to that URL, and restart. Any other value stops the
   server with one line naming the variable.
3. Make sure `site.publicUrl` is set in `config.yaml`: announcements link to the log's page there.
4. Turn on `discord.enabled` in **Settings** (or set `discord.enabled: true` in `config.yaml`). Settings shows whether
   announcements work and, if not, what is missing, with the announcements waiting, sent and failed; so does a warning
   in the server log at startup. **Send test message** posts a test message to the channel at once.

### Announcing a log

While announcements work, every **Publish** of a log that was never published before has a **Notify Discord** box
beside it, ticked: in the review queue, on My logs and the Manage page, and in the Admin's Operations logs tab. Untick
it to publish quietly. Publishing a log again (after unpublishing it) never announces it again. The
[sheet import](#importing-the-google-sheet) offers the box unticked, for the imported published logs.

An announcement is one message: the log's title in bold, the start of its text followed by a **Read full log** link to
the log's page, then its date with the AGT stardate, its place, significance, event type and reporting traveller. The
log's text is shown as written, never as Discord formatting, so the **Read full log** link is the message's only link.
It mentions nobody, even when the text has `@everyone`, and it never contains anything the public log page does not
show.

### Delivery

Publishing queues the announcement; the server sends waiting announcements every 15 seconds, a few at a time. When
Discord does not answer or refuses, it tries again after 1, 2, 4 and 8 minutes (or as long as Discord asks on `429`),
and after 5 attempts gives up with a warning in the server log. A log unpublished before its announcement goes out is
not announced. While announcements are off, waiting ones stay queued and go out when they are back on. A restore never
sends the announcements waiting in the backup: they are marked failed.

### What is sent and stored

Only the announcement goes to Discord, to the webhook URL, with a timeout (`discord.timeoutSeconds`), no redirects and
at most 64 KiB of Discord's answer read. The webhook URL stays in `.env`: it is never written to `config.yaml`, the
database, a backup or the logs, and the API never returns it. The database keeps, per announcement, its log, its
status, its attempts and the last error's code.

## Operations logs

The home page (`/`) is the public feed of published operations logs, newest start date first, 20 at a time (**Show
more logs** loads the next page). Each card shows the significance and event type, the date and its AGT stardate,
where it happened (galaxy › region › system › planet), the start of the text and the reporting traveller. A log opens
on its own page, with an address you can share: `/?log=<id>`. It shows the full text, the images with their captions
and credits, the galactic coordinates, the travellers and civilizations it mentions, its links, and **Open in the AGT
History App**.

**Portal address.** A log with galactic coordinates shows where to travel in game: its portal address as No Man's Sky
portal glyphs (the bundled NMS Glyphs Mono font) with the same 12-digit code as text beside them, for copying and for
screen readers. The code comes from the coordinates and the log's planet index; without a planet index its first
glyph is 0, and the page says so. The write form previews it as the coordinates are typed.

**Search and filters.** Above the feed, **Search the logs** finds words in the titles, texts, places and names; the
start of a word is enough (`acad` finds "Academy"), and every word must match. **Filters** narrow the feed by event type,
significance, galaxy, region, system (ignoring case), a traveller who reported or is mentioned in the log, a
civilization it mentions, and a range of start dates; the name fields suggest the names the published logs use. All of
it combines and lives in the address, for example `/?q=academy&galaxy=Hyades&from=2026-01-01`, so a search can be
shared or bookmarked and **Back** returns to the previous one. **Clear search and filters** shows the whole feed again.

**Traveller and civilization pages.** Every name on a card or a log page (the reporting traveller, the mentioned
travellers and civilizations) links to that name's page: `/?traveller=<name>` or `/?civilization=<name>`. It shows their
record (how many published logs name them; for a traveller, how many they reported and how many mention them; and the
period from the first to the last start date) above the feed of those logs. Names match ignoring case and extra spaces.

A log has the fields of the Google Form, with these rules (shared by the server and, later, the form):

| Field | Rule |
| --- | --- |
| Title | Required, up to 200 characters. The form asked for 4–6 words; other lengths only get a notice |
| Text | Required, up to 1,500 characters, as in the form; paragraphs are kept |
| Start date, end date | `YYYY-MM-DD`; the end date is optional and not before the start date |
| Significance | Major, Minor, Low, Event Detail or Insignificant |
| Event type | Political, Base, AGT Event, Anniversary, Community Event, Expedition, Lore, Org Notice, Knowledge, Exploration, Artistic, Natural Wonder, Heritage, Military or Embassy |
| Galaxy | One of the 256 No Man's Sky galaxies (default Hyades), spelled as the AGT History App spells it |
| Galactic coordinates | Optional, `XXXX:XXXX:XXXX:XXXX` in hexadecimal |
| Links, images | Up to 5 links and 3 images; a link is an absolute `http:` or `https:` URL, an image an uploaded file or such a URL, with an optional caption and credit |
| Names | Reporting traveller (required), mentioned travellers and civilizations (comma-separated) |

Titles, names, captions and credits may not start with `=`, so the published CSV never carries a spreadsheet formula.
The significance and event type are stored and published in English and shown translated.

The API serves the same data: `GET /api/logs` (published logs, paged with `limit` and `cursor`, with the same search
and filter parameters as the address: `q`, `eventType`, `significance`, `galaxy`, `region`, `system`, `traveller`,
`civilization`, `from`, `to`, and the number of matching logs in `total`), `GET /api/logs/facets` (the regions, systems,
travellers and civilizations the published logs name), `GET /api/travellers/{name}` and `GET /api/civilizations/{name}`
(a name's record, `404` when no published log names them), `GET /api/logs/timeline` (every published log by year, for
the timeline), `GET /api/logs/stats` (the statistics) and `GET /api/logs/{id}`; all return public fields only.

### Writing and review

Signed-in members get a bar under the header with **Write a log**, **My logs**, for Archivists **Review**, and for
Managers **Manage**. The
numbers next to them count what waits: on **My logs**, your logs an Archivist asked you to change; on **Review**, the
logs waiting for review. The server sends no email, so these numbers are how you find out.

- **Write a log** (`/?page=write`) is one form with a preview of the log's card beside it and a character counter. A
  new log is a **draft**: it is saved on the server a moment after you stop typing (or with **Save draft**), and only
  you can see it. A draft may be incomplete; **Submit for review** checks every field. A Traveller's logs always carry
  their own Traveller name as the Reporting Traveller; Archivists may set any name, to file a log on someone's behalf.
- **Possible duplicates.** When a log has the same title as another log, or the same start date and system, the
  write form says so and names the other log, to catch the same event being reported twice. It is only a notice:
  the log saves either way. It compares only with logs you may see (published logs and your own; for Archivists, also
  the logs in review), so it never reveals another member's draft.
- **My logs** (`/?page=my-logs`) lists your logs with their status. Until a log is published you can edit it, withdraw
  it from review back to your drafts, and delete it. When an Archivist asks for changes or rejects a log, their note is
  shown here; edit the log and **Resubmit** it.
- **Review** (`/?page=review`, Archivists) is the queue of submitted logs, the longest waiting first. An Archivist can
  **Publish** a log (their own logs too), **Request changes** with a note for the author, **Reject** it (the note is
  optional), edit it before publishing, and delete it. A published log's page has **Unpublish** and **Delete** for
  Archivists; an unpublished log can be published again.

| Status | Meaning |
| --- | --- |
| Draft | Being written; only its author sees it |
| Waiting for review | Submitted; in the review queue |
| Changes requested | Back with its author, with the Archivist's note |
| Published | On the feed and in the published CSV |
| Rejected | Not published; its author can revise and resubmit it |
| Unpublished | Taken off the feed and the CSV; it can be published again (and edited directly meanwhile) |

Every log keeps its **history** (who created, submitted, reviewed and published it, with the review notes), shown to its
author and to Archivists, on My logs, the review queue and the log's page. Review notes are never public, and the
published CSV's Admin Notes column stays empty.

A log's place in the published CSV is set when it is first submitted, and it keeps it when it is edited, unpublished
and published again, as in the sheet. Every change is made at the log's current version: if someone else changed it
meanwhile, you are asked to reload it instead of overwriting their change.

**Revisions.** A published log is edited in place only by a Manager (below). Its author or an Archivist chooses
**Propose a change** (on the log's page, on My logs, or in the review queue; imported logs included): the edited log
becomes a **revision**, and the published text stays on the feed and in the
CSV until an Archivist accepts it. A log has at most one open revision; editing it again replaces it. In the review
queue a revision shows the changed fields side by side, the published value next to the proposed one, with removed and
added lines marked. An Archivist can **Accept the revision** (their own too), which updates the published log in place
and keeps its place in the CSV, **Request changes** with a note (the author edits the revision and it is submitted
again; My logs counts it), or **Reject the revision**. The revision's author can **Withdraw the revision**. Unpublishing
a log closes its open revision. Every step is in the log's history.

### Managing logs

**Manage** (`/?page=manage`, Managers) lists every log in the archive, imported logs included, except other members'
drafts, the most recently changed first. It has the feed's search and filters and a **Status** choice, and each log
offers **Edit**, the status actions an Archivist has, **Delete** and its **History**. A published log's page offers
Managers **Edit** too. The search form suggests the names and places of every log on the page, in every status.

A Manager edits any log directly, in any status but another member's draft. A published log changes **in place**: the
feed, the log's page and the published CSV show the change as soon as it is saved, the log keeps its place in the CSV,
and its history records the edit with the Manager's name. If the log has an open revision, the Manager's edit page shows
it first, with **Accept the revision** and **Reject the revision**: the Manager decides on it before editing, so a
proposed change is never silently lost (the server refuses an edit meanwhile, `409 revision_open`). A revision the Manager proposed
themselves before they became a Manager stays theirs: they edit or withdraw it like any author.

The Admin's **Operations logs** tab does not edit content: the Admin stays separate from members, as the AGT spec has
it. To edit logs, the Admin makes a member a Manager in the **Members** tab.

### Images

A log has up to three images, each with an optional caption and credit. An image is either a web address (most are on
the No Man's Sky wiki) or a file uploaded in the write form: **Upload a file** under the image takes a PNG, JPEG, WebP
or GIF of at most `uploads.maxImageBytes` (10 MB). The server decides the type from the file's bytes, never from its
name, refuses anything else (SVG included), and stores it as `uploads/<id>.<ext>` in the data directory under a name it
makes itself. **Remove the image** takes it off the log.

Uploads are on only while `site.publicUrl` is set in `config.yaml`, because the published CSV links them by an
absolute address: `<site.publicUrl>/uploads/<id>.<ext>`.

An uploaded image is public once a published log shows it. Until then (a draft, a log in review, an unpublished log,
or an open revision) only the member who uploaded it, the log's author, Archivists (except on drafts) and the Admin can
see it; anyone else gets `404`. Images are served with their detected type, `Content-Disposition: inline` and
`X-Content-Type-Options: nosniff`.

An upload no log uses (removed from a log, on a deleted log, or never put on one) is deleted by a daily clean-up, a day
after it was uploaded at the earliest. Uploads are in every backup and come back with a restore.

### The timeline

**Timeline view** on the home page opens `/?page=timeline`: every published log by the year it started, newest
first, each year with its AGT stardate year (the year plus 1716) and each log with its date, stardate, significance and
event type, linked to its page. The years at the top jump to each year. It is a quick overview; the page points to the
AGT History App for the full interactive timeline.

### Statistics

**Statistics** on the home page opens `/?page=stats`: how many logs have been published in all, and tables of the
published logs per year, significance, event type, region and reporting traveller (the 25 most frequent regions and
travellers, with a note when there are more). Each count has a bar beside it for a quick comparison; the numbers are
the data. Every row with logs opens them: the feed filtered by that year, significance, event type or region, or the
traveller's page. Useful for HTF Directorate reports.

### The Atom feed

`/api/published-logs.atom` is an Atom feed of the 50 most recently published logs, newest first: each entry has the
log's title, its dates, place and text, its reporting traveller, its event type and significance as categories, and an
absolute link to its page. Feed readers and Discord bots can follow it to learn of new logs; the server itself never
sends anything anywhere. The feed is linked in the footer (**Atom feed**) and from the page's head, so readers find it
from the home page's address. It needs `site.publicUrl` for its absolute links: without it, the feed answers `404` and
the page does not link it.

### The published CSV

`/api/published-logs.csv` (linked in the footer as **Published logs (CSV)**) is every published log in exactly the
format of the HTF Google Sheet's published ProcessedLogs CSV, byte for byte: the "Published reports are displayed
here." row, the sheet's header row, then one row per log in the order the logs were first submitted, with dates as
`01-Jun-2026`. Anything that reads the sheet's CSV, such as the AGT History App, only needs its URL changed to
`https://<your host>/api/published-logs.csv`. It is built from the published logs on every request, so a log appears
in it as soon as it is published and leaves it when it is unpublished.

Values are published exactly as stored, as the sheet published them; review notes never appear in it (the
**Admin Notes** column stays empty). Unlike the sheet's CSV, scripts on other websites cannot read it from a browser
(the app sends no CORS headers); servers and the History App's own server-side reads are not affected.

### Importing the Google Sheet

The **Import** tab of the admin dashboard brings in the logs of the HTF Google Sheet:

1. In the sheet, open the **ProcessingLogs** tab and choose **File › Download › Comma-separated values (.csv)**.
2. In the **Import** tab, choose that file and select **Preview**. The preview counts the rows and the new logs by
   status and lists every problem with its row and column (an unknown galaxy, a date that is not a date, a link that
   is not an `http`/`https` URL, a missing title, …). While the file has any problem, nothing can be imported: fix
   the rows in the sheet and download it again.
3. Select **Import N logs**. Everything is imported in one go, or nothing is.

| In the sheet | In the app |
| --- | --- |
| `Publish?` `Y` | A published log: on the feed and in the published CSV |
| `Publish?` `N` | A rejected log; its `Admin Notes` become the first entry of its history, never shown publicly |
| `Publish?` empty | A log waiting for review |
| Row order | The order of the published CSV: imported logs come after the logs already in the app, in the file's order |

Values are kept exactly as in the sheet, leading spaces included, so importing the sheet gives back its published
CSV byte for byte. Dates may be written as the sheet shows them (`6/1/2026`, month first), as `01-Jun-2026` or as
`2026-06-01`. A row is the same log as an earlier import when its start date, title and reporting traveller match
(ignoring case and spacing); such rows are skipped, so importing the same file again adds nothing, and importing a
newer download adds only the new rows. Changes to rows that were already imported are not applied. The published
ProcessedLogs CSV and the Form Responses 1 tab can be imported too (Form Responses rows have no `Publish?`, so they
wait for review).

The file must be a CSV file (`text/csv`, `text/plain` or `application/vnd.ms-excel`) of at most 1 MiB, in UTF-8. It is
read in memory and discarded: never stored on the server.

### Moving from the Google Sheet

The cut-over from the HTF Google Form and Sheet to the app, done once. The server never fetches the sheet (SEC-14):
every download and comparison below is done by you.

1. **Install** the release ([Installation](#installation)), set `site.publicUrl` in `config.yaml` to the app's public
   address (image uploads and the Atom feed need it), complete [First run](#first-run), and create the Archivists
   (**Members** tab) or turn on [AGT sign-in](#agt-sign-in).
2. **Pause the form**: in the Google Form, turn off **Accepting responses** for the cut-over, so no log arrives in the
   sheet after its download.
3. **Import the sheet**: download the **ProcessingLogs** tab as CSV and import it ([Importing the Google
   Sheet](#importing-the-google-sheet)). Logs waiting for review arrive in the review queue.
4. **Compare the published CSVs byte for byte**, from your own computer:

   ```bash
   curl -fsSL '<the sheet's published ProcessedLogs CSV URL>' -o sheet.csv
   curl -fsS https://<the app's address>/api/published-logs.csv -o app.csv
   cmp sheet.csv app.csv && echo 'The CSVs are identical.'
   ```

   `cmp` names the first byte that differs. A difference usually means a row changed in the sheet after its download:
   download and import again (rows already imported are skipped), or fix the log in the app.
5. **Point the consumers** of the sheet's CSV, the AGT History App first, at `https://<the app's address>/api/published-logs.csv`.
6. **Close the form** with a message that links to the app, for example: *"This form is closed. HTF operations logs
   are now written in the HTF Operations Log: <the app's address>. Sign in with your AGT account."*
7. **Keep the sheet as an archive**: share it read-only (viewers only) and leave it unchanged.

## Backup & restore

### Backup

**Backup & restore → Download backup** produces `agt-htf-operations-log-backup-<timestamp>.zip` containing:

- `database.sqlite`: a consistent snapshot made with SQLite's online backup (admin sessions are removed),
- `uploads/`: the uploaded images,
- `config.yaml`: the current file exactly as mounted,
- `manifest.json`: the backup format and its version, the app version, the database schema version, the creation time, and the size and SHA-256 checksum of every other file.

`.env` and the logs (`logs.sqlite`) are **never** included, and neither are admin or member sessions. The backup **does** contain sensitive data (the admin's and local members' password hashes), so store it securely, and only restore backups made by an instance you trust.

The backup is consistent: while it is made, the app keeps serving pages and reads, and changes (for example a settings change) wait until the snapshot of the database and the uploads is done. A change that is already running when you click **Download backup** finishes first and is in the backup. If a change is still running after 30 seconds, the backup is cancelled with "The server is busy. Try again." and nothing is affected; a change that waits more than 30 seconds for a backup gets "Maintenance in progress" and can simply be repeated. Only one backup or restore runs at a time; another one gets "A backup or restore is already running."

### Restore

Upload a backup under **Backup & restore → Restore** and review the preview. Before anything is replaced, the server checks the manifest (its exact format, a format version this app can read, safe file paths, and that it lists every file in the archive with the right checksum), that the archive is within the size limits, that the database passes `PRAGMA integrity_check` and has the expected schema (older schema versions are upgraded; newer ones are refused), and that the backup's admin password hash is valid. Confirming the restore uploads the file again, and all of these checks run again on that upload before anything changes.

While the restore runs, every API request gets `503` "Maintenance in progress" and the pages show a notice that retries automatically; `GET /api/health` answers `{ "status": "maintenance" }`, so Docker does not restart the container. The restore first waits up to 30 seconds for requests already in progress; if one is still running then, it is cancelled with "The server is busy. Try again." and nothing changes.

Restoring replaces the database, uploads and dashboard settings, **including the admin account and the members**, and signs everyone out, members included. An automatic backup of the current state is saved first to `backups/pre-restore-backup-<timestamp>.zip` in the data directory (`/app/data` with Docker, `/var/lib/agt-htf-operations-log` for a local installation) and kept. The new database and uploads are then put in place, the current ones are set aside as `<name>.restore-old-<timestamp>`, and the restored data is migrated and checked (integrity, references, schema version, tables, and a file for every upload) before it is committed. A backup that lacks an upload its database records, or whose file differs from the recorded size and SHA-256, is refused; upload files no record names are dropped and listed. If any of that fails, the set-aside files are put back and the restore reports "The restore failed and was rolled back. Nothing was changed."; your session stays valid. After a successful restore the set-aside files are deleted; any that cannot be deleted are listed in the result and the server log, for you to delete by hand (see [Troubleshooting](#leftover-restore-old-files)).

If even the rollback fails, the app stays in maintenance instead of serving data it cannot trust: see [A restore failed and the app stays in maintenance](#a-restore-failed-and-the-app-stays-in-maintenance). Dashboard settings in the backup for keys that `config.yaml` now defines are ignored and listed in the report. The server log and audit log are not changed by a restore, and the restore is recorded in the audit log.

### Restoring `config.yaml` by hand

The app **never restores `config.yaml`**: it is mounted read-only, and restoring it would let a backup override the config-file-wins rule. When a backup contains one, the preview says so, shows how it differs from the current file, and offers it for download. To use it:

```bash
unzip -p agt-htf-operations-log-backup-<timestamp>.zip config.yaml > config.yaml
docker compose up -d --force-recreate
```

For a local installation:

```bash
sudo sh -c 'unzip -p agt-htf-operations-log-backup-<timestamp>.zip config.yaml > /etc/agt-htf-operations-log/config.yaml'
sudo systemctl restart agt-htf-operations-log
```

## Logs

The app keeps two logs in their own SQLite file, `logs.sqlite` in the data directory (`storage.logDatabaseFile`), next to the main database. Both are shown in the admin dashboard with filters, paging and an entry detail view, and both can be exported as JSON Lines or CSV (**Export**; CSV cells that would start a spreadsheet formula are prefixed with `'`). Times are stored in UTC and shown in your chosen time zone.

| | Server log | Audit log |
| --- | --- | --- |
| Contains | What the server did by itself: startup (version, schema versions, listen address, configuration file or defaults), configuration warnings such as the `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` reminders, database migrations, log retention runs, unexpected errors (with the error message and stack) and shutdown | What users did: every change, sign-in and sign-out, first-run setup, password change, backup download, restore, log export, and every denied (401/403), rate-limited (429) or failed attempt |
| Levels / outcomes | `info`, `warn`, `error`, `fatal` (debug and trace lines go to stdout only) | `success`, `denied`, `rate_limited`, `failure` |
| Retention | `logs.serverRetentionDays` (30 days), `logs.serverMaxEntries` (100 000) | `logs.auditRetentionDays` (365 days, at least 30), `logs.auditMaxEntries` (1 000 000) |
| Admin can | Filter, search, export and **Clear log** | Filter, search and export. It cannot be edited or cleared |

Retention runs at startup and then hourly: it deletes entries older than the retention period, then the oldest entries above the cap. Each run that deletes something is recorded in the server log. The retention settings are in **Settings** (or `logs.*` in `config.yaml`), and changing them is itself audited.

Each audit entry records the actor (`admin` with the username, or `anonymous`), the action (the API's `operationId`, for example `updateSettings` or `login`), the route, the affected resource, the outcome, the HTTP status, a request ID and a short summary of the change: names and changed field names, the old and new value of changed settings, file sizes and report counts. Passwords, request bodies and the values of fields that failed validation are never logged. Repeated failed attempts from the same client within a minute are merged into one entry with a count. When a request fails with an unexpected error, the audit entry and the server log entry share the same request ID. Access logs ("request completed") are not stored.

**Privacy.** The audit log never stores IP addresses. It stores a pseudonymous network identifier: a keyed hash (HMAC-SHA256, 16 hex characters) of the client address, with IPv6 addresses cut to their /64 network, and a key generated once and kept in the log store. Behind a reverse proxy, set `server.trustProxy` so the hash is of the visitor's address rather than the proxy's. The audit log also holds the admin username, for `logs.auditRetentionDays`.

Logs are **not** part of backups, and a restore leaves both logs untouched; the restore itself is recorded in the audit log.

## Content safety

- **Log text** is plain text, shown as written; HTML-like text is never rendered as elements.
- **Uploaded images** are PNG, JPEG, WebP or GIF only, detected from their bytes (never SVG), served with their detected type, `inline` and `nosniff`; see [Images](#images).
- **External images:** logs show images by URL (most of them on the No Man's Sky wiki). The **visitor's browser loads them directly** from the image host, which can therefore see visitors' IP addresses; they are requested lazily and without a referrer, and an image that fails to load is replaced by a short note, so it never breaks the page. The server never fetches, proxies or caches them, and they are not in backups.
- **Content-Security-Policy:** every response carries a CSP that allows scripts only from the app itself (`script-src 'self'`; `object-src 'none'`; `frame-ancestors 'none'`). Images may come from anywhere, for the external images above.
- **Links** from the settings are shown only when they are absolute `http:` or `https:` URLs, and open in a new tab with `rel="noopener noreferrer"`.
- **Bundled assets:** all fonts and scripts are served by the app; see [Credits](#credits) for the fonts and their licences.

## Development

Requirements: Node.js 26 LTS with npm 11.20 or newer (npm 11).

```bash
npm ci
npm run check        # lint + all tests + build
npm run dev:server   # API + built UI on http://localhost:8083 (uses ./config.yaml if present)
npm run dev          # Vite dev server with hot reload; proxies /api to port 8083
```

The browser tests need Chromium, which `npm ci` does not install. Install it once, with its system libraries, using the project's Playwright version:

```bash
npx playwright install --with-deps chromium
```

Then run `npm run test:e2e`. Failures leave a trace in `test-results/`; open it with `npx playwright show-trace`.

For local development, start the API with a setup password, for example `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD=dev-setup-password npm run dev:server`.

The app follows the [AGT Web Application Specification](docs/agt-webapp-spec.md) v7.0.1, a pinned copy from [`agtdarkshadow04/agt_webapp_specification`](https://github.com/agtdarkshadow04/agt_webapp_specification); [`AGENTS.md`](AGENTS.md) is the guide for AI coding agents and lists where the app deviates from the spec.

**API:** the REST API is described by an OpenAPI 3.1 document generated from the route schemas and served at `/api/openapi.json`. Admin routes need the session cookie from `POST /api/admin/login`; state-changing admin, setup and login requests also need the header `x-agt-request: 1`.

| Command | Purpose |
| --- | --- |
| `npm run lint` | Strict TypeScript check of the client, server and tests. |
| `npm test` | Client tests (`src/lib/*.test.ts`) and server tests (`server/test/*.test.ts`, Fastify `inject()` with `node:test`). |
| `npm run build` | Builds the SPA (`dist/`) and the server bundle (`dist-server/`). |
| `npm run test:e2e` | Builds, then runs the Playwright browser tests (`tests/e2e/`) against the built server with a fresh data directory: first-run setup and sign-in, every dialog with the keyboard, axe WCAG 2.2 AA checks, no horizontal scroll from 300 px to 1180 px and at the 2× font scale. Not part of `check`, because it needs a browser. |
| `npm start` | Runs the built server. |

Project layout:

| Path | Purpose |
| --- | --- |
| `server/` | Fastify server: config, SQLite migrations (`server/migrations/*.sql`), auth, routes, OpenAPI (`openapi.ts`, `schemas.ts`), backup & restore, logs |
| `deploy/` | systemd unit and Caddy example for local installations |
| `docs/agt-webapp-spec.md` | Pinned copy of the AGT Web Application Specification (don't edit; changes go to the spec repository) |
| `server/test/` | Server tests |
| `tests/fixtures/sheet/` | The Google Sheet's published ProcessedLogs CSV, the golden file for the app's published CSV |
| `src/` | Public pages (React) |
| `src/admin/` | Admin dashboard (separate Vite entry, `admin.html`) |
| `src/lib/validation.ts` | Validation rules shared by the server and the browser |
| `src/translations.ts`, `src/admin/i18n.ts` | UI strings for all 10 locales |

## Troubleshooting

Start with the **Server log** tab in the admin dashboard: warnings and errors show there with their details, and the **Audit log** tab shows which requests failed or were denied (filter by outcome). If the app does not start at all, use the stdout log below.

### The server refuses to start

Read the log: `docker compose logs htf-operations-log` with Docker, or `journalctl -u agt-htf-operations-log` for a local installation. An invalid `config.yaml` is reported with the offending key, for example `Invalid config.yaml: server.prot: Unexpected property`. While no admin exists, an `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` longer than 1024 characters also stops the server: set a shorter value in `.env` and restart. An `AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL` that is not a Discord webhook URL stops it too (`Refusing to start: AGT_HTF_OPERATIONS_LOG_DISCORD_WEBHOOK_URL is not a Discord webhook URL …`): copy the URL again from Discord, or empty the line. While `restore-failed.json` exists in the data directory, the server refuses to start: see [A restore failed and the app stays in maintenance](#a-restore-failed-and-the-app-stays-in-maintenance).

### "Maintenance in progress"

A restore is running (or, for a single change, a backup took longer than 30 seconds). Pages show the notice and retry by themselves; wait a moment. `GET /api/health` answers `{ "status": "maintenance" }` meanwhile. If the notice never goes away, a restore failed: see below.

### A restore failed and the app stays in maintenance

If a restore fails and putting the previous data back fails too, the app keeps answering "Maintenance in progress", writes an error to the server log naming the pre-restore backup, and creates `restore-failed.json` in the data directory: `{ "preRestoreBackup": "<file name>", "failedAt": "<time>" }`.

**While the app is still running**, the admin who started the restore can repair it from the same browser session (until that session would have expired): open **Backup & restore**, choose a backup, preview it and restore it. The pre-restore backup named in the marker, in the `backups/` folder of the data directory, is the state before the failed restore; download it from the server first if you don't have a copy. This restore skips the automatic pre-restore backup, and if it succeeds, the marker is removed and the app returns to normal.

**Otherwise, recover by hand.** The server refuses to start while `restore-failed.json` exists. Put the pre-restore backup's database and uploads in place, then delete the marker. Local installation (replace `<file>` with the name in the marker):

```bash
sudo systemctl stop agt-htf-operations-log
cd /var/lib/agt-htf-operations-log
sudo mkdir broken && sudo sh -c 'mv agt-htf-operations-log.sqlite* uploads broken/ 2>/dev/null; true'
sudo unzip backups/<file> -d restored
sudo mkdir -p restored/uploads
sudo mv restored/database.sqlite agt-htf-operations-log.sqlite
sudo mv restored/uploads uploads
sudo rm -r restored
sudo chown -R agt-htf-operations-log:agt-htf-operations-log agt-htf-operations-log.sqlite uploads
sudo rm restore-failed.json
sudo systemctl start agt-htf-operations-log
```

With Docker, the data is in the `htf-operations-log-data` volume (its full name starts with the Compose project name: `docker volume ls | grep htf-operations-log-data`). A throwaway `busybox` container does the same steps:

```bash
docker compose down
docker run --rm -v <project>_htf-operations-log-data:/data busybox sh -c 'cd /data && mkdir broken && mv agt-htf-operations-log.sqlite* uploads broken/; unzip backups/<file> -d restored && mkdir -p restored/uploads && mv restored/database.sqlite agt-htf-operations-log.sqlite && mv restored/uploads uploads && rm -r restored && chown -R 1000:1000 agt-htf-operations-log.sqlite uploads && rm restore-failed.json'
docker compose up -d
```

Sign in, check the data, then delete the `broken` folder and any [leftover set-aside files](#leftover-restore-old-files).

### Leftover `.restore-old-` files

A restore sets the previous database and uploads aside as `agt-htf-operations-log.sqlite.restore-old-<timestamp>` and `uploads.restore-old-<timestamp>` in the data directory, and deletes them once the restored data is live. If it could not delete them, the restore result and the server log list them. The app never deletes them later, because after a failed rollback they may hold the only copy of your data. Once you have checked the restored data, delete them by hand: `sudo rm -r /var/lib/agt-htf-operations-log/*.restore-old-*` for a local installation, or `docker run --rm -v <project>_htf-operations-log-data:/data busybox sh -c 'rm -r /data/*.restore-old-*'` with Docker.

### The app can't be reached from another machine

That is the default: the app is reachable only from the host it runs on, because it serves plain HTTP. Put a TLS proxy in front of it as described in [TLS and reverse proxies](#tls-and-reverse-proxies).

### Setup says AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD is not set

Set it in `.env` and restart so the app picks it up: `docker compose up -d` with Docker, or `sudo systemctl restart agt-htf-operations-log` for a local installation.

### I am locked out of the admin account

Restore a backup that contains a known admin account. Otherwise stop the app, open the database (in the `htf-operations-log-data` volume with Docker, or `/var/lib/agt-htf-operations-log/agt-htf-operations-log.sqlite` for a local installation) with the `sqlite3` command-line tool and run `DELETE FROM admin; DELETE FROM sessions;`, then set `AGT_HTF_OPERATIONS_LOG_SETUP_PASSWORD` and start the app again to run first-run setup.

### A member can't sign in

A wrong username or password, a deactivated account and an AGT account used with the local form all get the same
message, "The username or password is incorrect.", so the message does not tell who exists. Check the member in the
**Members** tab: that they are active, and whether they are a local or an AGT member. For an AGT member, check that AGT
sign-in works (**Settings**, under `iam.enabled`) and that their AGT IAM tier is not `NOACCESS`. "Your AGT account is not
authorized for HTF Operations Log" means AGT IAM gave them no access to this app.

### Requests are rejected with "Too many requests"

Logins, setup attempts and admin uploads are rate limited per client. Wait for the time given in the message, or raise the limits under `rateLimits` in `config.yaml`. Behind a reverse proxy, set `server.trustProxy`; otherwise every visitor appears to come from the proxy's address and shares one limit.

### HTTPS, the admin cookie or client IPs behave wrongly behind a proxy

Set `server.trustProxy` to `true` or to the proxy's address, so the app sees the real client IP and that the request used HTTPS. With `session.secureCookie: auto`, the admin cookie is then marked `Secure` for HTTPS requests. If you can't sign in over plain HTTP, check that `session.secureCookie` is not forced to `true`.

## Credits

The app bundles these fonts unmodified (`public/` and `public/fonts/`), with their licence files where the licence requires one. The AGT logo is © Alliance of Galactic Travellers, all rights reserved, and is used only in AGT apps. The HTF logo (`public/HtfLogo.png`) is © AGTDarkShadow04, all rights reserved, and is used only in HTF apps.

- **NMS Futura** (`NMSFuturaProBook_Kerned.ttf`), the interface font. By No Man's Sky Community Developers & Designers (NMSCD), designer Blend3rman; licence notice © 2020 Hector Javier Gonzalez Rivera. The original game typeface is by Hello Games (No Man's Sky). Licence: [SIL Open Font License 1.1](public/fonts/NMSFuturaProBook-OFL.txt). Source: [NMSCD/No-Mans-Sky-Universal-Font](https://github.com/NMSCD/No-Mans-Sky-Universal-Font/blob/master/assets/font/NMSFuturaProBook_Kerned/Web-TT/NMSFuturaProBook_Kerned.ttf).
- **NMS Glyphs Mono** (`NMS-Glyphs-Mono-fixed2026.ttf`), the portal glyphs. © 2017 Hello Games & Stephan van der Feest; portal glyph designs by Hello Games (No Man's Sky). Licence: [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Source: [No Man's Sky Wiki: File:NMS-Glyphs-Mono.ttf](https://nms.miraheze.org/wiki/File:NMS-Glyphs-Mono.ttf). It is used unmodified and only non-commercially; because of its licence, this app must not be used commercially.
- **Twemoji Country Flags** (`TwemojiCountryFlags.woff2`), the flags in the language picker. Flag artwork by Twitter, Inc. and other contributors (Twemoji), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); font packaging © 2022 TalkJS, MIT licence ([licence file](public/fonts/TwemojiCountryFlags-LICENSE.md)). Source: [talkjs/country-flag-emoji-polyfill](https://github.com/talkjs/country-flag-emoji-polyfill) 0.1.10.
