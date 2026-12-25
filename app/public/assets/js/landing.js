import { initHero } from './three-hero.js';

const { $, $$, fetchJSON, formatDate, formatTimeRange, statusLabel } = window.UI;

window.UI.setupNav();

if (window.Starfield) {
  window.Starfield.init($('#hero-fallback'), { count: window.innerWidth < 700 ? 70 : 130 });
}

initHero($('#hero-canvas')).catch((error) => {
  console.warn('[assembly] 3D hero unavailable, using CSS sky:', error.message);
  const canvas = $('#hero-canvas');
  if (canvas) canvas.remove();
});

/* ------------------------------------------------------------- live counts */

fetchJSON('/api/public/stats').then((stats) => {
  const map = { events: stats.events, guests: stats.guests, recaps: stats.recaps };
  $$('[data-stat]').forEach((el) => {
    el.textContent = String(Number(map[el.dataset.stat] ?? 0));
  });
  const plural = (n, word) => (n === 1 ? word.replace(/s$/, '') : word);
  $$('[data-label]').forEach((el) => {
    const key = el.dataset.label;
    const n = Number(map[key] ?? 0);
    el.textContent = plural(n, key === 'events' ? 'rooms' : 'recaps');
  });
}).catch(() => {});

/* ---------------------------------------------------------------- the board */

const FALLBACK_IMAGE = '/assets/photos/table-chat.jpg';

function stateChip(event) {
  const state = event.state;
  const el = document.createElement('span');
  const variant = state === 'open' ? 'chip--ok' : state === 'full' ? 'chip--warn' : state === 'past' || state === 'closed' ? 'chip--muted' : '';
  el.className = `chip ${variant} event-card__chip`;
  const hasRecap = event.recap && event.recap.status === 'published';
  el.textContent = state === 'past' || state === 'closed' ? (hasRecap ? 'Recap ready' : 'Past event') : statusLabel(state);
  return el;
}

function renderCard(event) {
  const isPast = ['past', 'closed'].includes(event.state);
  const hasRecap = event.recap && event.recap.status === 'published';
  const externalUrl = event.externalUrl || '';
  const href = externalUrl || (isPast && hasRecap ? `/e/${event.slug}/recap` : `/e/${event.slug}`);

  const card = document.createElement('a');
  card.className = 'event-card';
  card.href = href;

  const media = document.createElement('div');
  media.className = 'event-card__media';
  const img = document.createElement('img');
  img.src = event.coverUrl || FALLBACK_IMAGE;
  img.alt = '';
  img.loading = 'eager';
  img.decoding = 'async';
  img.fetchPriority = 'high';
  media.appendChild(img);
  media.appendChild(stateChip(event));
  const date = document.createElement('span');
  date.className = 'event-card__date';
  date.textContent = formatDate(event.startsAt, event, { weekday: false });
  media.appendChild(date);
  card.appendChild(media);

  const body = document.createElement('div');
  body.className = 'event-card__body';
  const title = document.createElement('h3');
  title.className = 'event-card__title';
  title.textContent = event.title;
  body.appendChild(title);

  const meta = document.createElement('p');
  meta.className = 'event-card__meta';
  meta.textContent = `${formatTimeRange(event.startsAt, event.endsAt, event)} · ${event.venue || 'Room TBA'}`;
  body.appendChild(meta);

  const seats = document.createElement('div');
  seats.className = 'event-card__seats';
  const bar = document.createElement('div');
  bar.className = 'capacity-bar';
  const fill = document.createElement('i');
  fill.style.width = `${Math.min(100, Math.round(((event.seatsUsed ?? event.counts.confirmed) / Math.max(1, event.capacity)) * 100))}%`;
  bar.appendChild(fill);
  seats.appendChild(bar);
  const line = document.createElement('div');
  line.className = 'event-card__seatline';
  const left = document.createElement('span');
  left.innerHTML = `<b>${event.seatsUsed ?? event.counts.confirmed}</b> / ${event.capacity} seats`;
  const right = document.createElement('span');
  right.textContent = event.seatsLeft > 0 ? `${event.seatsLeft} left` : isPast ? 'closed' : 'waitlist';
  line.appendChild(left);
  line.appendChild(right);
  seats.appendChild(line);
  // Externally hosted events keep their own page (and their own guest list).
  if (!externalUrl) body.appendChild(seats);

  const footer = document.createElement('div');
  footer.className = 'event-card__footer';
  const cta = document.createElement('span');
  cta.className = 'link-arrow';
  cta.textContent = externalUrl ? 'Open the event page →'
    : isPast && hasRecap ? 'Read the recap →'
      : event.state === 'full' ? 'Join the waitlist →'
        : isPast ? 'View the event →' : 'Reserve a seat →';
  footer.appendChild(cta);
  const note = document.createElement('span');
  note.className = 'event-card__note';
  note.textContent = event.kind || '';
  footer.appendChild(note);
  body.appendChild(footer);

  card.appendChild(body);
  return card;
}

function orderEvents(events) {
  const future = events
    .filter((e) => ['open', 'full', 'upcoming'].includes(e.state))
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const past = events
    .filter((e) => ['past', 'closed'].includes(e.state))
    .sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
  return [...future, ...past].slice(0, 3);
}

fetchJSON('/api/events').then(({ events }) => {
  const board = $('#event-board');
  board.innerHTML = '';
  const visible = orderEvents(events);
  visible.forEach((event) => board.appendChild(renderCard(event)));
  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'event-card__note';
    empty.textContent = 'No events yet. Open Studio to add the first room.';
    board.appendChild(empty);
  }
}).catch(() => {
  $('#event-board').innerHTML = '<p class="event-card__note">Could not load the class board. Refresh in a moment.</p>';
});

/* -------------------------------------------------------------- last room */

fetchJSON('/api/events/founder-series-01/recap').then(({ event, recap }) => {
  const photo = recap.photos && recap.photos[0];
  if (photo) {
    $('#snapshot-photo').src = photo.src;
    $('#snapshot-photo').alt = photo.alt || recap.headline;
  } else if (event.coverUrl) {
    $('#snapshot-photo').src = event.coverUrl;
  }
  $('#snapshot-headline').textContent = recap.headline || 'That was the table.';
  $('#snapshot-dek').textContent = recap.dek || '';
  $('#snapshot-link').href = `/e/${event.slug}/recap`;
  const keywords = $('#snapshot-keywords');
  keywords.innerHTML = '';
  (recap.keywords || []).slice(0, 3).forEach((k) => {
    const span = document.createElement('span');
    span.textContent = k.word;
    keywords.appendChild(span);
  });
}).catch(() => { /* static fallback in the HTML */ });
