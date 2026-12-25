# Deployment Guide — Assembly (GMBA 2026)

**Time:** about 30–45 minutes the first time.
**You need:** Node.js 22.13+, a GitHub account, a Railway account (free tier is enough).

This guide takes you from this folder to a public HTTPS site the class can open on their phones.

---

## 1. Why Railway

The app keeps its data in a SQLite file on disk. That means the host must give the app **a persistent volume** — a disk that survives redeploys and restarts.

- **Railway** does this, is cheap at class volume, and is the simplest path. This is the recommended route.
- Vercel / Netlify serverless functions do **not** keep a persistent disk, so the database would be lost on every deploy. Don't use them for this version.
- Any VPS or a computer that stays awake can also run it (section 4). A laptop that sleeps is fine for testing only.

> **Local demo first (2 minutes).** Before deploying, run `cd app && npm start` and open <http://127.0.0.1:4100>. If that works, deployment will too.

---

## 2. Deploy to Railway

### 2.1 Put the package on GitHub

Push this whole folder (the one holding this guide). The root has `package.json`, `railway.json` and `.nvmrc`, and the app itself lives in `app/`.

```bash
cd assembly-gmba2026
git init
git add -A
git commit -m "Assembly GMBA 2026 class hub"
gh repo create gmba2026-events --public --source=. --push
```

If you don't have the GitHub CLI, create an empty repository on github.com and follow the push instructions it shows. The `.gitignore` files keep `.data/` (the local database and its backups), `.env` files and `node_modules/` out of Git. Make the repository public so the committee can download the code without an invite (or keep it private and add collaborators); anyone without GitHub access can still get the same files from **Studio → Settings → Handover package**.

If you prefer a repository that contains only `app/`, that still works: push from inside `app/` and Railway picks up `app/railway.json`.

### 2.2 Create the Railway project

1. Go to <https://railway.com> → **New Project** → **Deploy from GitHub repo**.
2. Choose the repository you just pushed.
3. Railway finds `package.json` at the repository root and builds with Railpack. Leave the **root directory** setting blank. The root `railway.json` sets the start command and health check.
4. Railway uses the included `railway.json`: start command `npm start` (which runs `node app/server.js`), health check `/api/health`.

The first build installs no npm packages (there are none). It takes under a minute.

### 2.3 Add a persistent volume

1. Open the service → **Settings** → **Volumes** → **New Volume**.
2. Mount path: **`/data`**.
3. Save. Railway restarts the service.

> If you skip this, the database sits on the container's temporary disk and **every deploy or crash wipes all events and guests**.

### 2.4 Set environment variables

Open the service → **Variables** → add these **Raw Editor** lines:

```dotenv
NODE_ENV=production
ASSEMBLY_DB=/data/assembly.db
STUDIO_PASSCODE=change-me-to-your-own-code
COOKIE_SECURE=true
```

| Variable | What it does | Notes |
|---|---|---|
| `NODE_ENV=production` | Enables production mode (listens on `0.0.0.0`, marks the cookie `Secure`) | Required on Railway |
| `ASSEMBLY_DB=/data/assembly.db` | Where the SQLite file lives | Must be inside the mounted volume |
| `STUDIO_PASSCODE` | The shared organizer passcode | **Change this.** Pick a phrase only the committee knows |
| `COOKIE_SECURE=true` | Session cookie is only sent over HTTPS | Railway gives HTTPS automatically |
| `STUDIO_SESSION_HOURS` | How long a Studio login lasts | Optional, default `12` |
| `PORT` | Port to listen on | Railway sets this automatically — don't add it |
| `OPENAI_API_KEY` | Enables live AI drafts for Ada | Optional — can also be added in Studio → Settings → Ada AI. Without a key, Ada runs in free simulated mode |
| `AI_MODEL` | Model name when a key is set | Optional, default `gpt-5-mini`; also editable in Studio |
| `AI_ENDPOINT` | OpenAI-compatible chat-completions URL | Optional, default `https://api.openai.com/v1/chat/completions`; also editable in Studio |

Save. Railway redeploys with the new variables.

> **Ada from Studio:** the `OPENAI_API_KEY`, `AI_MODEL` and `AI_ENDPOINT` variables are optional. A signed-in organizer can instead open **Studio → Settings → Ada AI** and enter an OpenAI-compatible endpoint URL, model name and API key. Those values are stored in the class database, take precedence over the environment variables, and the key is never shown again. **Remove key** switches Ada back to simulated mode.

### 2.5 Get the public URL

Service → **Settings** → **Networking** → **Generate Domain**. You get something like:

```
https://gmba2026-events-production.up.railway.app
```

Open that URL and check:

- `https://<your-domain>/` shows the class hub.
- `https://<your-domain>/api/health` returns `{"ok":true,...}`.
- `https://<your-domain>/studio` shows the passcode screen (it should **not** show the dashboard directly).

### 2.6 First-run: clear the demo data before the real class

On the first boot the app seeds a demo workspace (five sample events, demo guests). You want to replace that with the real class events.

1. Sign in to Studio with your passcode.
2. Decide: either **delete/ignore** the demo events and just create real ones (simplest), or clear the database completely.

To clear completely on Railway:
1. Open the service → **Settings** → **Volumes** → your `/data` volume → **Delete** (or use the Railway shell to remove `/data/assembly.db*`).
2. Recreate the volume mounted at `/data` and restart the service.

The next start seeds a fresh workspace. Then sign in and create the real events.

> **Important:** clearing the database also removes guests and recaps. Only do this on a fresh deployment, never mid-term. Before any reset, export the guest CSV from Studio → Guests.

---

## 3. First checks after deploy

Run these on your phone, not just your laptop:

- [ ] Hub loads and shows the board.
- [ ] `https://<domain>/api/health` → `ok: true`.
- [ ] `/studio` shows the passcode screen. Wrong passcode is rejected. Right passcode opens the dashboard.
- [ ] Create a test event, share its link in a chat with yourself, RSVP from the phone, see the ticket + QR.
- [ ] Open the ticket's private link; release the seat; restore it.
- [ ] Studio → Guests → check the guest in, then undo.
- [ ] Studio → Guests → **Export CSV** downloads a file.
- [ ] Studio → Ada recap → paste sample notes → draft → publish → open the recap page on the phone.
- [ ] Studio → **New event** with **Class only** ticked → confirm the event does not show on the public hub, and its URL shows the class-only page when you're logged out of Studio.
- [ ] Log out of Studio; confirm it returns to the passcode screen.

Screenshots of each screen are in [`screenshots/`](../screenshots/).

---

## 4. Alternative hosts

The app is a single Node process with one SQLite file, so **any** host that gives you a persistent disk works.

### A Linux VPS (DigitalOcean, Hetzner, Aliyun Hong Kong, etc.)

```bash
# on the server, as a normal user
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
mkdir -p /srv/assembly && cd /srv/assembly
# copy the app/ folder here (scp, rsync or git clone)
NODE_ENV=production STUDIO_PASSCODE="your-code" COOKIE_SECURE=true \
  ASSEMBLY_DB=/srv/assembly/data/assembly.db nohup npm start > /srv/assembly/app.log 2>&1 &
```

Put a reverse proxy (Caddy or Nginx) in front for HTTPS. With Caddy it is one line:

```
events.yourdomain.com { reverse_proxy 127.0.0.1:4100 }
```

Back up `/srv/assembly/data/assembly.db*` regularly.

### A computer in the room (pilot / demo only)

```bash
cd app
STUDIO_PASSCODE="your-code" HOST=0.0.0.0 npm start
```

Phones on the same Wi-Fi open `http://<your-computer-LAN-IP>:4100`. This is for a demo or a single event on a trusted network — there is no HTTPS, and the computer must stay awake and online.

---

## 5. Custom domain (optional)

1. Buy a domain (any registrar) or use one the class already owns.
2. Railway → service → **Settings** → **Networking** → **Custom Domain**.
3. Add the subdomain you want, e.g. `events.yourdomain.com`.
4. Railway shows a CNAME target. Add that CNAME at your registrar.
5. Wait for it to verify (usually minutes). HTTPS is automatic.
6. Update the shared links in the class group to the new domain.

---

## 6. Backups and restoring

**The data is one file:** `/data/assembly.db` (plus `-wal` and `-shm` while the app is running).

### Regular backup (do this after every event)

1. Studio → Guests → **Export CSV** — saves the guest list as a spreadsheet. Keep it in the class drive.
2. Before any risky change (deploying an update, resetting), also snapshot the volume from the Railway dashboard or copy the `.db` file while the service is stopped.

### Restore a CSV

The CSV is for reading and for other tools. Restoring guests from a CSV into the app is a manual re-import (ask a technical helper); the reliable rollback is the volume snapshot.

### Local safety

`app/scripts/reset-class.mjs` (run as `npm run reset-class` inside `app/`) backs up the local database with a timestamp before clearing it, refuses to clear a database that looks like it has real data unless you add `-- --force`, and never touches a `/data` path.

---

## 7. Updating the app

1. Change the code in the `app/` folder (or pull a new version).
2. Commit and push to GitHub. Railway redeploys automatically.
3. The volume at `/data` is untouched, so events and guests survive.
4. Check `/api/health` and open the hub once after the deploy.

Run the tests before pushing:

```bash
cd app
npm test
```

They start three isolated servers on temporary databases and check 24 behaviours (RSVP lifecycle, capacity, waitlist, recap, migration, organizer gate, private events, manage-link rotation, external-link events and editable dates, permanent event deletion, guest removal and sample-event flag, past-event locking, evening-section editing and Ada evening drafts, AI provider settings, handover zip contents and organizer-only access, malformed-URL resilience).

---

## 8. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `/api/health` fails or page 502 | Service crashed at start | Railway → **Deployments → Logs**. Most common: `ASSEMBLY_DB` points outside the volume or the volume isn't mounted at `/data` |
| Data disappears after a deploy | No persistent volume, or `ASSEMBLY_DB` not under `/data` | Recreate the volume at `/data` and set `ASSEMBLY_DB=/data/assembly.db` |
| Studio says "That passcode is not right" | Wrong `STUDIO_PASSCODE` or stale value | Check the Railway Variables tab, save, redeploy; try a private window |
| Studio login doesn't stick on a custom setup | `COOKIE_SECURE=true` over plain HTTP | Only use `COOKIE_SECURE=true` when the site is HTTPS. On Railway over HTTPS, keep it `true` |
| "Too many attempts" on login | Six wrong passcodes in ten minutes from one IP | Wait a few minutes, or restart the service to clear the in-memory limit |
| Camera QR scan does nothing | Browser lacks `BarcodeDetector` (Safari, Firefox) | Use Chrome/Edge, or type the guest's name or ticket code into the Door search field |
| Hub looks unstyled | Old cached files | Hard refresh (Ctrl/Cmd-Shift-R) |
| Evening event looks "past" | Event end time has passed in Beijing time | Edit the date in Studio → Settings. Times are shown in the event's timezone (Asia/Shanghai) |

---

## 9. Rollback

Railway keeps previous deployments: **Deployments → pick a previous one → Redeploy**. The volume is not rolled back automatically, so if data was damaged, restore the `.db` snapshot you took before the change.

---

## 10. Cost at class volume

| Item | Monthly |
|---|---|
| Railway usage (app + volume) | about $0–5 |
| Domain (optional) | about $1–2, or $12–20/year |
| AI key (optional) | about $0.001–$0.03 per recap; $0 in simulated mode |
| Everything else | free / open source |

No npm dependencies, no paid libraries, no build minutes to speak of.

---

## 11. Taking the code with you (handover package)

Every running copy of Assembly can give a signed-in organizer the exact package it is running:

**Studio → Settings → Handover package → Download package (.zip)** (or the **Download handover package** link in the sidebar).

- The zip is `assembly-gmba2026/` with the app, this deployment guide, the organizer manual and the screenshots — ready to run locally (`cd app && npm start`) or to deploy again by following section 2.
- It never includes the SQLite database, guest lists, session cookies, passwords or `.env` files, so it is safe to send to committee members who want to deploy their own copy.
- On Railway, share the GitHub repository instead (or as well) if they should follow updates.

---

## 12. This class deployment (live)

The GMBA 2026 class instance runs on Railway in the existing `founders-table-rsvp` project, service `founders-table`, with one persistent volume at `/data`:

| Surface | URL |
|---|---|
| Assembly class hub | <https://founders-table-production-8a1e39c2.up.railway.app/> |
| Assembly Studio | <https://founders-table-production-8a1e39c2.up.railway.app/studio> |
| Founder's Table v1 (original site, kept as a sub-page) | <https://founders-table-production-8a1e39c2.up.railway.app/founders-table/> |
| GMBA AI Talk (unchanged) | <https://founders-table-production-8a1e39c2.up.railway.app/ai-talk/> |

This service runs one small launcher (`live-server.js` in the deployment bundle) that starts Assembly on the root and keeps the v1 site and AI Talk running from the same container and the same `/data` volume; each app has its own database file on that volume (`assembly.db`, `registrations.db`, `ai-talk.db`). That is how it fits on Railway's Free plan (1 project, 3 services, 1 volume). A plain Assembly deployment elsewhere works exactly as described in section 2.

**Code:** the handover package lives in the public repository <https://github.com/rusticscythe/assembly-gmba2026>. The live service still deploys the combined bundle described above; the repository holds the portable Assembly package.

---

## Appendix — environment variables reference

| Variable | Default | Required in production | Purpose |
|---|---|---|---|
| `NODE_ENV` | — | yes | `production` binds `0.0.0.0` and marks the cookie `Secure` |
| `PORT` | `4100` | set by Railway | Listen port |
| `HOST` | `127.0.0.1` (local) / `0.0.0.0` (production) | optional | Bind address |
| `ASSEMBLY_DB` | `app/.data/assembly.db` | yes (`/data/assembly.db`) | SQLite file location |
| `STUDIO_PASSCODE` | `gmba2026` | **change** | Shared organizer passcode |
| `STUDIO_SESSION_HOURS` | `12` | no | How long a Studio session lasts |
| `COOKIE_SECURE` | auto in production | no | Force the Secure flag on the session cookie |
| `OPENAI_API_KEY` | — | no | Enables live Ada drafts (or set the key in Studio → Settings → Ada AI) |
| `AI_MODEL` | `gpt-5-mini` | no | Model name for live drafts (also editable in Studio) |
| `AI_ENDPOINT` | `https://api.openai.com/v1/chat/completions` | no | OpenAI-compatible chat-completions endpoint (also editable in Studio) |
| `AI_INPUT_USD_PER_M` | `0.25` | no | Cost estimate: input price per million tokens |
| `AI_OUTPUT_USD_PER_M` | `2` | no | Cost estimate: output price per million tokens |
