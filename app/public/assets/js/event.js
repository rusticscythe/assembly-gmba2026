const {
  $, $$, fetchJSON, renderQR, toast, downloadIcs, formatDate, formatTimeRange,
  statusLabel, seatDots, copyText,
} = window.UI;

const slug = location.pathname.split('/').filter(Boolean)[1];
const storageKey = `assembly:rsvp:${slug}`;

let event = null;
let manageToken = null;

/* ------------------------------------------------------------------ helpers */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function beatsFor(ev) {
  const maps = {
    talk: [
      ['Doors, food, and the first awkward ten minutes', 'No name badges, no queue of pitches. The room is small enough that you will meet everyone before the first demo.'],
      ['Three short demos', 'People building the thing, showing the thing — including the parts that still break.'],
      ['One honest conversation', `${ev.speaker ? ev.speaker.name.split(' ')[0] : 'The speaker'} takes the questions the room actually came with. No slides.`],
    ],
    lunch: [
      ['Ten chairs, one table', 'Lunch is on the table before the conversation starts. Sit anywhere; there is no head of the table.'],
      ['Real talk, no slides', 'The founder tells the story from day one — including the parts that did not make the press release.'],
      ['The questions after', 'The best part happens when the plates are cleared and nobody wants to leave.'],
    ],
    'demo night': [
      ['Eight tables, three robots', 'Student teams bring what they built. Extension cords are provided; polish is optional.'],
      ['Show what breaks', 'The demo that fails is usually the most useful one in the room.'],
      ['Standing room', 'The table is full, the room is not. Come watch, ask, and meet the teams.'],
    ],
    gathering: [
      ['A small room, on purpose', 'No stage, no back row. Everyone is in the conversation.'],
      ['A short opening', 'Context, not a keynote — then the room takes over.'],
      ['The part after', 'Notes, introductions, and the thing you did not expect to talk about.'],
    ],
  };
  return maps[ev.kind] || maps.gathering;
}

function setText(sel, value) {
  const node = $(sel);
  if (node && value !== undefined && value !== null) node.textContent = value;
}

function renderSeats() {
  const total = event.capacity;
  const filled = event.seatsUsed ?? event.counts.confirmed;
  const shown = Math.min(total, 48);
  const filledShown = Math.round((filled / Math.max(1, total)) * shown);
  const grid = $('#seat-grid');
  grid.innerHTML = '';
  for (let i = 0; i < shown; i += 1) {
    const dot = document.createElement('i');
    if (i < filledShown) dot.className = 'is-filled';
    grid.appendChild(dot);
  }
  const finished = ['past', 'closed', 'archived'].includes(event.state);
  setText('#seats-left', finished ? filled : event.seatsLeft);
  setText('#seats-label', finished ? 'seats filled' : event.state === 'full' ? 'on the waitlist' : 'seats left');
  setText('#seat-summary', `${filled} of ${total} seats taken`);
  setText('#cap-label', `cap ${total}`);
  setText('#form-seats', `${event.seatsLeft} seats left`);
}

function renderRecent() {
  const wrap = $('#recent-guests');
  const names = event.recentGuests || [];
  wrap.innerHTML = '';
  if (!names.length) {
    wrap.appendChild(el('p', null, 'The room is waiting for its first name.'));
    return;
  }
  const avatars = el('div', 'guest-avatars');
  names.slice(0, 5).forEach((name) => {
    const initials = name.replace(/[^A-Za-z\s]/g, '').split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('');
    avatars.appendChild(el('span', null, initials.toUpperCase()));
  });
  wrap.appendChild(avatars);
  wrap.appendChild(el('p', null, `${names.length} of ${event.counts.confirmed} already in the room`));
}

function renderSpeaker() {
  const card = $('#speaker-card');
  if (!event.speaker) { card.hidden = true; return; }
  card.hidden = false;
  setText('#speaker-name', event.speaker.name);
  setText('#speaker-role', event.speaker.role);
  setText('#speaker-bio', event.speaker.bio || '');
  const photo = $('#speaker-photo');
  photo.innerHTML = '';
  if (event.speaker.photo) {
    const img = new Image();
    img.src = event.speaker.photo;
    img.alt = event.speaker.name;
    photo.appendChild(img);
  } else {
    photo.textContent = event.speaker.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  }
}

function renderStoryTitle() {
  const node = $('#story-title');
  if (!node) return;
  const raw = String(event.storyTitle || 'A room, not a stage.').trim() || 'A room, not a stage.';
  const comma = raw.indexOf(',');
  const lines = comma >= 0 && comma < raw.length - 1
    ? [raw.slice(0, comma + 1), raw.slice(comma + 1).trim()]
    : [raw];
  node.innerHTML = '';
  lines.forEach((line, lineIndex) => {
    if (lineIndex) node.appendChild(document.createElement('br'));
    const words = line.split(/\s+/).filter(Boolean);
    const last = words.pop() || '';
    if (words.length) node.appendChild(document.createTextNode(`${words.join(' ')} `));
    if (lineIndex === lines.length - 1) {
      const em = document.createElement('em');
      em.textContent = last;
      node.appendChild(em);
    } else {
      node.appendChild(document.createTextNode(last));
    }
  });
}

function renderBeats() {
  const wrap = $('#ev-beats');
  wrap.innerHTML = '';
  const custom = Array.isArray(event.storyBeats) ? event.storyBeats : [];
  const beats = custom.length
    ? custom.map((beat) => [beat.title || '', beat.body || '']).filter(([title, body]) => title || body)
    : beatsFor(event);
  beats.slice(0, 4).forEach(([title, body], i) => {
    const beat = el('div', 'ev-beat');
    beat.appendChild(el('span', 'ev-beat__num', `0${i + 1}`));
    const copy = el('div');
    copy.appendChild(el('h4', null, title));
    copy.appendChild(el('p', null, body));
    beat.appendChild(copy);
    wrap.appendChild(beat);
  });
}

function updateStateUI() {
  const state = event.state;
  setText('#state-chip', statusLabel(state));
  $('#state-chip').className = `chip ${state === 'full' ? 'chip--warn' : state === 'past' || state === 'closed' ? 'chip--muted' : ''}`;

  const isPast = state === 'past' || state === 'closed' || state === 'archived';
  const recapUrl = `/e/${event.slug}/recap`;

  if (event.recap && event.recap.status === 'published') {
    const recapCta = $('#recap-cta');
    recapCta.hidden = false;
    recapCta.href = recapUrl;
  }

  if (isPast) {
    $('#recap-cta').hidden = true;
    $('#hero-cta').textContent = event.recap && event.recap.status === 'published' ? 'Read the recap →' : 'Registration closed';
    $('#hero-cta').href = event.recap && event.recap.status === 'published' ? recapUrl : '#rsvp';
    $('#nav-rsvp').hidden = true;
    $('#rsvp-form').hidden = true;
    $('#rsvp-closed').hidden = false;
    setText('#closed-chip', state === 'closed' ? 'Registration closed' : 'The room has closed');
    setText('#closed-title', state === 'closed' ? 'Registration has closed.' : 'This room has closed.');
    setText('#closed-copy', event.recap && event.recap.status === 'published'
      ? 'The seats are settled and the recap is live. Notes, photos and the questions we did not finish are all in one place.'
      : 'The seats are settled. If you had a seat, your private link still shows your ticket.');
    const recapBtn = $('#closed-recap');
    if (event.recap && event.recap.status === 'published') {
      recapBtn.hidden = false;
      recapBtn.href = recapUrl;
    } else {
      recapBtn.hidden = true;
    }
    setText('#form-mode', 'Closed');
    $('#hero-fine').textContent = 'Registration closed · recap available';
    setText('#aside-note', 'This event has ended · the recap stays');
    setText('#rsvp-eyebrow', 'The room, after');
    setText('#rsvp-title', 'That was the table.');
    setText('#rsvp-lede', 'Registration is closed, but the conversation is not. The recap keeps the notes, the photos and the questions worth carrying forward.');
    return;
  }

  if (state === 'upcoming') {
    $('#rsvp-form').hidden = true;
    $('#rsvp-closed').hidden = false;
    setText('#closed-chip', 'Opens soon');
    setText('#closed-title', 'The door is not open yet.');
    setText('#closed-copy', `Registration opens ${formatDate(event.rsvpOpenAt, event)} at ${new Date(event.rsvpOpenAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: event.timezone })}.`);
    $('#closed-recap').hidden = true;
    $('#hero-cta').textContent = 'Opens soon';
    $('#hero-cta').href = '#rsvp';
    setText('#aside-note', 'Registration opens soon');
    return;
  }

  if (state === 'full') {
    setText('#form-mode', 'Waitlist');
    $('#hero-cta').textContent = 'Join the waitlist →';
    $('#hero-fine').textContent = 'Every seat is taken · join the waitlist';
    setText('#rsvp-eyebrow', 'The waitlist');
    setText('#rsvp-title', 'The room is full.');
    setText('#rsvp-lede', 'Every seat is taken right now. Leave your details and you will be moved in automatically if someone releases a seat.');
    setText('#aside-note', 'Full · waitlist moves automatically');
    $('#rsvp-submit').textContent = 'Join the waitlist →';
    return;
  }

  setText('#form-mode', 'RSVP');
  setText('#hero-fine', 'Free · one seat per email · manage anytime');
}

function renderMeta() {
  setText('#series-label', (event.series || "FOUNDER'S TABLE").toUpperCase());
  setText('#edition', `${event.edition || event.series || ''} · ${statusLabel(event.state)}`);
  document.title = `${event.title} — Assembly`;
  const h1 = $('#ev-title');
  const words = event.title.split(' ');
  const last = words.pop();
  h1.innerHTML = '';
  h1.append(document.createTextNode(`${words.join(' ')} `));
  const em = document.createElement('em');
  em.textContent = last;
  h1.appendChild(em);

  setText('#ev-subtitle', event.subtitle || '');
  setText('#ev-description', event.description || '');
  setText('#meta-date', formatDate(event.startsAt, event));
  setText('#meta-time', formatTimeRange(event.startsAt, event.endsAt, event));
  setText('#meta-venue', event.venue || 'TBA');
  setText('#story-lede', event.heroLine || event.description || '');
  setText('#practical-venue', event.venue || 'TBA');
  setText('#practical-city', [event.city, event.timezone].filter(Boolean).join(' · '));
  setText('#fact-deadline', event.rsvpCloseAt ? `RSVP closes ${formatDate(event.rsvpCloseAt, event)}` : 'RSVP closes when the room fills');
  setText('#studio-link', 'Studio');
  $('#studio-link').href = `/studio?event=${event.slug}`;
  $('#footer-studio').href = `/studio?event=${event.slug}`;
  $('#footer-recap').href = `/e/${event.slug}/recap`;
  document.body.dataset.theme = event.theme || 'ink';

  if (event.coverUrl) {
    $('#hero-bg').style.setProperty('--cover', `url("${event.coverUrl}")`);
  }
  if (window.Starfield) window.Starfield.init($('#hero-stars'), { count: 90 });
  setText('#aside-note', event.state === 'open' ? 'Registration open · seats update live' : statusLabel(event.state));
}

function buildQuestions() {
  const wrap = $('#custom-questions');
  wrap.innerHTML = '';
  (event.questions || []).forEach((q) => {
    const field = el('div', 'field');
    const label = el('label', null, q.label || 'Question');
    label.setAttribute('for', `q-${q.id}`);
    let input;
    if (q.type === 'textarea') {
      input = el('textarea');
      input.rows = 3;
    } else {
      input = el('input');
      input.type = 'text';
    }
    input.id = `q-${q.id}`;
    input.name = `q_${q.id}`;
    input.maxLength = 500;
    if (q.required) input.required = true;
    field.appendChild(label);
    field.appendChild(input);
    wrap.appendChild(field);
  });
}

async function refresh() {
  const data = await fetchJSON(`/api/events/${slug}`);
  event = data.event;
  renderMeta();
  renderSeats();
  renderRecent();
  renderSpeaker();
  renderStoryTitle();
  renderBeats();
  updateStateUI();
  buildQuestions();
  if (manageToken) showExistingSeat();
}

function showExistingSeat() {
  // If this browser already holds a manage token, make it one click away.
  fetchJSON(`/api/guest?token=${encodeURIComponent(manageToken)}`).then((data) => {
    if (!data.guest) return;
    const fine = $('#hero-fine');
    fine.innerHTML = '';
    fine.append(document.createTextNode('You have a seat · '));
    const link = el('a', null, 'view your ticket');
    link.href = `/t/${manageToken}`;
    link.style.color = 'var(--gold)';
    link.style.textDecoration = 'underline';
    fine.appendChild(link);
  }).catch(() => {});
}

/* ---------------------------------------------------------------- RSVP flow */

function showSuccess(payload) {
  const { guest, manageToken: token, waitlisted, manageUrl } = payload;
  manageToken = token;
  localStorage.setItem(storageKey, token);

  $('#rsvp-form').hidden = true;
  $('#rsvp-closed').hidden = true;
  $('#rsvp-success').hidden = false;
  $('#success-chip').textContent = waitlisted ? 'Waitlisted' : 'Confirmed';
  $('#success-chip').className = `chip ${waitlisted ? 'chip--warn' : 'chip--ok'}`;
  setText('#success-code', guest.ticketCode);
  setText('#success-title', waitlisted ? "You're on the list." : "You're in.");
  setText('#success-copy', waitlisted
    ? `You are #${payload.waitlistPosition || 1} on the waitlist. We will move you in automatically if a seat opens.`
    : 'Your seat is saved. Keep this page — it is your ticket and your manage link.');
  setText('#stub-name', guest.name);
  setText('#stub-event', event.title);
  setText('#stub-date', `${formatDate(event.startsAt, event)} · ${formatTimeRange(event.startsAt, event.endsAt, event)}`);

  const absolute = `${location.origin}${manageUrl}`;
  renderQR($('#ticket-qr'), absolute, 4);
  $('#open-ticket').href = manageUrl;
  $('#copy-manage').onclick = () => copyText(absolute);
  toast(waitlisted ? 'You are on the waitlist.' : 'Seat saved. Check your ticket.');
  fetch(`/api/events/${slug}`).then((r) => r.json()).then((data) => {
    event = data.event;
    renderSeats();
    renderRecent();
  }).catch(() => {});
}

$('#rsvp-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const errorEl = $('#rsvp-error');
  errorEl.textContent = '';
  const name = $('#rsvp-name').value.trim();
  const email = $('#rsvp-email').value.trim();
  if (name.length < 2) { errorEl.textContent = 'Please enter your full name.'; $('#rsvp-name').focus(); return; }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { errorEl.textContent = 'That email does not look right.'; $('#rsvp-email').focus(); return; }

  const answers = {};
  (event.questions || []).forEach((q) => {
    const input = document.getElementById(`q-${q.id}`);
    if (input) answers[q.id] = input.value.trim();
  });

  const button = $('#rsvp-submit');
  button.disabled = true;
  const label = button.textContent;
  button.textContent = 'Saving your seat…';
  try {
    const payload = await fetchJSON(`/api/events/${slug}/rsvp`, {
      method: 'POST',
      body: JSON.stringify({
        name, email, answers,
        plusOnes: Number($('#rsvp-plus').value),
      }),
    });
    showSuccess(payload);
  } catch (error) {
    errorEl.textContent = error.message;
    if (error.code === 'already_registered') {
      const stored = localStorage.getItem(storageKey);
      if (stored) {
        const link = el('a', null, ' Open your existing ticket →');
        link.href = `/t/${stored}`;
        link.style.color = 'var(--gold)';
        errorEl.appendChild(link);
      }
    }
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
});

/* ------------------------------------------------------------------- chrome */

$('#calendar-btn').addEventListener('click', () => {
  if (event) downloadIcs(event);
});

$$('.ev-nav a[href="#rsvp"]').forEach((link) => {
  link.addEventListener('click', (e) => {
    if ($('#rsvp-form').hidden) {
      e.preventDefault();
      if (event.recap && event.recap.status === 'published') location.href = `/e/${event.slug}/recap`;
    }
  });
});

(async function init() {
  manageToken = localStorage.getItem(storageKey);
  try {
    await refresh();
  } catch (error) {
    document.querySelector('#main').innerHTML = `<div class="container" style="padding:160px 0"><p class="eyebrow">404</p><h1 class="display">This room is empty.</h1><p class="lede">${error.message}. <a href="/" style="color:var(--gold)">Back to Assembly</a></p></div>`;
  }
}());
