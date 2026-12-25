# User Manual — Assembly (GMBA 2026)

Two parts: **Organizers** (you add events, open registration, run the door, publish recaps) and **Guests** (what the class sees and does). No technical knowledge needed.

Open the site your organizer shared. If you're testing locally it's <http://127.0.0.1:4100>.

---

## What the site is

One place for the class's internal events:

- **The class hub** — what's on, with a card for each event and a snapshot of the last room.
- **Event page** — the details and the RSVP form.
- **Ticket** — a private page for each guest with a QR code and their manage link.
- **Recap** — a page after the event: keywords, quotes, photos and takeaways.
- **Studio** — the organizer console, locked with a passcode.

You never need to install anything. It works in a phone browser (Chrome, Safari, Edge).

---

# Part 1 — For organizers

## 1. Unlocking Studio

1. Open `<site>/studio`.
2. Enter the organizer passcode. **The default for a new install is `gmba2026`.**
3. Ask the person who deployed the site for the real passcode — they should change it from the default.
4. The session lasts **12 hours** on that device. The **Log out** link is at the bottom of the sidebar (on a phone, at the end of the chip row under the header). Always log out on a shared computer.

If the passcode is wrong, you see "That passcode is not right." After six wrong tries from one network, wait a few minutes.

> The red box in the sidebar ("Default passcode in use…") disappears once the owner sets a real passcode. Guests never need the passcode.

## 2. The Studio at a glance

| Section | What it's for |
|---|---|
| **Overview** | Who's coming, who's checked in, waitlist, views, the funnel, recent activity, close/reopen registration |
| **Events** | The full list: drafts, open, full, finished, archived |
| **Guests** | Search, filter, check in, send a new manage link, export CSV |
| **Door** | Check people in from a phone, scan QR codes, handle walk-ins |
| **Ada recap** | Turn notes into a recap page and publish it |
| **Import** | Bring in the old Founder's Table v1 guest list (optional) |
| **Settings** | Edit the event details, capacity, dates, theme, visibility; archive; **download the handover package** |

The dropdown at the top switches the active event.

## 3. Creating an event

1. **Studio → New event** (top right).
2. Fill in:
   - **Title** — e.g. "Class Welcome Dinner".
   - **One-line subtitle** — shows under the title.
   - **Description** — a short paragraph about the room.
   - **Format** — talk, lunch, demo night, workshop, gathering (changes the page wording).
   - **Capacity** — number of seats (includes plus-ones).
   - **Starts / Ends** — local Beijing time.
   - **Room** and **City**.
   - **Speaker / role** — optional.
   - **Hero line** — optional, big italic line on the page.
   - **External link** — optional: if set, the hub card and `/e/<slug>` send visitors to that URL instead (used for events hosted on their own page, like AI Talk), and Assembly RSVP is closed.
   - **Theme** — Ink/gold, Paper/blush, or Cobalt/lilac.
   - **RSVP mode** — open (first come) or approval required.
3. **Class only** (checkbox, under the hero line): tick it if this event should NOT appear on the public hub and only organizers with the passcode can open it. Leave it unticked for normal class events.
4. **Create & publish**.

The event is live immediately. From **Overview**, use **Copy link** to share it.

### Editing an event

**Studio → Settings**. Change title, description, external link, cover image URL, capacity, start/end dates, RSVP opens/closes, room, theme, status (draft / published / archived) or **Visibility** (Class only or public). Click **Save changes**. Changes are live when you save.

**The evening section on the event page.** Below the fields is a block for the page's "The evening" section: the big heading (e.g. *A room, not a stage.*) and three beats (a short title and a sentence each). Leave them empty to use the built-in defaults for the event format, type your own, or press **Draft with Ada ✨** to have Ada suggest a heading and three beats from the event's title, description and notes. Ada only fills the form — nothing is saved until you click **Save changes**.

**Past events are locked.** Once an event has finished, its details, dates, status, visibility and guest list are read-only in Studio (the guest list still exports). Only the recap can still be edited and published — that is the place for anything that happened after the event.

Sample events have a **Kind of event** setting: choose **Sample event** to label the event and its guests as sample and keep them out of the public guest count.

### Archiving vs deleting

- **Archive** — **Settings → Status → Archived** (or the Archive button in the Danger zone) takes an event out of the public list but keeps the guest records and the recap. The event stays visible in **Studio → Events** marked Archived, and can be set back to Published at any time.
- **Delete permanently** — the **Delete** button on each row in **Studio → Events**, or **Settings → Danger zone → Delete event permanently**. This removes the event together with its guests, tickets, private manage links, recap and activity. It **cannot be undone**, so export the guest CSV first. You will be asked to confirm.

### Closing registration early

**Studio → Overview → Close registration.** The page switches to a "closed" screen. **Reopen registration** brings it back. You can also set a closing date in Settings.

## 4. Opening and sharing registration

A published event accepts RSVPs automatically (unless its start/close window says otherwise, or it is full).

What to share:

- **For the class:** the event link `https://<site>/e/<event-slug>` — or just the hub link `<site>`.
- **For organizers only:** the Studio link + passcode.

Do not put the Studio link or the passcode in the class group.

## 5. Managing guests

**Studio → Guests** shows the list for the active event.

- **Search** by name, email or ticket code.
- **Filters:** All, Confirmed, Waitlist, Checked in, Released.
- **Check in / undo:** the button on each confirmed guest.
- **Remove:** permanently deletes that guest record and their ticket/manage link (asks to confirm).
- **Send link:** creates a **new private manage link** for that guest and copies it to your clipboard. Their old link stops working. Send the copied link to the guest (WeChat etc.) if they lost their ticket.
- **Export CSV:** downloads every guest record for this event. Open it in Excel/Sheets. Do this after each event.
- **Sample events:** an event marked as **Sample** in Settings shows a Sample tag on its guests and is left out of the public guest count. Sample events keep their guests separate — nothing is shared with real events.

### Statuses

| Status | Meaning |
|---|---|
| Confirmed | Holds a seat |
| Waitlisted | No seat yet; promoted automatically when someone releases one |
| Released (canceled) | Gave up their seat |
| Checked in | Arrived and was marked at the door |

### Capacity rules

- Each confirmed person takes one seat; each **plus-one** takes an extra seat.
- If a guest brings a plus-one and the room is nearly full, they are waitlisted instead of overbooking.
- One active registration per email address.

## 6. The door

**Studio → Door.**

- **Search:** type a guest's name, email or ticket code → tap **Check in**.
- **Scan with camera:** opens the phone camera to read the guest's ticket QR. Works in Chrome/Edge on Android and some desktops; Safari and Firefox don't support it — use search there.
- **Recently at the door** shows the latest check-ins.
- Undo a check-in from the guest list (Guests → Checked in ✓).

Marking someone is for attendance only; it does not change their seat.

## 7. Writing a recap with Ada

**Studio → Ada recap** (with the right event selected).

1. **Use sample notes** to see an example, or paste the host's notes / chat messages / a transcript into the box.
2. Press **Draft with Ada**. You get:
   - a **headline** and a short **dek**,
   - a **summary** paragraph,
   - three **keywords** with a note each,
   - up to four **quotes**,
   - three **takeaways**.
3. Read it. Improve the notes (more specifics → better draft) and press **Draft with Ada** again to regenerate.
4. **Publish recap →**. The public page is `<site>/e/<event-slug>/recap`. Use **Unpublish** to take it back to draft, **View page ↗** to see it.

If the site was deployed without an AI key, Ada drafts in **simulated mode** — local, free, and clearly labelled. To switch Ada to a real model, open **Studio → Settings → Ada AI**: enter an OpenAI-compatible **endpoint URL**, a **model** name and your **API key**, then **Save AI settings**. The key is stored server-side and is never shown again; **Remove key** returns Ada to simulated mode. With a key, previews show the real model name and the tiny per-draft cost. The same panel also powers **Draft with Ada ✨** in the evening section.

> Ada never publishes on its own. The draft is yours to edit and publish.

## 8. Reading the overview

**Studio → Overview** (active event):

- **RSVP'd** — confirmed people out of capacity, with seats left.
- **Checked in** — how many arrived, as a percentage.
- **Waitlist** — how many are waiting.
- **Page views** — how often the event page was opened, and the view→RSVP rate.
- **RSVP momentum** — registrations per day, last 10 days.
- **The funnel** — views → RSVP attempts → confirmed → checked in.
- **Recent activity** — the last events: new RSVPs, cancellations, check-ins, promo from waitlist.

The numbers are live each time you open the page; there are no third-party trackers.

## 9. Importing old Founder's Table guests (optional)

**Studio → Import** lets you bring the v1 registrations in without asking guests to re-register. Ticket codes and old private manage links keep working. Use it only if you have a real v1 database or CSV; otherwise ignore it.

## 10. Downloading the handover package

Want to hand the tool to the next committee, or deploy a copy somewhere else?

**Studio → Settings → Handover package → Download package (.zip)** — or the **Download handover package** link at the bottom of the left sidebar. On a phone, the sidebar is collapsed, so use Settings.

The zip contains the application, this manual, the deployment guide and the screenshots — the exact version the live site is running. It does **not** contain the database, guest lists, session cookies, passwords or `.env` files, so it is safe to share with committee members. Anyone with the zip can run it locally or deploy it elsewhere by following the deployment guide inside it.

## 11. Resetting for a new term

Export the CSV first. Locally: `npm run reset-class -- --force` inside the app folder (it makes a timestamped backup first). On Railway: see the deployment guide's reset section. This clears everything and re-seeds the demo workspace — only do it between terms.

---

# Part 2 — For guests

## Reserving a seat

1. Open the event link your organizer shared (from the class hub, tap an event card).
2. Read the details — date, time, room.
3. Scroll to **Reserve a seat**.
4. Enter your **full name** and **email**. Add a plus-one if the event allows it, and answer any questions the organizer asks.
5. Tap **Reserve my seat**.

You get a confirmation with a **ticket code** and a **QR code**. That page is your ticket.

## If the room is full

The form changes to **Join the waitlist**. You'll be told your position. If someone releases a seat, the first waitlisted person is moved in — the organizer will see it and can contact you.

## Managing your seat

Your confirmation gives you a **private link** (also saved in the browser you used). Keep it private — anyone with it can manage your seat.

From your private link you can:

- **Release my seat** — frees your spot for someone on the waitlist.
- **Take the seat back** — if registration is open and the room has space.
- **Add to calendar** — downloads a calendar file (`.ics`).
- **Copy this link** — to keep it somewhere safe.

If you lose the link, ask an organizer: **Guests → Send link** in Studio creates a new one and stops the old link from working.

## After the event

Open the event page again; if the organizer published a recap, **Read the recap** opens a page with the keywords, quotes, photos and takeaways from the room.

---

# Part 3 — FAQ

**Do guests need an account?** No. Name and email only; the private link is their key.

**Can two people use the same email to book separately?** No — one active seat per email. Cancel first if you need to rebook with the same email.

**Do guests get emails?** Not automatically in this version. The ticket, QR and private link are shown on screen right after RSVP; the organizer can send a fresh manage link from Studio. If a guest hasn't saved the link, that's the way back.

**Can an event be private to the class?** Yes — tick **Class only** when creating it (or set Visibility in Settings). It disappears from the hub and only opens for someone with the Studio passcode. Ordinary class events should stay public on the hub.

**What happens to my data?** It lives in the class's own database and is used only for that event. Organizers can export a CSV.

**Can I change the look?** Pick a theme per event in Studio (Ink/gold, Paper/blush, Cobalt/lilac). The layout is fixed.

**Does it work in WeChat's built-in browser?** The pages are mobile-first and the links open in WeChat. QR scanning inside Studio works better in Chrome/Edge; check-in by typing a name works everywhere.

**Who do I contact?** The class organizer who sent you the link.
