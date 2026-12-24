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
const { db, nowIso } = require('./db');

const MODEL = process.env.AI_MODEL || 'gpt-5-mini';
const INPUT_USD_PER_M = Number(process.env.AI_INPUT_USD_PER_M || 0.25);
const OUTPUT_USD_PER_M = Number(process.env.AI_OUTPUT_USD_PER_M || 2);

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
  const key = process.env.OPENAI_API_KEY;
  if (!key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: MODEL,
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

  if (process.env.OPENAI_API_KEY) {
    try {
      const guestContext = guestRows.slice(0, 40).map((g) => `${g.name}: ${g.answers_json}`).join('\n');
      const system = `You are Ada, an event co-host who writes warm, specific, editorial recaps. Never invent names, quotes, or facts that are not supported by the notes. Return ONLY JSON with keys: headline (max 8 words), dek (max 24 words), summary (70-110 words), keywords (array of 3 objects {word, note}), quotes (array of up to 4 objects {name, text}, using names only if present in the notes), takeaways (array of 3 objects {title, body}).`;
      const user = `Event: ${JSON.stringify(evt)}\n\nGuest answers:\n${guestContext}\n\nRaw notes from the host:\n${notes || '(none — write only from the event and guest answers, and keep it modest)'}`;
      const live = await callModel(system, user);
      if (live) {
        mode = 'live';
        result = {
          ...live.data,
          model: MODEL,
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
  if (process.env.OPENAI_API_KEY) {
    try {
      const system = `You are Ada, an event co-host. Turn a rough brief into a sharp event page. Return ONLY JSON with keys: title (max 7 words), tagline (max 16 words), description (60-90 words), beats (array of 3 short strings), recapLine (max 14 words). Be specific, warm, and allergic to corporate language.`;
      const live = await callModel(system, `Kind: ${kind || 'gathering'}\nRough brief: ${prompt}`);
      if (live) {
        mode = 'live';
        result = { ...live.data, model: MODEL, tokensIn: live.usage.tokensIn, tokensOut: live.usage.tokensOut };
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

module.exports = { generateRecap, generateBrief, extractKeywords, MODEL };
