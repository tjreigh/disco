# Disco API

Fastify + SQLite API for account, auth, stats, and leaderboard endpoints used by the static Pages game.

## Local development

```bash
cd api
yarn install
yarn migrate
yarn dev
```

The API defaults to `http://127.0.0.1:8787` and uses `./data/disco.sqlite` unless overridden with environment variables.

Authenticated players have one cloud autosave slot per game mode:

- `GET /saves` lists live slots and deletion tombstones.
- `PUT /saves/:modeId` compares `expectedRevision`, then replaces or clears that mode's slot.
- Stale revisions return `409 save_conflict` with the current slot so the client can ask the player which save to keep.

Run migrations before deploying the matching frontend so `account_save_slots` exists.

Score submissions are limited to 60 requests per account per minute across
all modes and sessions. The API retains the latest 1,000 submissions per
account; older submission records are removed without changing aggregate stats
or leaderboards. Migration 004 applies that retention limit to existing data.
The request limit is in-memory and applies per API process.

Classic recording storage is disabled unless `RECORDING_ACCOUNT_ID` identifies an
account. Requests require that account's session. Stored gameplay is not
replay-verified. Backups may contain private recordings.

The root `yarn.lock` and `api/yarn.lock` are intentionally committed. The API is
a deployable Node service, so its lockfile
keeps VPS installs aligned with the dependency graph tested locally. Installed
modules, build output, and local SQLite data remain ignored.

## VPS deployment

Deployment examples live in [api/deploy/README.md](./deploy/README.md). They assume:

- the static site remains deployed separately on Cloudflare Pages
- the API runs as a standalone Node service on a VPS
- SQLite lives outside the repo, for example `/var/lib/disco/disco.sqlite`
