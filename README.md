# Assembly — GMBA 2026 Class Events

**A handover package for deploying and running the class event hub.**

| | |
|---|---|
| **What this is** | A small web app for the 2026 Global MBA class to post events, open RSVP, run the door, and keep a recap of each room |
| **Who it's for** | The organizer who will deploy it, and the class committee who will run it day to day |
| **Live surfaces** | Public class hub · Studio (organizers only) · event pages · tickets · recaps |
| **Stack** | Node.js 22 + built-in SQLite. No npm dependencies. No build step. |
| **Package version** | 1.0 — December 2026 |

---

## Start here

| I want to… | Read |
|---|---|
| Deploy it to the internet | [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Create events, take RSVPs, run the door, write recaps | [docs/USER-MANUAL.md](docs/USER-MANUAL.md) |
| Download the code to deploy somewhere else | Studio → **Settings → Handover package** (see [USER-MANUAL §10](docs/USER-MANUAL.md#10-downloading-the-handover-package)) |
| Know exactly what the app does and does not do | [README.md](README.md) |
| See what it looks like | [screenshots/](screenshots/) |

**Source repository (public):** <https://github.com/rusticscythe/assembly-gmba2026> — anyone can browse or download the code; the same package is also available inside Studio (see the row above).

## The 60-second version

```bash
cd app
npm start
```

(From the package folder itself, `npm start` and `npm test` work too — they simply call into `app/`.)

Then open:

- **Class hub:** http://127.0.0.1:4100/
- **Studio (organizer passcode):** http://127.0.0.1:4100/studio — default passcode `gmba2026`

The database seeds itself with a demo workspace on first start. For anything real, read the deployment guide first and change the passcode.

## What's in the box

```
assembly-gmba2026/
├── README.md                  ← you are here
├── package.json · railway.json · .nvmrc   ← deploy from this folder as the repo root
├── docs/
│   ├── DEPLOYMENT.md          ← step-by-step go-live: Railway, local, domain, backups, rollback
│   └── USER-MANUAL.md         ← organizer + guest manual, every screen
├── screenshots/               ← current screens
└── app/                       ← the actual application
    ├── README.md              ← technical notes, API, tests
    ├── server.js              ← HTTP server and all routes
    ├── db.js · seed.js · migrate.js · ai.js · handover.js
    ├── public/                ← pages, styles, scripts, fonts, photos
    ├── scripts/reset-class.mjs
    ├── test/                  ← 24 integration tests
    └── railway.json
```

## Before you hand this to the class committee

- [ ] Change `STUDIO_PASSCODE` from the default. (The Studio sidebar warns until you do.)
- [ ] Deploy the app and confirm `https://<your-domain>/api/health` returns `{"ok":true}`.
- [ ] Create 3–5 real class events in Studio and decide which are public vs **Class only**.
- [ ] Test one RSVP, one ticket, one check-in and one recap from a phone.
- [ ] Export the guest CSV and save it in the class drive.
- [ ] Sign in to Studio → **Settings → Handover package → Download package (.zip)** and confirm the zip opens; keep it somewhere safe.
- [ ] Give the Studio link + passcode to 1–2 organizers only. Share only the hub link with the class.

## Things to know up front

- **No automatic emails yet.** The guest gets their ticket and private manage link on screen after RSVP. If a guest loses the link, an organizer can issue a fresh one from Studio → Guests → **Send link** and send it to them by WeChat.
- **One shared organizer passcode, not per-person accounts.** Fine for this class tool; change it if a co-organizer leaves.
- **Data lives in one SQLite file** on a persistent volume. Export the CSV after every event. The `reset-class` script backs up before it clears.
- **The committee can take the code with them.** Studio → **Settings → Handover package → Download package (.zip)** (or the sidebar link) downloads a zip of the app, guides and screenshots — the exact version the site is running, and never guest data or passwords. It is the same package you are reading now, so it can be redeployed anywhere.
- **Optional AI.** Recaps and evening sections can be drafted by Ada in a local simulated mode (free, no key). Add an OpenAI-compatible API key, endpoint and model in **Studio → Settings → Ada AI** (or set `OPENAI_API_KEY`) to switch Ada to a live model.
- **Free to run at class volume:** Railway usage is roughly $0–5/month; everything else is open-source or free tier.

---

*Built from the Founder's Table RSVP codebase. This package is self-contained — the files in `app/` do not reference anything outside this folder.*
