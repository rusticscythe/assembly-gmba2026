# Assembly — GMBA 2026 class events

The application. It is a small class event hub: **add an event → open registration → fill the room → check people in → publish the recap.**

Node.js 22 + built-in SQLite. **No npm dependencies, no build step, no database server.**

For deployment steps see [`../docs/DEPLOYMENT.md`](../docs/DEPLOYMENT.md). For day-to-day use see [`../docs/USER-MANUAL.md`](../docs/USER-MANUAL.md).

---

## Run it locally

Requirements: **Node.js 22.13 or newer** (the app uses Node's built-in `node:sqlite`). Node 22.16 was used to build and test it.

```bash
npm start
```

| Surface | URL |
|---|---|
| Class hub | <http://127.0.0.1:4100/> |
| Studio (organizer passcode — default `gmba2026`) | <http://127.0.0.1:4100/studio> |
| Live event | <http://127.0.0.1:4100/e/founder-series-02> |
| Recap | <http://127.0.0.1:4100/e/founder-series-01/recap> |
| Health check | <http://127.0.0.1:4100/api/health> |

On first start the app creates `.data/assembly.db` and seeds a demo workspace. To start over locally:

```bash
npm run reset-class     # backs up, then clears; next start re-seeds
npm start
```

### Quick custom setup

```bash
PORT=4200 STUDIO_PASSCODE="only-organizers-know-this" npm start
```

---

## Configuration

All settings are environment variables (no config files to edit).

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4100` | Listen port |
| `HOST` | `127.0.0.1` locally, `0.0.0.0` in production | Bind address |
| `NODE_ENV` | — | Set `production` on a server |
| `ASSEMBLY_DB` | `./.data/assembly.db` | SQLite file path. On Railway: `/data/assembly.db` |
| `STUDIO_PASSCODE` | `gmba2026` | Shared organizer passcode. **Change it** |
| `STUDIO_SESSION_HOURS` | `12` | Studio session length |
| `COOKIE_SECURE` | auto when `NODE_ENV=production` | Force `Secure` on the session cookie |
| `OPENAI_API_KEY` | — | Enables live AI drafts for Ada; without it Ada is simulated and free. Can also be set in Studio → Settings → Ada AI |
| `AI_MODEL` | `gpt-5-mini` | Model for live drafts (also editable in Studio) |
| `AI_ENDPOINT` | `https://api.openai.com/v1/chat/completions` | OpenAI-compatible chat-completions endpoint (also editable in Studio) |
| `AI_INPUT_USD_PER_M` / `AI_OUTPUT_USD_PER_M` | `0.25` / `2` | Cost estimates shown per draft |

The deploy folder includes `railway.json` (start command, health check) and `.nvmrc` (Node 22).

---

## What's inside

### Pages

| Path | What it is |
|---|---|
| `/` | **Class hub** — a short hero, the event board (next events + last room), one recap snapshot |
| `/e/:slug` | Public event page: details, room-meter, speaker, RSVP form, waitlist, closed/past states |
| `/t/:token` | A guest's private ticket: QR code, add-to-calendar, release / restore seat |
| `/e/:slug/recap` | Published recap: headline, keywords, quotes, takeaways, photos with lightbox |
| `/studio` | Organizer console (passcode-gated) |
| `/api/health` | Health check |

### Studio

| View | What you can do |
|---|---|
| Overview | RSVP'd / checked in / waitlist / page views, RSVP momentum chart, funnel, recent activity, **Close/Reopen registration**, copy public link |
| Events | All events including drafts, archives, class-only badges |
| Guests | Search, filter, check in/undo, **Send link** (issue a fresh private manage link), **Export CSV** |
| Door | Search by name/email/ticket, camera QR scan (Chromium), recently at the door |
| Ada recap | Paste notes → draft → edit → **Publish / Unpublish**, view the public recap |
| Import | Import the old Founder's Table v1 registrations (SQLite or CSV fixture), dry-run and verified report |
| Settings | Edit title, subtitle, description, hero line, room, city, capacity, theme, RSVP window, status, visibility; archive event; copy links |

### Behaviours worth knowing

- **One active registration per email** (case-insensitive); duplicates get the existing-seat message.
- **Capacity is transactional** and counts plus-ones: `1 + plus_ones` seats, so a plus-one can be waitlisted when only one seat is left.
- **Waitlist** joins automatically when full; on a cancellation or admin release the next waitlisted guest who fits is promoted (`waitlist.promoted` activity). The promoted guest's ticket page flips to Confirmed.
- **Registration states** are derived from server time: `upcoming` (before open), `open`, `full`, `closed` (after close or after the event), plus `draft` and `archived`. Past the event end the page becomes a recap link.
- **Class only** events (`is_private`): hidden from the hub, stats and public API; their page/recap return a 403 "class only" screen to anyone without a Studio session; RSVP returns `403 private_event`.
- **Organizer gate**: `/api/studio/*` and `/api/ai/brief` require a session cookie; login is rate-limited (6 wrong per 10 min per IP); sessions are stored hashed and expire after 12h; logout invalidates immediately.
- **Ada** runs in **simulated** mode unless a model is connected: deterministic local drafts, clearly labelled, cost `$0`. A signed-in organizer can add an API key, endpoint and model in **Studio → Settings → Ada AI** (stored in the database; the key is write-only and never returned), or the server can be given `OPENAI_API_KEY` / `AI_ENDPOINT` / `AI_MODEL`. Database settings win over environment variables. With a key Ada calls an OpenAI-compatible chat-completions endpoint with a JSON contract, reports mode/model/tokens/cost, and falls back to simulated if the call fails. Nothing publishes automatically.
- **Times** are shown in the event's timezone (default `Asia/Shanghai`).
- **Handover package:** `GET /api/studio/handover.zip` (organizer only) zips the running package — README, guides, screenshots and the app — with a zero-dependency zip writer. It skips `.data/`, databases, logs, `.env*`, `.git/` and `node_modules/`, so runtime data never leaves with the code. Studio's Settings panel and sidebar link call it.
- **No third-party tracking, no external fonts** — fonts and Three.js are self-hosted.
- **CSV export** is UTF-8 with BOM and guards against spreadsheet formula injection.

### Seed data

On first start the app creates a demo class workspace:

| Event | State | Guests | Purpose |
|---|---|---|---|
| Founder Series #02 — Building With Machines | open, 9 registrations / 12 seats of 24 | Live RSVP demo |
| Robotics Demo Night | full (8) + 3 waitlisted | Waitlist demo |
| Founder's Story #01 — Maria | finished, recap published | The last room |
| GMBA AI Talk — Beyond the Hype | archived | Archive state |
| Founder Series #03 — TBA | draft | Studio-only draft |

The demo rooms are dated **relative to the day the database is created**, so the board always has one open, one full and one finished room. Series #01 keeps its real date (9 Dec 2026). All guest names and emails are fictional. Photos are the Creator's Table pilot photos supplied with the original project and are expected to be replaced for real class content.

---

## What is real / what is not included

**Real:** organizer passcode gate and sessions; class-only events; event creation/editing/publishing; RSVP with capacity, plus-ones, custom questions, waitlist and auto-promotion; private manage links and ticket rotation; QR tickets; check-in and undo; CSV export; recap drafting/editing/publishing; photos and lightbox; v1 migration with verification; server-side page-view counts; responsive hub, event, ticket, recap and studio layouts.

**Not included (deliberately, for this version):** automatic outbound email or WeChat messages; per-person organizer accounts/roles (one shared passcode); payments; offline check-in; custom domains managed in-app; multi-tenant/white-label. Camera QR scanning depends on the browser's `BarcodeDetector` (Chromium/Android); search check-in works everywhere.

---

## API

Public: `GET /api/health`, `GET /api/public/stats`, `GET /api/events`, `GET /api/events/:slug`, `GET /api/events/:slug/recap`, `POST /api/events/:slug/rsvp`, `GET /api/guest?token=`, `POST /api/guest/cancel`, `POST /api/guest/restore`.

Organizer-only (session cookie; `POST /api/studio/login` sets it): `GET /api/studio/session`, `POST /api/studio/logout`, `GET /api/studio/ai`, `POST /api/studio/ai`, `GET/POST /api/studio/events`, `GET/PATCH/DELETE /api/studio/events/:slug`, `GET /api/studio/events/:slug/export.csv`, `GET /api/studio/handover.zip`, `PATCH/DELETE /api/studio/guests/:id`, `POST /api/studio/guests/:id/checkin`, `POST /api/studio/events/:slug/guests/:id/manage-link`, `POST /api/studio/events/:slug/recap/publish|unpublish`, `POST /api/ai/recap`, `POST /api/ai/brief`, `POST /api/ai/evening`, `GET /api/studio/migration`, `POST /api/studio/migrate`, `GET /api/studio/activity`.

`POST /api/studio/login` body `{ "passcode": "..." }`. `POST /api/studio/events` accepts title, subtitle, description, kind, capacity, startsAt/endsAt (ISO), venue, city, speakerName, speakerRole, theme, rsvpMode, heroLine, isPrivate.

---

## Project structure

```
app/
├── server.js                 HTTP server, organizer gate, RSVP + studio + AI routes
├── db.js                     SQLite schema, sessions, event state, serializers
├── seed.js                   demo workspace (dates relative to today)
├── migrate.js                Founder's Table v1 → v2 import + verification
├── ai.js                     Ada (simulated + live adapter)
├── handover.js               handover package: zero-dependency zip of app + guides
├── scripts/reset-class.mjs   backup + safe reset for a new term
├── fixtures/                 v1-shaped demo CSV
├── test/smoke.test.js        14 public + studio tests
├── test/auth.test.js         7 organizer gate, class-only, manage-link tests
├── test/handover.test.js     3 handover zip + malformed-URL tests
├── railway.json · .nvmrc
└── public/
    ├── index.html            class hub
    ├── event.html            event + RSVP
    ├── ticket.html           private ticket
    ├── recap.html            recap page
    ├── studio.html           organizer console + passcode gate
    ├── assets/css/           base, landing, event, recap, studio
    ├── assets/js/            ui, landing, event, ticket, recap, studio, three-hero, starfield
    ├── assets/fonts/         Fraunces, Space Grotesk, Space Mono (self-hosted)
    ├── assets/photos/        pilot photos used by the demo recap
    ├── assets/favicon.svg
    └── vendor/               three.js, RoomEnvironment, qrcode-generator
```

---

## Tests

```bash
npm test
```

24 integration tests. They start three isolated servers with temporary databases and cover: Studio API locked without a session; public routes stay open; wrong passcode rejected; passcode unlocks Studio with an HttpOnly cookie; logout invalidates the session; class-only event hidden and RSVP blocked for the public (and flipped back); organizer can issue a fresh manage link and the old one stops working; default-passcode flag; seed visibility; RSVP lifecycle (create, duplicate, cancel, restore); capacity + waitlist on a full room; recap completeness; idempotent v1 migration with ticket/link verification; event creation; check-in; CSV export; external-link events (redirect, RSVP closed, editable dates); permanent event deletion; guest removal and sample-event flag; past-event lock (details and guest list read-only); per-event evening section and Ada evening drafts; AI provider settings (organizer-only, key never returned, live call to a mock endpoint); handover zip is organizer-only, valid and free of runtime data; malformed URL gets a 400 without crashing the server.

---

## Maintainer notes

- **Reset a term:** `npm run reset-class -- --force` (backs up first, refuses a `/data` path). Between terms only; export first.
- **Backups:** Studio → Guests → Export CSV; plus a volume snapshot before any code change or reset.
- **Update:** push to git → Railway redeploys; the `/data` volume is untouched.
- **Security posture:** parameterised SQL, output rendered with `textContent`, CSP + `nosniff` + frame-deny headers, rate limits on login and RSVP, timing-safe passcode compare, hashed session tokens, hashed manage tokens. The shared passcode is a single organizational credential, not per-person identity — rotate after team changes.
- **Railway notes:** root directory is `app/`; volume `/data`; variables `NODE_ENV=production`, `ASSEMBLY_DB=/data/assembly.db`, `STUDIO_PASSCODE=...`, `COOKIE_SECURE=true`.

---

## If you ever sell it

The original longer product/cost analysis lives in the source workspace (`docs/ASSEMBLY-BLUEPRINT.md`, `docs/COST-AND-PRICING.md`). It is not needed to run the class tool.
