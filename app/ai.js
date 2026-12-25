'use strict';

/**
 * Ada — the event co-host.
 *
 * Two modes, one interface:
 *  - live: if OPENAI_API_KEY is set, the server calls a real model (Responses-safe
 *    chat completions, JSON mode) and reports token usage + cost;
 *  - simulated: deterministic, local drafting so the prototype runs with no key,
 *    no network, and no surprise bill. The UI always labels which mode ran.
 */

const crypto = require('node:crypto');
const { db, nowIso, getSetting } = require('./db');

const DEFAULT_MODEL = 'gpt-5-mini';
const DEFAULT_ENDPOINT = 'https://api.openai.com/v1/chat/completions';
const INPUT_USD_PER_M = Number(process.env.AI_INPUT_USD_PER_M || 0.25);
const OUTPUT_USD_PER_M = Number(process.env.AI_OUTPUT_USD_PER_M || 2);

// An endpoint can be a full chat-completions URL, a .../v1 base URL, or a bare
// host (which gets /v1/chat/completions). Plain HTTP is allowed only for local
// testing; production endpoints must be HTTPS.
function normalizeEndpoint(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (!['https:', 'http:'].includes(url.protocol)) return null;
  if (url.username || url.password) return null;
  if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) return null;
  if (!url.pathname || url.pathname === '/') url.pathname = '/v1/chat/completions';
  else if (/\/v1\/?$/.test(url.pathname)) url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  return url.toString();
}

// Resolution order: Studio → Settings (database), then server environment.
function getAiConfig() {
  const dbKey = (getSetting('ai_api_key') || '').trim();
  const envKey = (process.env.OPENAI_API_KEY || '').trim();
  const apiKey = dbKey || envKey;
  const source = dbKey ? 'settings' : (envKey ? 'env' : 'none');
  const endpoint = normalizeEndpoint(getSetting('ai_endpoint'))
    || normalizeEndpoint(process.env.AI_ENDPOINT)
    || DEFAULT_ENDPOINT;
  const model = (getSetting('ai_model') || process.env.AI_MODEL || DEFAULT_MODEL).trim();
  return { apiKey, endpoint, model, source };
}

function publicAiConfig() {
  const config = getAiConfig();
  let endpointHost = '';
  try { endpointHost = new URL(config.endpoint).host; } catch { /* keep empty */ }
  return {
    configured: Boolean(config.apiKey),
    source: config.source,
    endpoint: config.endpoint,
    endpointHost,
    model: config.model,
  };
}

const STOP = new Set(`a an and are as at be but by for from had has have he her his i if in into is it its
just like me my not of on or our out she so than that the their them then there these they this to too
us was we were what when where which who will with you your about after all also because been being
can could did do does doing done each even every first get got has how more most much no now one only
other over own same some such take than that's them things think very want way well were what's when
while with would really said says thing going gonna lot bit`.split(/\s+/));

const TITLE_PATTERNS = {
  lunch: ['That was the table.', 'The table, after the plates.', 'Ten seats, one good conversation.'],
  talk: ['The room, after the talk.', 'What the room kept.', 'Notes from the front row.'],
  'demo night': ['The night things moved.', 'What moved, and what broke.', 'Demos, duct tape, and dessert.'],
  workshop: ['What we built in the room.', 'Hands dirty, notes full.', 'The room, in working order.'],
  gathering: ['What stayed with us.', 'The room, afterwards.', 'After the last chair.'],
};

const DEK_PATTERNS = {
  lunch: 'A table small enough for real answers.',
  talk: 'One room, one conversation worth keeping.',
  'demo night': 'Things that move, people who make them.',
  workshop: 'A room that left with something working.',
  gathering: 'The part that does not fit in a calendar invite.',
};

function sentenceSplit(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 24 && s.length < 320);
}

function tokenize(text) {
  return String(text || '').toLowerCase().match(/[a-z][a-z'-]{3,}/g) || [];
}

function extractKeywords(text, limit = 3) {
  const freq = new Map();
  for (const word of tokenize(text)) {
    if (STOP.has(word)) continue;
    freq.set(word, (freq.get(word) || 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word]) => word[0].toUpperCase() + word.slice(1));
}

function titleCase(value) {
  return String(value || '').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function localRecap({ event, notes, guests }) {
  const kind = event.kind || 'gathering';
  const cleanNotes = String(notes || '').trim();
  const sentences = sentenceSplit(cleanNotes);
  const keywords = extractKeywords(`${cleanNotes} ${event.description || ''}`, 3);
  const wordPool = keywords.length ? keywords : ['Candid', 'Practical', 'Together'];

  const head = TITLE_PATTERNS[kind] || TITLE_PATTERNS.gathering;
  const headline = head[crypto.randomInt(head.length)];
  const dek = `${DEK_PATTERNS[kind] || DEK_PATTERNS.gathering} ${event.counts.confirmed} people, ${event.venue || 'one room'}.`;

  const lead = cleanNotes
    ? sentences.slice(0, 3).join(' ')
    : `${event.counts.confirmed} people gathered at ${event.venue || event.city || 'the room'} for ${event.title}. ${event.description || ''}`;
  const summary = `${lead} ${sentences.length > 3 ? sentences[3] : ''}`.trim();

  const quotes = (cleanNotes ? String(notes).split('\n').map((l) => l.trim()).filter((l) => l.length > 12) : [])
    .slice(0, 4)
    .map((text, i) => ({ name: `Guest ${String(i + 1).padStart(2, '0')}`, text: text.replace(/^[-*"“]|["”]$/g, '').trim() }));
  if (!quotes.length) {
    quotes.push({ name: 'From the room', text: dek });
  }

  const takeawaySentences = [...sentences].sort((a, b) => b.length - a.length).slice(0, 3);
  const takeaways = takeawaySentences.map((body, i) => ({
    title: wordPool[i % wordPool.length],
    body,
  }));
  if (!takeaways.length) {
    takeaways.push(
      { title: 'The room was the point', body: 'The value was in who was in the room, not in what was on a slide.' },
      { title: 'Keep the questions', body: 'The best questions did not get fully answered — which is how you know they were real.' },
      { title: 'Do it again', body: 'Small, specific, and repeated beats big, generic, and once.' },
    );
  }

  return {
    headline,
    dek,
    summary: summary || `${event.counts.confirmed} people, one room, and a conversation worth writing down.`,
    keywords: wordPool.slice(0, 3).map((word, i) => ({
      word,
      note: sentences[i] ? sentenceSplit(sentences[i])[0] || sentences[i] : `A theme that kept coming back in the room.`,
    })),
    quotes,
    takeaways,
    model: 'simulated',
    tokensIn: Math.ceil((cleanNotes.length + 600) / 4),
    tokensOut: 620,
  };
}

function localBrief({ prompt, kind }) {
  const raw = String(prompt || '').trim();
  const words = raw.replace(/[^\w\s'-]/g, ' ').replace(/\s+/g, ' ').trim();
  const core = words.split(' ').slice(0, 7).join(' ');
  const title = titleCase(core || 'An Evening About What Comes Next');
  const key = extractKeywords(raw, 3);
  const a = key[0] || 'Machines';
  const b = key[1] || 'People';
  const c = key[2] || 'Practice';
  return {
    title,
    tagline: `${a}, ${b.toLowerCase()}, and the parts nobody puts on the poster.`,
    description: `A ${kind || 'gathering'} for people who would rather compare notes than watch a keynote. ${raw ? raw[0].toUpperCase() + raw.slice(1) : 'Bring a question you have been avoiding.'} Expect a small room, a short intro, and most of the time spent on the thing you are actually building.`,
    beats: [
      `Doors, food, and the first awkward ten minutes — ${a.toLowerCase()} on the table.`,
      `Three short demos, then one honest conversation about ${c.toLowerCase()}.`,
      `The part where the room becomes the agenda: ${b.toLowerCase()}, unfiltered.`,
    ],
    recapLine: `${a} was the topic. ${b} was the point.`,
    model: 'simulated',
    tokensIn: Math.ceil((raw.length + 400) / 4),
    tokensOut: 420,
  };
}

function costOf(tokensIn, tokensOut) {
  return Number(((tokensIn / 1e6) * INPUT_USD_PER_M + (tokensOut / 1e6) * OUTPUT_USD_PER_M).toFixed(6));
}

async function callModel(system, user) {
  const config = getAiConfig();
  if (!config.apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch(config.endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        response_format: { type: 'json_object' },
        max_completion_tokens: 1600,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
    });
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(`Model call failed (${res.status}): ${detail.slice(0, 200)}`);
    }
    const json = await res.json();
    const text = json.choices?.[0]?.message?.content;
    if (!text) throw new Error('Model returned no content');
    return {
      data: JSON.parse(text),
      usage: {
        tokensIn: json.usage?.prompt_tokens || 0,
        tokensOut: json.usage?.completion_tokens || 0,
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

async function generateRecap({ eventId, notes }) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(eventId);
  if (!event) throw new Error('Event not found');
  const counts = db.prepare("SELECT COUNT(*) AS n FROM guests WHERE event_id = ? AND status = 'confirmed'").get(eventId);
  const guestRows = db.prepare("SELECT name, answers_json FROM guests WHERE event_id = ? AND status = 'confirmed'").all(eventId);
  const evt = {
    id: event.id, title: event.title, kind: event.kind, venue: event.venue, city: event.city,
    description: event.description, counts: { confirmed: counts.n },
  };
  const started = Date.now();
  let result = null;
  let mode = 'simulated';

  const config = getAiConfig();
  if (config.apiKey) {
    try {
      const guestContext = guestRows.slice(0, 40).map((g) => `${g.name}: ${g.answers_json}`).join('\n');
      const system = `You are Ada, an event co-host who writes warm, specific, editorial recaps. Never invent names, quotes, or facts that are not supported by the notes. Return ONLY JSON with keys: headline (max 8 words), dek (max 24 words), summary (70-110 words), keywords (array of 3 objects {word, note}), quotes (array of up to 4 objects {name, text}, using names only if present in the notes), takeaways (array of 3 objects {title, body}).`;
      const user = `Event: ${JSON.stringify(evt)}\n\nGuest answers:\n${guestContext}\n\nRaw notes from the host:\n${notes || '(none — write only from the event and guest answers, and keep it modest)'}`;
      const live = await callModel(system, user);
      if (live) {
        mode = 'live';
        result = {
          ...live.data,
          model: config.model,
          tokensIn: live.usage.tokensIn,
          tokensOut: live.usage.tokensOut,
        };
      }
    } catch (error) {
      result = null;
      console.warn('[ada] live model failed, falling back to simulated:', error.message);
    }
  }

  if (!result) result = localRecap({ event: evt, notes, guests: guestRows });
  result.model = result.model || 'simulated';
  result.tokensIn = result.tokensIn || Math.ceil(((notes || '').length + 600) / 4);
  result.tokensOut = result.tokensOut || 620;

  const meta = {
    mode,
    model: result.model,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    costUsd: costOf(result.tokensIn, result.tokensOut),
    latencyMs: Date.now() - started,
  };
  result.costUsd = meta.costUsd;
  result.tokensIn = meta.tokensIn;
  result.tokensOut = meta.tokensOut;

  const existing = db.prepare('SELECT * FROM recaps WHERE event_id = ?').get(eventId);
  const payload = [
    result.headline, result.dek, result.summary,
    JSON.stringify(result.keywords || []), JSON.stringify(result.quotes || []),
    JSON.stringify(result.takeaways || []), result.model,
    meta.tokensIn, meta.tokensOut, meta.costUsd, nowIso(),
  ];
  if (existing) {
    db.prepare(`UPDATE recaps SET headline=?, dek=?, summary=?, keywords_json=?, quotes_json=?,
      takeaways_json=?, model=?, tokens_in=?, tokens_out=?, cost_usd=?, updated_at=? WHERE event_id=?`)
      .run(...payload, eventId);
  } else {
    db.prepare(`INSERT INTO recaps (id, event_id, headline, dek, summary, keywords_json,
      quotes_json, takeaways_json, model, tokens_in, tokens_out, cost_usd, status, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      `rcp_${crypto.randomBytes(5).toString('hex')}`, eventId,
      result.headline, result.dek, result.summary,
      JSON.stringify(result.keywords || []), JSON.stringify(result.quotes || []),
      JSON.stringify(result.takeaways || []), result.model,
      meta.tokensIn, meta.tokensOut, meta.costUsd, 'draft', nowIso(),
    );
  }
  return { recap: result, meta };
}

async function generateBrief({ prompt, kind }) {
  const started = Date.now();
  let result = null;
  let mode = 'simulated';
  const config = getAiConfig();
  if (config.apiKey) {
    try {
      const system = `You are Ada, an event co-host. Turn a rough brief into a sharp event page. Return ONLY JSON with keys: title (max 7 words), tagline (max 16 words), description (60-90 words), beats (array of 3 short strings), recapLine (max 14 words). Be specific, warm, and allergic to corporate language.`;
      const live = await callModel(system, `Kind: ${kind || 'gathering'}\nRough brief: ${prompt}`);
      if (live) {
        mode = 'live';
        result = { ...live.data, model: config.model, tokensIn: live.usage.tokensIn, tokensOut: live.usage.tokensOut };
      }
    } catch (error) {
      result = null;
      console.warn('[ada] live brief failed, falling back:', error.message);
    }
  }
  if (!result) result = localBrief({ prompt, kind });
  const meta = {
    mode,
    model: result.model,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    costUsd: costOf(result.tokensIn, result.tokensOut),
    latencyMs: Date.now() - started,
  };
  result.costUsd = meta.costUsd;
  db.prepare('INSERT INTO briefs (id, prompt, kind, result_json, created_at) VALUES (?,?,?,?,?)')
    .run(`brf_${crypto.randomBytes(5).toString('hex')}`, String(prompt).slice(0, 2000), kind || null, JSON.stringify(result), nowIso());
  return { brief: result, meta };
}

function localEvening({ event, notes }) {
  const kind = event.kind || 'gathering';
  const block = `${event.title || ''} ${event.subtitle || ''} ${notes || event.description || ''}`;
  const keys = extractKeywords(block, 3).map((key) => key.toLowerCase());
  const a = keys[0] || 'the room';
  const short = String(notes || event.description || '').replace(/\s+/g, ' ').trim();
  const yearWord = /new[\s-]?year/i.test(`${event.title || ''} ${event.description || ''} ${event.heroLine || ''}`);
  const meal = yearWord || /dinner|lunch|supper|breakfast|meal|banquet|feast|hotpot/i.test(`${event.title || ''} ${event.description || ''} ${event.kind || ''}`);
  if (kind === 'gathering' && meal) {
    const venue = event.venue ? event.venue : 'a good meal';
    const beats = yearWord ? [
      { title: 'A seat saved for you', body: `No head of the table, no seating chart — just ${venue}, and the people beside you.` },
      { title: 'A toast to the year', body: 'A few words before dinner — then the food and conversation take over.' },
      { title: 'The part after', body: 'Seconds, introductions, and the plans for the year ahead you did not expect to make.' },
    ] : [
      { title: 'A seat at the table', body: `No head of the table, no seating chart — just ${venue}, and the people beside you.` },
      { title: 'A short toast', body: 'A few words to open the meal — then the food and conversation take over.' },
      { title: 'The part after', body: 'Seconds, introductions, and the conversation you did not expect to have.' },
    ];
    return {
      heading: 'A table, not a stage.',
      beats,
      model: 'simulated',
      tokensIn: Math.ceil((block.length + 500) / 4),
      tokensOut: 240,
    };
  }
  const headings = {
    talk: 'A conversation, not a lecture.',
    lunch: 'A table, not a panel.',
    'demo night': 'A floor full of demos.',
    workshop: 'Hands on, heads together.',
    gathering: 'A room, not a stage.',
  };
  const beatsByKind = {
    gathering: [
      ['Come as you are', short ? `${short} No stage, no seating chart — the room is small on purpose.` : 'No stage, no seating chart. The room is small on purpose, so everyone is part of the evening.'],
      ['A short opening', 'A few words to set the table — then the room takes over.'],
      ['The part after', `Notes, introductions, and the ${a} conversation you did not expect.`],
    ],
    talk: [
      ['Doors, food, and the first ten minutes', `No name badges, no queue of pitches. ${event.speaker && event.speaker.name ? `${event.speaker.name.split(' ')[0]} takes the chair.` : 'The room is small enough to meet everyone.'}`],
      ['Three short demos', 'People building the thing, showing the thing — including the parts that still break.'],
      ['One honest conversation', `The questions the room actually came with, on ${a} and everything around it. No slides.`],
    ],
    lunch: [
      ['Ten chairs, one table', 'Lunch is on the table before the conversation starts. Sit anywhere; there is no head of the table.'],
      ['Real talk, no slides', 'The founder tells the story from day one — including the parts that did not make the press release.'],
      ['The questions after', 'The best part happens when the plates are cleared and nobody wants to leave.'],
    ],
    'demo night': [
      ['Tables, teams, and three robots', 'Student teams bring what they built. Extension cords are provided; polish is optional.'],
      ['Show what breaks', 'The demo that fails is usually the most useful one in the room.'],
      ['Standing room', 'The table is full, the room is not. Come watch, ask, and meet the teams.'],
    ],
    workshop: [
      ['A quick framing', 'What we are making, what we are not, and how the room will work.'],
      ['Hands on the thing', `Short rounds on ${a} — bring a laptop and a question.`],
      ['Show and tell', 'What changed in an hour, and what you will try next.'],
    ],
  };
  const beats = (beatsByKind[kind] || beatsByKind.gathering).slice(0, 3).map(([title, body]) => ({ title, body }));
  return {
    heading: headings[kind] || headings.gathering,
    beats,
    model: 'simulated',
    tokensIn: Math.ceil((block.length + 500) / 4),
    tokensOut: 260,
  };
}

async function generateEvening({ event, notes }) {
  const started = Date.now();
  let result = null;
  let mode = 'simulated';
  const config = getAiConfig();
  if (config.apiKey) {
    try {
      const system = 'You are Ada, an event co-host. Write the "The evening" section of an event page. Return ONLY JSON with keys: heading (max 8 words, punchy, like "A room, not a stage.") and beats (an array of exactly 3 objects with keys title (max 5 words) and body (max 22 words)). Use only facts from the event; do not invent speakers or times. Warm, specific, allergic to corporate language.';
      const user = [
        `Event: ${event.title}`,
        `Format: ${event.kind || 'gathering'}`,
        event.subtitle ? `Subtitle: ${event.subtitle}` : '',
        event.description ? `Description: ${event.description}` : '',
        event.heroLine ? `Hero line: ${event.heroLine}` : '',
        event.speaker && event.speaker.name ? `Speaker: ${event.speaker.name}` : '',
        notes ? `Organizer notes: ${notes}` : '',
      ].filter(Boolean).join('\n');
      const live = await callModel(system, user);
      if (live) {
        const data = live.data || {};
        const beats = Array.isArray(data.beats)
          ? data.beats.map((beat) => ({
            title: String((beat && beat.title) || '').slice(0, 120),
            body: String((beat && beat.body) || '').slice(0, 400),
          })).filter((beat) => beat.title || beat.body).slice(0, 3)
          : [];
        if (data.heading && beats.length) {
          mode = 'live';
          result = {
            heading: String(data.heading).slice(0, 140),
            beats,
            model: config.model,
            tokensIn: live.usage.tokensIn,
            tokensOut: live.usage.tokensOut,
          };
        }
      }
    } catch (error) {
      result = null;
      console.warn('[ada] live evening failed, falling back:', error.message);
    }
  }
  if (!result) result = localEvening({ event, notes });
  const meta = {
    mode,
    model: result.model,
    tokensIn: result.tokensIn,
    tokensOut: result.tokensOut,
    costUsd: costOf(result.tokensIn, result.tokensOut),
    latencyMs: Date.now() - started,
  };
  return { story: result, meta };
}

module.exports = {
  generateRecap,
  generateBrief,
  generateEvening,
  extractKeywords,
  getAiConfig,
  publicAiConfig,
  normalizeEndpoint,
  DEFAULT_ENDPOINT,
  DEFAULT_MODEL,
};
