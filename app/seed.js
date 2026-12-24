'use strict';

/**
 * Seed the prototype with a believable workspace:
 *  - Founder's Table org
 *  - Series #01 (past, migrated from the v1 fixture, recap published)
 *  - Series #02 (open RSVP, 9/24 seats)
 *  - Robotics Demo Night (full with a waitlist)
 *  - GMBA AI Talk (archived)
 *  - Series #03 (draft, only visible in Studio)
 */

const crypto = require('node:crypto');
const {
  db, nowIso, id, hashToken, ticketCode, createEvent, getEventBySlug, logActivity,
} = require('./db');
const { readFixture, importRows } = require('./migrate');

const OWNER_EMAIL = 'team@founderstable.demo';

function createOrg() {
  const existing = db.prepare('SELECT * FROM orgs LIMIT 1').get();
  if (existing) return existing;
  const org = {
    id: 'org_founders_table',
    name: 'GMBA 2026',
    slug: 'gmba-2026',
    plan: 'studio',
    brand: {
      logo: 'GM',
      accent: '#F23D7F',
      secondary: '#DFFF4F',
      paper: '#F4F0E8',
      voice: 'warm, direct, a little irreverent',
    },
  };
  db.prepare(
    'INSERT INTO orgs (id, name, slug, plan, brand_json, created_at) VALUES (?,?,?,?,?,?)',
  ).run(org.id, org.name, org.slug, org.plan, JSON.stringify(org.brand), nowIso());
  return org;
}

function guestInsert(eventId, name, email, opts = {}) {
  const gid = `gst_${crypto.randomBytes(6).toString('hex')}`;
  const rawToken = crypto.randomBytes(24).toString('base64url');
  const created = opts.createdAt || nowIso();
  db.prepare(`
    INSERT INTO guests (id, event_id, ticket_code, name, email, status, plus_ones,
      manage_token_hash, answers_json, source, checked_in_at, created_at, updated_at, canceled_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    gid, eventId, ticketCode(opts.prefix || 'ASM'), name, email,
    opts.status || 'confirmed', opts.plusOnes || 0, hashToken(rawToken),
    JSON.stringify(opts.answers || {}), opts.source || 'direct', opts.checkedInAt || null,
    created, opts.updatedAt || created, opts.canceledAt || null,
  );
  return { id: gid, ticket: db.prepare('SELECT ticket_code FROM guests WHERE id = ?').get(gid).ticket_code, token: rawToken };
}

function seedEventOne(org) {
  const evt = createEvent({
    title: "Founder's Story, From Day One to Scale",
    slug: 'founder-series-01',
    subtitle: 'Ten seats. One founder. Real talk, no slides, over lunch.',
    description: 'How Maria built her Indonesian startup from scratch — and scaled it to hundreds of employees. A lunch for builders, with the questions that only come up when the slides are away.',
    kind: 'lunch',
    series: "Founder's Table",
    edition: 'FOUNDER SERIES #01',
    startsAt: '2026-12-09T11:00:00+08:00',
    endsAt: '2026-12-09T13:00:00+08:00',
    venue: 'Tsinghua Campus',
    city: 'Beijing',
    capacity: 10,
    status: 'published',
    rsvpOpenAt: '2026-11-29T20:00:00+08:00',
    rsvpCloseAt: '2026-12-07T23:59:59+08:00',
    theme: 'paper',
    heroLine: 'Ten seats. One good conversation.',
    coverUrl: '/assets/photos/table-group.jpg',
    speakerName: 'Maria',
    speakerRole: 'FOUNDER · INDONESIA',
    speakerBio: 'Built an Indonesian startup from day one to hundreds of employees. Answers the questions most founders only ask in private.',
    speakerPhoto: '/assets/maria.webp',
    questions: [
      { id: 'question', label: 'What would you ask Maria if the room went quiet?', type: 'textarea', required: false },
    ],
  }, org.id);

  const fixture = readFixture();
  const report = importRows(evt.id, fixture.rows, {
    source: 'fixture:v1-csv',
    sourcePath: fixture.sourcePath,
  });
  db.prepare("UPDATE events SET legacy_id = 'founder-series-01' WHERE id = ?").run(evt.id);
  return { evt, report };
}

function seedRecap(eventId) {
  const photos = [
    { src: '/assets/photos/table-group.jpg', alt: 'The full table before lunch', caption: 'Ten seats, one founder.' },
    { src: '/assets/photos/lunch-spread.jpg', alt: 'Lunch spread on the table', caption: 'Lunch was part of the conversation.' },
    { src: '/assets/photos/table-wide.jpg', alt: 'Wide view of the table', caption: 'The full table, before the food disappeared.' },
    { src: '/assets/photos/candid-listening.jpg', alt: 'A guest listening', caption: 'Listening is the whole point.' },
    { src: '/assets/photos/table-chat.jpg', alt: 'Guests in conversation', caption: 'Notes, questions, and a few tangents.' },
    { src: '/assets/photos/table-selfie.jpg', alt: 'Table selfie', caption: 'Until the next table.' },
  ];
  const keywords = [
    { word: 'Insightful', note: 'The word in almost every note. Real answers, not a highlight reel.' },
    { word: 'Candid', note: 'No slides, no filter — the failures got as much airtime as the wins.' },
    { word: 'Community', note: 'Lucky to know each other, and already asking for the next table.' },
  ];
  const quotes = [
    { name: 'Guest 01', text: 'Such an insightful and candid session. 🙌🏻' },
    { name: 'Guest 02', text: "I'm so lucky to get to know you all. ✨ let's practice pickpockets for Iris" },
    { name: 'Guest 03', text: 'So happy to learn from you 姐姐！' },
    { name: 'Guest 04', text: 'Such an insightful event! Looking forward to more coming 👏' },
    { name: 'Guest 05', text: 'Thanks Maria for sharing your experience and insights — and for such initiatives.' },
    { name: 'Guest 06', text: "Can't wait for the next gathering!" },
    { name: 'Guest 07', text: 'Thank you for initiating and organizing the event, and big thanks to Maria for sharing her experience. 🥺' },
  ];
  const takeaways = [
    { title: 'Opportunity rewards the ready', body: 'She saw the opening in Indonesia and moved on it. Timing and market conditions were part of the opportunity — not a reason to wait.' },
    { title: 'The road is not linear', body: 'The ups and downs were the education. The hard chapters were not detours from the story; they were the story.' },
    { title: 'People are the multiplier', body: 'Who you surround yourself with shapes what you can build. Being a nice, responsible person turned out to be a strategy, not a personality trait.' },
    { title: 'Trust is the real contract', body: 'Relationships carried more weight than paperwork — with partners, hires, and investors. And not every investor is a good one.' },
    { title: 'Start before you feel ready', body: '"Just start and you will know what to do next." Clarity comes from motion, not from waiting for the full map.' },
    { title: 'Learn the money early', body: '"I wish I understood accounting and corporate finance back then." The numbers are part of the founder\'s job, not a department.' },
  ];
  db.prepare(`
    INSERT INTO recaps (id, event_id, headline, dek, summary, keywords_json, quotes_json,
      takeaways_json, photos_json, model, tokens_in, tokens_out, cost_usd, status,
      published_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    `rcp_${crypto.randomBytes(5).toString('hex')}`, eventId,
    'That was the table.',
    'Ten seats, one founder, and a lunch that ran on real talk. Maria took us from day one to scale — and the room gave it right back.',
    'A ten-person lunch at Tsinghua turned into two hours of unedited founder talk. Maria traced the company from first customer to hundreds of employees, spent as long on the failures as the wins, and closed by answering the question everyone was circling: can anyone be an entrepreneur? The notes afterwards kept returning to the same three things — how candid the room was, how practical the answers were, and how much people wanted the next table.',
    JSON.stringify(keywords), JSON.stringify(quotes), JSON.stringify(takeaways), JSON.stringify(photos),
    'gpt-5-mini', 18240, 920, 0.0064, 'published', '2026-12-09T18:10:00+08:00', nowIso(),
  );
}

/**
 * Shift the demo calendar relative to today so the seeded workspace stays
 * meaningful (an open room, a full room, a finished room) whenever it is
 * created. Exact dates are preserved relative to each other.
 */
function shiftIso(iso, deltaMs) {
  return new Date(new Date(iso).getTime() + deltaMs).toISOString();
}

function seed() {

  if (db.prepare('SELECT COUNT(*) AS n FROM orgs').get().n > 0) return { seeded: false };
  const org = createOrg();

  // Anchor on the real Series #01 date (9 Dec 2026). It stays fixed; the other
  // demo rooms are re-floated relative to today so the board always has an
  // open room and a full room. If the anchor is still in the future, do not
  // shift the past rooms forward past their own date.
  const base = Date.parse('2026-12-09T11:00:00+08:00');
  const target = Math.max(Date.now() - 2 * 864e5, base + 5 * 864e5);
  const delta = Math.round((target - base) / 60_000) * 60_000;
  const D = (iso) => shiftIso(iso, delta);

  const { evt: seriesOne, report } = seedEventOne(org);
  seedRecap(seriesOne.id);

  const seriesTwo = createEvent({
    title: 'Building With Machines',
    slug: 'founder-series-02',
    subtitle: 'What changes when software gets a body.',
    description: 'A working session on robotics, embodied AI, and the founders building the physical layer of the next decade. No hype deck: three demos, one honest conversation about what still breaks, and lunch with the people wiring it up.',
    kind: 'talk',
    series: "Founder's Table",
    edition: 'FOUNDER SERIES #02',
    startsAt: D('2027-01-21T18:30:00+08:00'),
    endsAt: D('2027-01-21T21:00:00+08:00'),
    venue: 'B253, Lihua Building',
    city: 'Tsinghua, Beijing',
    capacity: 24,
    status: 'published',
    rsvpOpenAt: D('2026-12-01T10:00:00+08:00'),
    rsvpCloseAt: D('2027-01-20T23:59:59+08:00'),
    theme: 'ink',
    heroLine: 'The next interface has a body.',
    coverUrl: '/assets/photos/table-chat.jpg',
    speakerName: 'Dr. Ada Lin',
    speakerRole: 'ROBOTICS · EMBODIED AI',
    speakerBio: 'Builds manipulation systems that survive contact with the real world. Spends more time in machine shops than on stage — which is the point.',
    questions: [
      { id: 'building', label: 'What are you building right now?', type: 'text', required: true },
      { id: 'robot', label: 'Which robot would you take to lunch, and why?', type: 'text', required: false },
    ],
  }, org.id);

  const seriesTwoGuests = [
    ['Noor Haddad', 'noor.haddad@example.com', 1, { building: 'A vision system for small farms' }],
    ['Wei Zhou', 'wei.zhou@example.com', 0, { building: 'Compliant robot arms for labs' }],
    ['Isabel Costa', 'isabel.costa@example.com', 0, { building: 'A hardware studio for students' }],
    ['Kenji Mori', 'kenji.mori@example.com', 1, { building: 'Warehouse picking, but cheap' }],
    ['Fatima Al-Sayed', 'fatima.alsayed@example.com', 0, { building: 'Prosthetics that fit on day one' }],
    ['Tom Becker', 'tom.becker@example.com', 0, { building: 'Simulation tooling for embodied AI' }],
    ['Lina Park', 'lina.park@example.com', 0, { building: 'A robotics club at Tsinghua' }],
    ['Omar Farouk', 'omar.farouk@example.com', 1, { building: 'Autonomous kitchen equipment' }],
    ['Grace Liu', 'grace.liu@example.com', 0, { building: 'Nothing yet — here to learn' }],
  ];
  seriesTwoGuests.forEach(([name, email, plus, answers], i) => {
    guestInsert(seriesTwo.id, name, email, {
      plusOnes: plus, answers,
      createdAt: new Date(Date.parse('2026-12-08T10:00:00+08:00') + delta + i * 7200e3).toISOString(),
      prefix: 'ASM',
    });
  });
  db.prepare('UPDATE events SET cover_url = ? WHERE id = ?').run('/assets/photos/table-chat.jpg', seriesTwo.id);

  const demoNight = createEvent({
    title: 'Robotics Demo Night',
    slug: 'robotics-demo-night',
    subtitle: 'Eight tables. Three robots. One very long extension cord.',
    description: 'An open demo night for student robotics teams. Bring a thing that moves, or come watch things move. Eight spots at the table, standing room for everyone else.',
    kind: 'demo night',
    series: "Founder's Table",
    edition: 'SALON #04',
    startsAt: D('2027-01-09T19:00:00+08:00'),
    endsAt: D('2027-01-09T21:30:00+08:00'),
    venue: "Founder's Garage",
    city: 'Beijing',
    capacity: 8,
    status: 'published',
    rsvpOpenAt: D('2026-12-01T10:00:00+08:00'),
    rsvpCloseAt: D('2027-01-08T23:59:59+08:00'),
    theme: 'cobalt',
    heroLine: 'Bring a thing that moves.',
    coverUrl: '/assets/photos/after-lunch.jpg',
  }, org.id);
  const demoGuests = [
    ['Hui Chen', 'hui.chen@example.com'], ['Marco Rossi', 'marco.rossi@example.com'],
    ['Sara Ahmed', 'sara.ahmed@example.com'], ['Jun Watanabe', 'jun.watanabe@example.com'],
    ['Elena Petrova', 'elena.petrova@example.com'], ['Kwame Mensah', 'kwame.mensah@example.com'],
    ['Anya Sharma', 'anya.sharma@example.com'], ['Leo Martins', 'leo.martins@example.com'],
  ];
  demoGuests.forEach(([name, email], i) => {
    guestInsert(demoNight.id, name, email, {
      createdAt: new Date(Date.parse('2026-12-05T09:00:00+08:00') + delta + i * 5400e3).toISOString(),
    });
  });
  ['Mika Sato', 'Dylan Wong', 'Ines Duarte'].forEach((name, i) => {
    guestInsert(demoNight.id, name, `${name.toLowerCase().replace(/\s+/g, '.')}@example.com`, {
      status: 'waitlisted',
      createdAt: new Date(Date.parse('2026-12-07T12:00:00+08:00') + delta + i * 3600e3).toISOString(),
    });
  });

  const aiTalk = createEvent({
    title: 'Beyond the Hype',
    slug: 'ai-talk',
    subtitle: 'GMBA AI Talk · Li Zixuan, Zhipu AI',
    description: 'A bilingual session on where large models actually create value, and where the demo stops. Archived when the guest link was withdrawn.',
    kind: 'talk',
    series: 'GMBA AI Series',
    edition: 'AI TALK #01',
    startsAt: D('2026-12-14T14:00:00+08:00'),
    endsAt: D('2026-12-14T16:00:00+08:00'),
    venue: 'Room B253, Lihua Building',
    city: 'Tsinghua, Beijing',
    capacity: 30,
    status: 'archived',
    theme: 'cobalt',
    heroLine: 'Where the demo stops.',
    speakerName: 'Li Zixuan',
    speakerRole: 'HEAD OF OVERSEAS PROJECTS · ZHIPU AI',
  }, org.id);

  createEvent({
    title: "Founder Series #03 — TBA",
    slug: 'founder-series-03',
    subtitle: 'Date and speaker to be confirmed.',
    description: 'Placeholder for the next edition. Draft only — not visible on the public site.',
    kind: 'talk',
    series: "Founder's Table",
    edition: 'FOUNDER SERIES #03',
    startsAt: D('2027-03-05T18:30:00+08:00'),
    endsAt: D('2027-03-05T21:00:00+08:00'),
    venue: 'Tsinghua Campus',
    city: 'Beijing',
    capacity: 30,
    status: 'draft',
    theme: 'ink',
  }, org.id);

  logActivity(seriesOne.id, 'seed.complete', { source: 'prototype' });
  return {
    seeded: true,
    org,
    seriesOne,
    seriesTwo,
    demoNight,
    aiTalk,
    migration: report,
  };
}

module.exports = { seed, guestInsert, OWNER_EMAIL };
