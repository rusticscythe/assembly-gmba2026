# Live deployment bundle — Railway `founders-table` service

This folder is **not** part of the portable handover package (the Studio zip does not include it). It is what the GMBA 2026 class instance actually runs on Railway so that Assembly, the original Founder's Table v1 site and AI Talk share one service and one `/data` volume on Railway's Free plan (1 project, 3 services, 1 volume).

## What runs where

| Public path | App | Source | Database on `/data` |
|---|---|---|---|
| `/` | Assembly (class hub + Studio) | `app/` at repo root | `/data/assembly.db` |
| `/founders-table/` | Founder's Table v1 RSVP (original site) | `live-deployment/founders-table/` | `/data/registrations.db` |
| `/ai-talk/` | GMBA AI Talk (unchanged URL) | `live-deployment/founders-table/ai-talk/` | `/data/ai-talk.db` |

Legacy root paths `/manage`, `/admin`, `/lunch`, `/recap` redirect to `/founders-table/...`, so old guest manage links and admin bookmarks keep working.

`live-server.js` listens on `$PORT` (3000), starts three Node processes on loopback ports 4100 / 3100 / 3001, and proxies by path. `founders-table/server.js` has a small `BASE_PATH` patch: it strips `/founders-table` from incoming requests and prefixes root-absolute URLs in its HTML, JS and CSS. AI Talk already supports `BASE_PATH` and keeps its original `/ai-talk` URL (existing cookies and links keep working).

## Build a deploy folder

```bash
bash live-deployment/assemble.sh /tmp/assembly-live   # assembles root package + live files
```

## Deploy (Railway CLI)

```bash
railway link --project f945dc4c-f64b-4559-87e9-44b858cedc0b --environment 2a95e011-6f3e-404d-b51d-d650114eaf94 --service 440997a3-50a3-4991-8736-5e9859927b4d
railway up /tmp/assembly-live --service founders-table --environment production
```

The service has one volume mounted at `/data` (`founders-table-volume`) — never remove it; it holds the real registrations for all three apps.

## Environment variables on the service

Existing (kept from v1): `ADMIN_PASSWORD`, `SESSION_SECRET`, `DB_PATH=/data/registrations.db`, `NODE_ENV=production`, `PORT=3000`, `HOST=0.0.0.0`, `COOKIE_SECURE=true`, `TRUST_PROXY=true`.

Added for Assembly: `ASSEMBLY_DB=/data/assembly.db`, `STUDIO_PASSCODE=<organizer passcode>`, `OPS_BACKUP_TOKEN=<random secret>`.

## Volume backup (ops)

`GET https://<service-domain>/__ops/backup?token=<OPS_BACKUP_TOKEN>` returns a zip of consistent SQLite snapshots of everything in `/data` (v1, AI Talk and Assembly databases). It returns 404 if `OPS_BACKUP_TOKEN` is unset or wrong. Keep the token private; remove the variable to disable the endpoint.
