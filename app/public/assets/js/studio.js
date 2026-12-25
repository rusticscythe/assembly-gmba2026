const {
  $, $$, fetchJSON, toast, formatDate, formatTime, formatTimeRange,
  statusLabel, copyText,
} = window.UI;

const params = new URLSearchParams(location.search);
const VIEWS = ['overview', 'events', 'guests', 'door', 'ada', 'import', 'settings'];

const state = {
  view: VIEWS.includes(params.get('view')) ? params.get('view') : 'overview',
  slug: params.get('event') || '',
  events: [],
  event: null,
  guests: [],
  recap: null,
  stats: null,
  activity: [],
  migration: null,
  guestQuery: '',
  guestFilter: 'all',
  doorQuery: '',
  adaMeta: null,
  busy: false,
};

const view = $('#studio-view');

/* ---------------------------------------------------------------- helpers */

function h(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chip(label, variant = '') {
  return h('span', `chip ${variant}`, label);
}

function stateChip(st) {
  if (st === 'open') return chip('Registration open', 'chip--ok');
  if (st === 'full') return chip('Full · waitlist', 'chip--warn');
  if (st === 'upcoming') return chip('Opens soon', 'chip--muted');
  if (st === 'past' || st === 'closed') return chip('Finished', 'chip--muted');
  if (st === 'archived') return chip('Archived', 'chip--muted');
  return chip('Draft', 'chip--muted');
}

function guestChip(guest) {
  if (guest.status === 'canceled') return chip('Released', 'chip--muted');
  if (guest.status === 'waitlisted') return chip('Waitlist', 'chip--warn');
  if (guest.checkedInAt) return chip('Checked in', 'chip--ok');
  return chip('Confirmed');
}

function panel(title, aside) {
  const wrap = h('section', 'panel');
  const head = h('div', 'panel__head');
  head.appendChild(h('h2', null, title));
  if (aside) head.appendChild(aside);
  wrap.appendChild(head);
  const body = h('div', 'panel__body');
  wrap.appendChild(body);
  return { wrap, body, head };
}

function headBlock(eyebrow, title, sub, actions = []) {
  const wrap = h('div', 'view-head');
  const copy = h('div');
  copy.appendChild(h('p', 'eyebrow', eyebrow));
  copy.appendChild(h('h1', null, title));
  if (sub) copy.appendChild(h('p', null, sub));
  wrap.appendChild(copy);
  if (actions.length) {
    const box = h('div', 'view-head__actions');
    actions.forEach((a) => box.appendChild(a));
    wrap.appendChild(box);
  }
  return wrap;
}

function actionButton(label, onClick, variant = 'btn--ghost btn--small') {
  const btn = h('button', `btn ${variant}`, label);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

function linkButton(label, href, variant = 'btn--ghost btn--small') {
  const a = h('a', `btn ${variant}`, label);
  a.href = href;
  return a;
}

function eventDate(e) {
  return `${formatDate(e.startsAt, e)} · ${formatTimeRange(e.startsAt, e.endsAt, e)}`;
}

function dayKey(iso, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone }).format(new Date(iso));
}

function toLocalInput(iso, timeZone) {
  if (!iso) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone,
  }).formatToParts(new Date(iso));
  const get = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}`;
}

function updateUrl() {
  const url = new URL(location.href);
  url.searchParams.set('view', state.view);
  if (state.slug) url.searchParams.set('event', state.slug);
  history.replaceState({}, '', url);
}

function setActiveNav() {
  $$('.side-nav a, .studio-mobile-nav a').forEach((a) => a.classList.toggle('is-on', a.dataset.view === state.view));
}

/* ------------------------------------------------------------------- data */

async function loadEvents() {
  const data = await fetchJSON('/api/studio/events');
  state.events = data.events;
  if (!state.slug) {
    const preferred = state.events.find((e) => e.state === 'open')
      || state.events.find((e) => e.state === 'full')
      || state.events[0];
    state.slug = preferred ? preferred.slug : '';
  }
  const select = $('#event-select');
  select.innerHTML = '';
  state.events.forEach((e) => {
    const option = document.createElement('option');
    option.value = e.slug;
    option.textContent = `${e.title} — ${statusLabel(e.state)}`;
    select.appendChild(option);
  });
  select.value = state.slug;
}

async function loadEvent(slug, shouldRender = true) {
  if (!slug) return;
  const data = await fetchJSON(`/api/studio/events/${slug}`);
  state.slug = slug;
  state.event = data.event;
  state.guests = data.guests;
  state.recap = data.recap;
  state.stats = data.stats;
  state.activity = data.activity;
  $('#crumb-event').textContent = data.event.title;
  $('#event-select').value = slug;
  updateUrl();
  if (shouldRender) render();
}

/* ------------------------------------------------------------------ render */

function render() {
  setActiveNav();
  view.innerHTML = '';
  if (!state.event) {
    view.appendChild(h('div', 'studio-loading', 'Choose an event to begin.'));
    return;
  }
  const renderers = {
    overview: renderOverview,
    events: renderEvents,
    guests: renderGuests,
    door: renderDoor,
    ada: renderAda,
    import: renderImport,
    settings: renderSettings,
  };
  (renderers[state.view] || renderOverview)();
}

/* --------------------------------------------------------------- overview */

function renderOverview() {
  const e = state.event;
  const s = state.stats;
  const rec = e.recap;

  const overviewActions = [
    linkButton('Open page ↗', `/e/${e.slug}`),
    actionButton('Copy link', () => copyText(`${location.origin}/e/${e.slug}`), 'btn--ghost btn--small'),
    actionButton('Manage guests', () => navigate('guests'), 'btn btn--small'),
  ];
  if (['open', 'full', 'upcoming'].includes(e.state)) {
    overviewActions.push(actionButton('Close registration', () => setRegistration(false), 'btn--ghost btn--small'));
  } else if (e.state === 'closed') {
    overviewActions.push(actionButton('Reopen registration', () => setRegistration(true), 'btn--ghost btn--small'));
  }
  view.appendChild(headBlock(
    `${(e.series || '').toUpperCase()} · ${formatDate(e.startsAt, e)}`,
    'The room, at a glance.',
    `${e.venue || 'Room TBA'} · ${statusLabel(e.state)} · ${e.counts.confirmed} registrations · ${e.seatsUsed} of ${e.capacity} seats`,
    overviewActions,
  ));

  const kpis = h('div', 'kpi-grid');
  const kpiData = [
    { label: 'RSVP’d', value: e.counts.confirmed, unit: `/ ${e.capacity}`, sub: `${e.seatsLeft} seats left${e.counts.plusOnes ? ` · ${e.counts.plusOnes} plus-one${e.counts.plusOnes === 1 ? '' : 's'}` : ''}`, gold: true },
    { label: 'Checked in', value: e.counts.checked_in, unit: '', sub: `${s.attendance}% of confirmed`, gold: false },
    { label: 'Waitlist', value: e.counts.waitlisted, unit: '', sub: 'Auto-promotes on release', gold: false },
    { label: 'Page views', value: s.views, unit: '', sub: s.conversion ? `${s.conversion}% view → RSVP` : 'Tracked since launch', gold: false },
  ];
  kpiData.forEach((k) => {
    const card = h('div', `kpi ${k.gold ? 'kpi--gold' : ''}`);
    const label = h('div', 'kpi__label');
    label.appendChild(h('span', null, k.label));
    if (k.label === 'Waitlist' && e.counts.waitlisted > 0) label.appendChild(chip('Active', 'chip--warn'));
    card.appendChild(label);
    const value = h('div', 'kpi__value');
    value.append(document.createTextNode(String(k.value)));
    if (k.unit) value.appendChild(h('small', null, ` ${k.unit}`));
    card.appendChild(value);
    card.appendChild(h('div', 'kpi__sub', k.sub));
    kpis.appendChild(card);
  });
  view.appendChild(kpis);

  const split = h('div', 'split');

  /* RSVP momentum */
  const momentum = panel('RSVP momentum', h('span', 'micro', 'last 10 days'));
  const tz = e.timezone || 'Asia/Shanghai';
  const days = [];
  for (let i = 9; i >= 0; i -= 1) {
    const d = new Date(Date.now() - i * 864e5);
    days.push({ key: dayKey(d.toISOString(), tz), date: d });
  }
  const counts = new Map(days.map((d) => [d.key, 0]));
  state.guests.forEach((g) => {
    const key = dayKey(g.createdAt, tz);
    if (counts.has(key)) counts.set(key, counts.get(key) + 1);
  });
  const max = Math.max(1, ...counts.values());
  const chart = h('div', 'chart');
  days.forEach((d) => {
    const col = h('div', 'chart__col');
    const count = counts.get(d.key);
    const bar = h('div', 'chart__bar');
    bar.style.height = `${Math.max(2, (count / max) * 100)}%`;
    bar.title = `${count} RSVP${count === 1 ? '' : 's'}`;
    col.appendChild(bar);
    col.appendChild(h('b', null, String(count)));
    col.appendChild(h('span', null, new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone: tz }).format(d.date)));
    chart.appendChild(col);
  });
  momentum.body.appendChild(chart);
  momentum.body.appendChild(h('p', 'funnel__note', 'Registration events by day, using the event timezone. Canceled seats are included in the door count, not here.'));
  split.appendChild(momentum.wrap);

  /* Funnel */
  const funnelPanel = panel('The funnel', h('span', 'micro', 'view → seat → room'));
  const funnel = h('div', 'funnel');
  const maxF = Math.max(1, s.views, e.counts.confirmed);
  const rows = [
    ['Page views', s.views, ''],
    ['RSVP attempts', s.rsvpEvents, 'funnel__fill--lilac'],
    ['Confirmed seats', e.counts.confirmed, ''],
    ['Checked in', e.counts.checked_in, 'funnel__fill--aqua'],
  ];
  rows.forEach(([label, value, cls], i) => {
    const row = h('div', 'funnel__row');
    const lab = h('div', 'funnel__label');
    lab.appendChild(h('span', null, label));
    lab.appendChild(h('b', null, String(value)));
    row.appendChild(lab);
    const track = h('div', 'funnel__track');
    const fill = h('div', `funnel__fill ${cls}`);
    fill.style.width = `${Math.round((value / maxF) * 100)}%`;
    track.appendChild(fill);
    row.appendChild(track);
    funnel.appendChild(row);
  });
  funnelPanel.body.appendChild(funnel);
  funnelPanel.body.appendChild(h('p', 'funnel__note', 'Views are counted server-side on the public event page. No cookies, no third-party analytics.'));
  split.appendChild(funnelPanel.wrap);
  view.appendChild(split);

  /* rooms + activity */
  const lower = h('div', 'split');
  const rooms = panel('Rooms', linkButton('All events →', '?view=events'));
  const list = h('div', 'event-list');
  state.events.slice(0, 4).forEach((ev) => list.appendChild(eventLine(ev)));
  rooms.body.classList.add('panel__body--flush');
  rooms.body.appendChild(list);
  lower.appendChild(rooms.wrap);

  const act = panel('Recent activity', h('span', 'micro', 'live'));
  const feed = h('div', 'activity');
  const useful = state.activity.filter((a) => a.type !== 'page.view').slice(0, 7);
  if (!useful.length) feed.appendChild(h('p', 'empty', 'Nothing has happened yet. Share the event page.'));
  useful.forEach((a) => feed.appendChild(activityItem(a)));
  act.body.appendChild(feed);
  lower.appendChild(act.wrap);
  view.appendChild(lower);

  if (!rec && ['past', 'closed'].includes(e.state)) {
    const cta = panel('The room has closed. The recap has not been written.', h('span', 'micro', 'Ada'));
    cta.body.appendChild(h('p', null, 'Paste the host notes and Ada will draft keywords, quotes and takeaways. You edit and publish.'));
    const btn = actionButton('Draft the recap with Ada →', () => navigate('ada'), 'btn btn--small');
    cta.body.appendChild(btn);
    view.appendChild(cta.wrap);
  }
}

async function setRegistration(open) {
  try {
    await fetchJSON(`/api/studio/events/${state.slug}`, {
      method: 'PATCH',
      body: JSON.stringify({ rsvp_close_at: open ? null : new Date().toISOString() }),
    });
    toast(open ? 'Registration is open again.' : 'Registration is closed. Existing guests keep their seats.');
    await loadEvents();
    await loadEvent(state.slug);
  } catch (error) {
    toast(error.message);
  }
}

function eventLine(ev) {
  const line = h('div', 'event-line');
  const title = h('div', 'event-line__title');
  title.appendChild(h('strong', null, ev.title));
  title.appendChild(h('span', null, `${ev.edition || ev.kind} · ${ev.counts.confirmed}/${ev.capacity}${ev.isPrivate ? ' · class only' : ''}`));
  line.appendChild(title);
  line.appendChild(h('div', 'event-line__date', formatDate(ev.startsAt, ev)));
  line.appendChild(stateChip(ev.state));
  const cap = h('div');
  const bar = h('div', 'capacity-bar');
  const fill = h('i');
  fill.style.width = `${Math.round((ev.counts.confirmed / Math.max(1, ev.capacity)) * 100)}%`;
  bar.appendChild(fill);
  cap.appendChild(bar);
  cap.appendChild(h('div', 'event-line__cap', `${ev.seatsLeft} seats left`));
  line.appendChild(cap);
  const actions = h('div', 'event-line__actions');
  const studio = h('button', 'row-btn', 'Studio');
  studio.type = 'button';
  studio.addEventListener('click', async () => { await loadEvent(ev.slug); navigate('overview'); });
  actions.appendChild(studio);
  const page = h('a', 'row-btn', 'Page');
  page.href = `/e/${ev.slug}`;
  page.target = '_blank';
  actions.appendChild(page);
  if (ev.recap && ev.recap.status === 'published') {
    const recap = h('a', 'row-btn row-btn--gold', 'Recap');
    recap.href = `/e/${ev.slug}/recap`;
    recap.target = '_blank';
    actions.appendChild(recap);
  }
  line.appendChild(actions);
  return line;
}

function activityItem(a) {
  const item = h('div', 'activity__item');
  item.appendChild(h('span', 'activity__dot'));
  const body = h('div', 'activity__body');
  const p = JSON.parse(a.payload_json || '{}');
  const guest = state.guests.find((g) => g.id === p.guestId);
  const names = {
    'rsvp.created': `${guest ? guest.name : 'A guest'} reserved a seat`,
    'rsvp.waitlisted': `${guest ? guest.name : 'A guest'} joined the waitlist`,
    'rsvp.canceled': `${guest ? guest.name : 'A guest'} released a seat`,
    'rsvp.restored': `${guest ? guest.name : 'A guest'} took a seat back`,
    'waitlist.promoted': `${guest ? guest.name : 'A guest'} moved off the waitlist`,
    'guest.checked_in': `${guest ? guest.name : 'A guest'} checked in at the door`,
    'guest.checkin_undone': `${guest ? guest.name : 'A guest'} check-in was undone`,
    'recap.published': 'The recap was published',
    'recap.unpublished': 'The recap was unpublished',
    'migration.imported': `Imported ${p.imported || 0} guests from Founder's Table v1`,
    'event.created': 'A new room was created',
    'seed.complete': 'Workspace seeded',
  };
  body.appendChild(h('p', null, names[a.type] || a.type));
  body.appendChild(h('span', null, `${formatDate(a.created_at, state.event)} · ${formatTime(a.created_at, state.event)}`));
  item.appendChild(body);
  return item;
}

/* ----------------------------------------------------------------- events */

function renderEvents() {
  view.appendChild(headBlock('All rooms', 'Events.', 'Every edition, draft and archive in one place.', [
    actionButton('New event ＋', openEventModal, 'btn btn--small'),
  ]));

  const panelWrap = panel('Event index', h('span', 'micro', `${state.events.length} total`));
  panelWrap.body.classList.add('panel__body--flush');
  const tableWrap = h('div', 'table-wrap');
  const table = h('table');
  const thead = h('thead');
  const hr = h('tr');
  ['Event', 'Date', 'Status', 'Seats', 'Recap', ''].forEach((label) => hr.appendChild(h('th', null, label)));
  thead.appendChild(hr);
  table.appendChild(thead);
  const tbody = h('tbody');
  state.events.forEach((ev) => {
    const tr = h('tr');
    const name = h('td');
    const cell = h('div', 'cell-name');
    cell.appendChild(h('strong', null, ev.title));
    cell.appendChild(h('span', null, `${ev.edition || ev.kind} · ${ev.venue || 'TBA'}`));
    name.appendChild(cell);
    tr.appendChild(name);
    tr.appendChild(h('td', 'mono-cell', formatDate(ev.startsAt, ev)));
    const st = h('td');
    st.appendChild(stateChip(ev.state));
    if (ev.isPrivate) {
      const priv = chip('Class only', 'chip--muted');
      priv.style.marginLeft = '5px';
      st.appendChild(priv);
    }
    if (ev.isSample) {
      const sample = chip('Sample', 'chip--muted');
      sample.style.marginLeft = '5px';
      st.appendChild(sample);
    }
    tr.appendChild(st);
    tr.appendChild(h('td', 'mono-cell', `${ev.counts.confirmed} / ${ev.capacity}${ev.counts.waitlisted ? ` +${ev.counts.waitlisted}w` : ''}`));
    const recapTd = h('td');
    recapTd.appendChild(ev.recap
      ? chip(ev.recap.status === 'published' ? 'Published' : 'Draft', ev.recap.status === 'published' ? 'chip--ok' : 'chip--muted')
      : h('span', 'micro', '—'));
    tr.appendChild(recapTd);
    const acts = h('td', 'cell-actions');
    const open = h('button', 'row-btn', 'Studio');
    open.type = 'button';
    open.addEventListener('click', async () => { await loadEvent(ev.slug); navigate('overview'); });
    acts.appendChild(open);
    const page = h('a', 'row-btn', 'Page');
    page.href = `/e/${ev.slug}`;
    page.target = '_blank';
    acts.appendChild(page);
    const del = h('button', 'row-btn row-btn--danger', 'Delete');
    del.type = 'button';
    del.addEventListener('click', async () => {
      if (!confirm(`Delete "${ev.title}" permanently? Its guests, tickets, recap and activity will be removed. This cannot be undone.`)) return;
      try {
        await fetchJSON(`/api/studio/events/${ev.slug}`, { method: 'DELETE' });
        toast('Event deleted.');
        if (state.slug === ev.slug) state.slug = '';
        await loadEvents();
        if (state.slug) await loadEvent(state.slug);
        else render();
      } catch (err) { toast(err.message); }
    });
    acts.appendChild(del);
    tr.appendChild(acts);
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  panelWrap.body.appendChild(tableWrap);
  view.appendChild(panelWrap.wrap);
}

/* ----------------------------------------------------------------- guests */

function renderGuests() {
  const e = state.event;
  const locked = e.state === 'past';
  const guestActions = [linkButton('Export CSV ↓', `/api/studio/events/${e.slug}/export.csv`)];
  if (!locked) guestActions.push(actionButton('Open door →', () => navigate('door'), 'btn btn--small'));
  view.appendChild(headBlock('Guest list', 'Who is in the room.', `${e.counts.confirmed} confirmed · ${e.counts.waitlisted} waitlisted · ${e.counts.canceled} released`, guestActions));
  if (locked) {
    const readOnly = h('p', 'micro', 'Past event — the guest list is read-only. You can still edit the recap.');
    readOnly.style.marginBottom = '10px';
    readOnly.style.color = 'var(--gold)';
    view.appendChild(readOnly);
  }

  const toolbar = h('div', 'toolbar');
  const search = h('div', 'search');
  search.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor"/><path d="m13.5 13.5 3 3" stroke="currentColor"/></svg>';
  const input = h('input');
  input.type = 'search';
  input.placeholder = 'Search name, email or ticket code';
  input.value = state.guestQuery;
  input.setAttribute('aria-label', 'Search guests');
  input.addEventListener('input', () => { state.guestQuery = input.value; paintGuestTable(); });
  search.appendChild(input);
  toolbar.appendChild(search);

  const filters = h('div', 'filters');
  const options = [['all', 'All'], ['confirmed', 'Confirmed'], ['waitlisted', 'Waitlist'], ['checked', 'Checked in'], ['canceled', 'Released']];
  options.forEach(([key, label]) => {
    const btn = h('button', state.guestFilter === key ? 'is-on' : '', label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      state.guestFilter = key;
      $$('.filters button', toolbar).forEach((b) => b.classList.toggle('is-on', b === btn));
      paintGuestTable();
    });
    filters.appendChild(btn);
  });
  toolbar.appendChild(filters);
  view.appendChild(toolbar);

  const panelWrap = panel('Guests', h('span', 'micro', 'Live list'));
  panelWrap.body.classList.add('panel__body--flush');
  const holder = h('div');
  panelWrap.body.appendChild(holder);
  view.appendChild(panelWrap.wrap);

  function filtered() {
    const q = state.guestQuery.trim().toLowerCase();
    return state.guests.filter((g) => {
      if (state.guestFilter === 'confirmed' && (g.status !== 'confirmed' || g.checkedInAt)) return false;
      if (state.guestFilter === 'waitlisted' && g.status !== 'waitlisted') return false;
      if (state.guestFilter === 'checked' && !g.checkedInAt) return false;
      if (state.guestFilter === 'canceled' && g.status !== 'canceled') return false;
      if (!q) return true;
      return [g.name, g.email, g.ticketCode].join(' ').toLowerCase().includes(q);
    });
  }

  function paintGuestTable() {
    holder.innerHTML = '';
    const rows = filtered();
    if (!rows.length) {
      holder.appendChild(h('div', 'empty', state.guests.length ? 'No guests match that search.' : 'No guests yet. Share the event page to fill the room.'));
      return;
    }
    const wrap = h('div', 'table-wrap');
    const table = h('table');
    table.innerHTML = '<thead><tr><th>Guest</th><th>Ticket</th><th>Status</th><th>Registered</th><th style="text-align:right">Actions</th></tr></thead>';
    const tbody = h('tbody');
    rows.forEach((g) => {
      const tr = h('tr');
      const name = h('td');
      const cell = h('div', 'cell-name');
      const guestName = h('strong', null, g.name);
      if (e.isSample) {
        const sampleTag = chip('Sample', 'chip--muted');
        sampleTag.style.marginLeft = '6px';
        guestName.appendChild(sampleTag);
      }
      cell.appendChild(guestName);
      cell.appendChild(h('span', null, g.email)).style.textTransform = 'none';
      name.appendChild(cell);
      tr.appendChild(name);
      tr.appendChild(h('td', 'mono-cell', g.ticketCode));
      const status = h('td');
      status.appendChild(guestChip(g));
      tr.appendChild(status);
      tr.appendChild(h('td', 'mono-cell', formatDate(g.createdAt, e)));
      const door = h('td', 'cell-actions');
      if (locked) {
        door.appendChild(h('span', 'micro', 'Read-only'));
      } else {
        if (g.status === 'confirmed') {
          const btn = h('button', `row-btn ${g.checkedInAt ? 'row-btn--on' : ''}`, g.checkedInAt ? 'Checked in ✓' : 'Check in');
          btn.type = 'button';
          btn.addEventListener('click', () => toggleCheckin(g, btn));
          door.appendChild(btn);
        }
        if (g.status !== 'canceled') {
          const linkBtn = h('button', 'row-btn', 'Send link');
          linkBtn.type = 'button';
          linkBtn.title = 'Create a new private manage link for this guest and copy it';
          linkBtn.style.marginLeft = '5px';
          linkBtn.addEventListener('click', () => issueGuestLink(g, linkBtn));
          door.appendChild(linkBtn);
        }
        if (g.status === 'canceled') door.appendChild(h('span', 'micro', '—'));
        const removeBtn = h('button', 'row-btn row-btn--danger', 'Remove');
        removeBtn.type = 'button';
        removeBtn.title = 'Permanently remove this guest';
        removeBtn.style.marginLeft = '5px';
        removeBtn.addEventListener('click', async () => {
          if (!confirm(`Remove ${g.name} from ${e.title} permanently? Their seat, ticket and private manage link will stop working.`)) return;
          removeBtn.disabled = true;
          try {
            await fetchJSON(`/api/studio/guests/${g.id}`, { method: 'DELETE' });
            toast(`${g.name} removed.`);
            await loadEvent(state.slug);
          } catch (err) {
            toast(err.message);
            removeBtn.disabled = false;
          }
        });
        door.appendChild(removeBtn);
      }
      tr.appendChild(door);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    holder.appendChild(wrap);
    holder.appendChild(h('div', 'empty', `Showing ${rows.length} of ${state.guests.length} guest records.`));
  }

  paintGuestTable();
}

async function issueGuestLink(guest, btn) {
  if (!confirm(`Create a new private manage link for ${guest.name}?\n\nTheir previous link will stop working. Copy the new link from the next message and send it to them.`)) return;
  btn.disabled = true;
  try {
    const data = await fetchJSON(`/api/studio/events/${state.slug}/guests/${guest.id}/manage-link`, { method: 'POST' });
    await copyText(data.absoluteUrl);
    toast(`New manage link for ${guest.name} copied. Their old link no longer works.`, 5200);
  } catch (error) {
    toast(error.message);
  } finally {
    btn.disabled = false;
  }
}

async function toggleCheckin(guest, btn) {
  const next = !guest.checkedInAt;
  btn.disabled = true;
  try {
    await fetchJSON(`/api/studio/guests/${guest.id}/checkin`, {
      method: 'POST',
      body: JSON.stringify({ checkedIn: next }),
    });
    toast(next ? `${guest.name} is in the room.` : `${guest.name}'s check-in was undone.`);
    await loadEvent(state.slug);
  } catch (error) {
    toast(error.message);
    btn.disabled = false;
  }
}

/* ------------------------------------------------------------------- door */

function renderDoor() {
  const e = state.event;
  if (e.state === 'past') {
    view.appendChild(headBlock('The door', 'This event has finished.', 'The guest list is read-only for past events. You can still edit the recap.', [
      linkButton('Export door list ↓', `/api/studio/events/${e.slug}/export.csv`),
    ]));
    return;
  }
  const checked = e.counts.checked_in;
  const pct = e.counts.confirmed ? Math.round((checked / e.counts.confirmed) * 100) : 0;

  view.appendChild(headBlock('The door', 'Check them in.', `${checked} of ${e.counts.confirmed} confirmed guests are in the room · ${pct}%`, [
    actionButton('Scan with camera', startScan, 'btn btn--small'),
    linkButton('Export door list ↓', `/api/studio/events/${e.slug}/export.csv`),
  ]));

  const kpis = h('div', 'kpi-grid');
  [
    ['Checked in', checked, `${pct}% of confirmed`, true],
    ['Still expected', Math.max(0, e.counts.confirmed - checked), 'Confirmed, not yet arrived', false],
    ['Waitlist', e.counts.waitlisted, 'Ready to promote', false],
    ['Capacity', `${e.counts.confirmed}/${e.capacity}`, `${e.seatsLeft} seats left`, false],
  ].forEach(([label, value, sub, gold]) => {
    const card = h('div', `kpi ${gold ? 'kpi--gold' : ''}`);
    card.appendChild(h('div', 'kpi__label', label));
    card.appendChild(h('div', 'kpi__value', String(value)));
    card.appendChild(h('div', 'kpi__sub', sub));
    kpis.appendChild(card);
  });
  view.appendChild(kpis);

  const toolbar = h('div', 'toolbar');
  const search = h('div', 'search');
  search.innerHTML = '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><circle cx="9" cy="9" r="5.5" stroke="currentColor"/><path d="m13.5 13.5 3 3" stroke="currentColor"/></svg>';
  const input = h('input');
  input.type = 'search';
  input.placeholder = 'Find a guest by name, email or ticket code';
  input.value = state.doorQuery;
  input.setAttribute('aria-label', 'Find a guest');
  input.addEventListener('input', () => { state.doorQuery = input.value; paintDoorResults(); });
  search.appendChild(input);
  toolbar.appendChild(search);
  view.appendChild(toolbar);

  const panelWrap = panel('Door list', h('span', 'micro', 'Tap to check in'));
  const holder = h('div');
  panelWrap.body.appendChild(holder);
  view.appendChild(panelWrap.wrap);

  function paintDoorResults() {
    holder.innerHTML = '';
    const q = state.doorQuery.trim().toLowerCase();
    let rows = state.guests.filter((g) => g.status === 'confirmed');
    if (q) rows = state.guests.filter((g) => [g.name, g.email, g.ticketCode].join(' ').toLowerCase().includes(q));
    rows.sort((a, b) => Number(Boolean(a.checkedInAt)) - Number(Boolean(b.checkedInAt)));
    const list = h('div', 'event-list');
    rows.slice(0, 20).forEach((g) => {
      const line = h('div', 'event-line');
      line.style.gridTemplateColumns = 'minmax(180px,1.4fr) 100px 90px 110px';
      const cell = h('div', 'event-line__title');
      cell.appendChild(h('strong', null, g.name));
      cell.appendChild(h('span', null, g.email)).style.textTransform = 'none';
      line.appendChild(cell);
      line.appendChild(h('div', 'mono-cell', g.ticketCode));
      const st = h('div');
      st.appendChild(guestChip(g));
      line.appendChild(st);
      const act = h('div', 'event-line__actions');
      if (g.status === 'confirmed') {
        const btn = h('button', `row-btn ${g.checkedInAt ? 'row-btn--on' : 'row-btn--gold'}`, g.checkedInAt ? 'Checked in ✓' : 'Check in');
        btn.type = 'button';
        btn.addEventListener('click', () => toggleCheckin(g, btn));
        act.appendChild(btn);
      }
      line.appendChild(act);
      list.appendChild(line);
    });
    if (!rows.length) {
      holder.appendChild(h('div', 'empty', 'No guest matches that search. Try the ticket code.'));
    } else {
      holder.appendChild(list);
    }
  }
  paintDoorResults();

  const recent = state.guests.filter((g) => g.checkedInAt).sort((a, b) => new Date(b.checkedInAt) - new Date(a.checkedInAt)).slice(0, 5);
  if (recent.length) {
    const recPanel = panel('Recently at the door', h('span', 'micro', 'Newest first'));
    const feed = h('div', 'activity');
    recent.forEach((g) => {
      const item = h('div', 'activity__item');
      item.appendChild(h('span', 'activity__dot'));
      const body = h('div', 'activity__body');
      body.appendChild(h('p', null, `${g.name} · ${g.ticketCode}`));
      body.appendChild(h('span', null, formatTime(g.checkedInAt, e)));
      item.appendChild(body);
      feed.appendChild(item);
    });
    recPanel.body.appendChild(feed);
    view.appendChild(recPanel.wrap);
  }
}

async function startScan() {
  if (!('BarcodeDetector' in window)) {
    toast('Camera QR scanning is not supported in this browser. Use the search field.');
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
  } catch {
    toast('Camera permission was declined. Use the search field.');
    return;
  }
  const dialog = h('dialog', 'modal modal--wide');
  const head = h('div', 'modal__head');
  head.appendChild(h('strong', null, 'Scan a ticket'));
  const close = h('button', 'icon-btn', '✕');
  close.type = 'button';
  close.addEventListener('click', () => dialog.close());
  head.appendChild(close);
  dialog.appendChild(head);
  const body = h('div', 'modal__body');
  const video = h('video');
  video.autoplay = true;
  video.muted = true;
  video.playsInline = true;
  video.style.width = '100%';
  video.style.borderRadius = '10px';
  video.srcObject = stream;
  body.appendChild(video);
  body.appendChild(h('p', 'field__hint', 'Point the camera at the guest’s ticket QR.'));
  dialog.appendChild(body);
  document.body.appendChild(dialog);
  dialog.showModal();

  const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
  let stopped = false;
  const stop = () => {
    stopped = true;
    stream.getTracks().forEach((t) => t.stop());
  };
  dialog.addEventListener('close', () => { stop(); dialog.remove(); });

  const tick = async () => {
    if (stopped || !dialog.open) return;
    try {
      const codes = await detector.detect(video);
      if (codes.length) {
        const match = String(codes[0].rawValue).match(/\/t\/([A-Za-z0-9_-]+)/);
        if (match) {
          stop();
          const data = await fetchJSON(`/api/guest?token=${encodeURIComponent(match[1])}`);
          const guest = state.guests.find((g) => g.id === data.guest.id);
          if (guest) {
            await fetchJSON(`/api/studio/guests/${guest.id}/checkin`, { method: 'POST', body: JSON.stringify({ checkedIn: true }) });
            toast(`${guest.name} is in the room.`);
            dialog.close();
            await loadEvent(state.slug);
            return;
          }
          toast('That ticket belongs to another event.');
          dialog.close();
          return;
        }
      }
    } catch { /* frame not ready */ }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* -------------------------------------------------------------------- Ada */

const SAMPLE_NOTES = `- The room was smaller than the ambition, and better for it. Twenty-four people, no stage.
- Maria opened with the first customer, not the pitch. The story started in a kitchen in Jakarta with a spreadsheet and a bad logo.
- The failures got the same airtime as the wins: the hire that did not work, the investor who moved the goalposts, the month where payroll was three days away.
- "Just start and you will know what to do next." The room wrote that one down.
- On money: "I wish I understood accounting and corporate finance back then." The numbers are part of the founder's job, not a department.
- The best question of the night: how do you know when to stop? The answer was not a framework. It was a date and a number.
- After the talk, four people stayed to show each other what they were building. That was not on the agenda.`.trim();

function renderAda() {
  const e = state.event;
  view.appendChild(headBlock('Ada · event co-host', 'Draft the recap.', 'Paste the host notes or a transcript. Ada returns a draft with keywords, quotes and takeaways. Nothing publishes without you.', [
    actionButton('Ada AI settings →', () => {
      navigate('settings');
      setTimeout(() => {
        const target = $('#ada-ai');
        if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
    }),
    e.recap && e.recap.status === 'published' ? linkButton('View public recap ↗', `/e/${e.slug}/recap`) : null,
  ].filter(Boolean)));

  const grid = h('div', 'ada-grid');

  const editor = panel('Host notes', h('span', 'micro', `${e.counts.confirmed} guests · ${formatDate(e.startsAt, e)}`));
  editor.body.classList.add('ada-editor');
  const hints = h('div', 'ada-hints');
  const sampleBtn = h('button', null, 'Use sample notes');
  sampleBtn.type = 'button';
  sampleBtn.addEventListener('click', () => { area.value = SAMPLE_NOTES; area.focus(); });
  const clearBtn = h('button', null, 'Clear');
  clearBtn.type = 'button';
  clearBtn.addEventListener('click', () => { area.value = ''; area.focus(); });
  hints.appendChild(sampleBtn);
  hints.appendChild(clearBtn);
  editor.body.appendChild(hints);
  const area = h('textarea');
  area.id = 'ada-notes';
  area.placeholder = 'What did people say? What kept coming up? Paste raw notes, a voice-memo transcript, or the group chat — Ada will find the thread.';
  editor.body.appendChild(area);
  const foot = h('div', 'ada-editor__foot');
  const meta = h('span', 'ada-editor__meta', 'simulated until a key is set');
  const generate = actionButton('Draft with Ada →', async () => {
    generate.disabled = true;
    generate.textContent = 'Ada is reading the room…';
    try {
      const data = await fetchJSON('/api/ai/recap', {
        method: 'POST',
        body: JSON.stringify({ eventId: e.id, notes: area.value }),
      });
      state.recap = { ...data.recap, status: 'draft', photos: state.recap?.photos || [] };
      state.adaMeta = data.meta;
      meta.textContent = `${data.meta.mode} · ${data.meta.model} · $${data.meta.costUsd.toFixed(4)} · ${data.meta.latencyMs}ms`;
      render();
      toast('Draft ready. Edit the notes and run it again, or publish.');
    } catch (error) {
      toast(error.message);
    } finally {
      generate.disabled = false;
      generate.textContent = 'Draft with Ada →';
    }
  }, 'btn btn--small');
  foot.appendChild(meta);
  foot.appendChild(generate);
  editor.body.appendChild(foot);
  grid.appendChild(editor.wrap);

  const previewWrap = h('section', 'preview');
  if (state.recap) {
    renderRecapPreview(previewWrap, state.recap);
  } else {
    const empty = h('div', 'preview__empty');
    empty.appendChild(h('span', 'spark-line'));
    empty.appendChild(h('p', null, 'No recap yet for this room. Paste notes on the left and ask Ada for a first draft. You will see every word before it goes public.'));
    previewWrap.appendChild(empty);
  }
  grid.appendChild(previewWrap);
  view.appendChild(grid);
}

function renderRecapPreview(container, recap) {
  container.innerHTML = '';
  const head = h('div', 'preview__head');
  head.appendChild(chip(recap.status === 'published' ? 'Published' : 'Draft', recap.status === 'published' ? 'chip--ok' : 'chip--warn'));
  head.appendChild(h('span', 'micro', recap.model || 'Ada'));
  container.appendChild(head);
  container.appendChild(h('h2', null, recap.headline || 'Untitled recap'));
  container.appendChild(h('p', 'preview__dek', recap.dek || ''));
  container.appendChild(h('p', 'preview__summary', recap.summary || ''));

  const keywords = h('div', 'preview__keywords');
  (recap.keywords || []).forEach((k) => keywords.appendChild(h('span', null, `${k.word} · ${k.note}`)));
  container.appendChild(keywords);

  const quotes = h('div', 'preview__quotes');
  (recap.quotes || []).slice(0, 3).forEach((q) => {
    const bq = h('blockquote');
    bq.appendChild(document.createTextNode(`“${q.text}”`));
    bq.appendChild(h('span', null, q.name));
    quotes.appendChild(bq);
  });
  container.appendChild(quotes);

  const takeaways = h('div', 'preview__takeaways');
  (recap.takeaways || []).forEach((t) => {
    const item = h('div', 'preview__takeaway');
    item.appendChild(h('strong', null, t.title));
    item.appendChild(h('p', null, t.body));
    takeaways.appendChild(item);
  });
  container.appendChild(takeaways);

  const foot = h('div', 'preview__foot');
  const note = h('p', 'micro', `${(recap.tokensIn || 0).toLocaleString()} in / ${(recap.tokensOut || 0).toLocaleString()} out · ${(recap.costUsd || 0) < 0.0001 ? '<$0.0001' : '$' + recap.costUsd.toFixed(4)} per draft · ${(recap.photos || []).length} photos attached`);
  foot.appendChild(note);
  const actions = h('div', 'view-head__actions');
  if (recap.status === 'published') {
    actions.appendChild(actionButton('Unpublish', () => setRecapPublished(false), 'btn btn--ghost btn--small'));
    actions.appendChild(linkButton('View page ↗', `/e/${state.event.slug}/recap`, 'btn btn--small'));
  } else {
    actions.appendChild(actionButton('Publish recap →', () => setRecapPublished(true), 'btn btn--small'));
  }
  foot.appendChild(actions);
  container.appendChild(foot);
}

async function setRecapPublished(published) {
  try {
    await fetchJSON(`/api/studio/events/${state.slug}/recap/${published ? 'publish' : 'unpublish'}`, { method: 'POST' });
    toast(published ? 'Recap published. The room has a page.' : 'Recap moved back to draft.');
    await loadEvent(state.slug);
    if (state.view !== 'ada') navigate('ada');
  } catch (error) {
    toast(error.message);
  }
}

/* ----------------------------------------------------------------- import */

async function ensureMigration() {
  if (state.migration) return state.migration;
  state.migration = await fetchJSON('/api/studio/migration');
  return state.migration;
}

function renderImport() {
  view.appendChild(headBlock('Migration', 'Bring the history with you.', 'The v1 Founder’s Table is a single SQLite file and a config JSON. Import it without asking a single guest to re-register.', [
    linkButton('How it works ↗', '/#migrate'),
  ]));

  const grid = h('div', 'import-grid');
  const left = panel('Source & destination', h('span', 'micro', 'Idempotent'));
  const body = left.body;

  const fixture = h('div', 'source-card');
  fixture.appendChild(h('div', 'source-card__head', 'v1 schema fixture'));
  fixture.appendChild(h('p', null, '12 rows shaped exactly like the production registrations table: 10 confirmed, 2 canceled, ticket codes and manage tokens included.'));
  body.appendChild(fixture);

  const options = h('div', 'source-options');
  const makeOption = (value, title, desc, checked) => {
    const label = h('label', `source-option ${checked ? 'is-on' : ''}`);
    const radio = h('input');
    radio.type = 'radio';
    radio.name = 'mig-source';
    radio.value = value;
    radio.checked = checked;
    radio.addEventListener('change', () => {
      $$('.source-option').forEach((el) => el.classList.remove('is-on'));
      label.classList.add('is-on');
    });
    const text = h('div');
    text.appendChild(h('strong', null, title));
    text.appendChild(h('div', null, desc));
    label.appendChild(radio);
    label.appendChild(text);
    options.appendChild(label);
  };
  makeOption('fixture', 'Demo fixture · 12 rows', 'Use this to see a complete verified import.', true);
  makeOption('live', 'Live v1 database', 'Reads ../data/registrations.db. Local copy is currently empty.', false);
  body.appendChild(options);

  const targetLabel = h('label', 'field');
  targetLabel.appendChild(h('span', null, 'Import into event'));
  const target = h('select');
  state.events.forEach((ev) => {
    const option = h('option', null, `${ev.title} (${ev.slug})`);
    option.value = ev.slug;
    if (ev.slug === 'founder-series-01') option.selected = true;
    target.appendChild(option);
  });
  targetLabel.appendChild(target);
  body.appendChild(targetLabel);

  const buttons = h('div', 'view-head__actions');
  buttons.appendChild(actionButton('Dry run', () => runMigration(true), 'btn btn--ghost btn--small'));
  buttons.appendChild(actionButton('Import now →', () => runMigration(false), 'btn btn--small'));
  body.appendChild(buttons);
  body.appendChild(h('p', 'field__hint', 'Import never deletes. Duplicate emails are skipped, ticket codes are preserved, and manage tokens are re-hashed so existing links keep working.'));
  grid.appendChild(left.wrap);

  const right = panel('Import report', h('span', 'micro', 'SHA-256 verified'));
  const reportHolder = h('div', 'report');
  right.body.appendChild(reportHolder);
  grid.appendChild(right.wrap);
  view.appendChild(grid);

  const mapping = panel('Column mapping', h('span', 'micro', 'v1 → v2'));
  mapping.body.classList.add('panel__body--flush');
  const mapWrap = h('div', 'table-wrap');
  const table = h('table', 'mapping');
  table.innerHTML = '<thead><tr><th>v1</th><th>v2</th><th>Rule</th></tr></thead>';
  const tbody = h('tbody');
  mapping.body.appendChild(mapWrap);
  mapWrap.appendChild(table);
  table.appendChild(tbody);
  view.appendChild(mapping.wrap);

  function paintReport(report) {
    reportHolder.innerHTML = '';
    if (!report) {
      reportHolder.appendChild(h('div', 'empty', 'Run a dry run to see the report before importing.'));
      return;
    }
    const gridEl = h('div', 'report__grid');
    [
      ['Rows read', report.rowsRead],
      ['Imported', report.imported],
      ['Already present', report.skippedDuplicates],
      ['Conflicts', report.conflicts.length],
    ].forEach(([label, value]) => {
      const stat = h('div', 'report__stat');
      stat.appendChild(h('b', null, String(value)));
      stat.appendChild(h('span', null, label));
      gridEl.appendChild(stat);
    });
    reportHolder.appendChild(gridEl);
    const detail = h('div');
    detail.appendChild(h('p', 'field__hint', `Source: ${report.source} · ${report.durationMs}ms · checksum ${report.checksum.slice(0, 16)}…`));
    const verified = report.verified || { ticketCodes: 0, manageLinks: 0 };
    detail.appendChild(h('p', 'field__hint', `${report.imported} new · ${report.skippedDuplicates} already present · ${report.preserved.ticketCodes + verified.ticketCodes} ticket codes verified · ${report.preserved.manageLinks + verified.manageLinks} manage links verified · timestamps and statuses intact.`));
    if (!report.imported && report.skippedDuplicates) {
      detail.appendChild(h('p', 'field__hint', 'Idempotent run — every row is already in this event, and the existing tickets and manage links were verified. Nothing was written.'));
    }
    if (report.conflicts.length) {
      detail.appendChild(h('p', 'field__error', `${report.conflicts.length} conflict(s): ${report.conflicts.map((c) => c.reason).join(', ')}`));
    }
    if (report.dryRun) {
      detail.appendChild(h('p', 'field__hint', 'Dry run only — no rows were written.'));
    }
    reportHolder.appendChild(detail);
    if (!tbody.children.length) {
      (report.columns || []).forEach((c) => {
        const tr = h('tr');
        tr.appendChild(h('td', null, c.from));
        tr.appendChild(h('td', null, c.to));
        tr.appendChild(h('td', null, c.note));
        tbody.appendChild(tr);
      });
    }
  }

  async function runMigration(dryRun) {
    const source = options.querySelector('input:checked')?.value || 'fixture';
    const eventId = target.value;
    try {
      const data = await fetchJSON('/api/studio/migrate', {
        method: 'POST',
        body: JSON.stringify({ source, eventId, dryRun }),
      });
      paintReport(data.report);
      toast(dryRun ? 'Dry run complete. Nothing written.' : `Imported ${data.report.imported} guests.`);
      if (!dryRun) {
        state.migration = await fetchJSON('/api/studio/migration');
        await loadEvents();
        await loadEvent(state.slug, false);
      }
    } catch (error) {
      toast(error.message);
    }
  }

  ensureMigration().then((data) => {
    paintReport(data.latest);
    if (!tbody.children.length && data.columns) {
      data.columns.forEach((c) => {
        const tr = h('tr');
        tr.appendChild(h('td', null, c.from));
        tr.appendChild(h('td', null, c.to));
        tr.appendChild(h('td', null, c.note));
        tbody.appendChild(tr);
      });
    }
    const liveDesc = fixture.querySelector('p');
    if (liveDesc) liveDesc.textContent = `12 rows shaped exactly like the production table. Live local database: ${data.legacy.rows} rows at ${data.legacy.path}.`;
  }).catch(() => {
    reportHolder.appendChild(h('div', 'empty', 'Migration source unavailable.'));
  });
}

/* --------------------------------------------------------------- settings */

const DEFAULT_STORY_TITLE = 'A room, not a stage.';

function defaultBeatsFor(ev) {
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

function renderSettings() {
  const e = state.event;
  const locked = e.state === 'past';
  view.appendChild(headBlock(
    'Settings',
    locked ? 'Past event — locked.' : 'The room, editable.',
    locked ? 'This event has finished. Its details are locked; you can still edit the recap in Ada recap.' : 'Change the page, the capacity or the registration window. Changes are live the moment you save.',
  ));

  const grid = h('div', 'settings-grid');
  const formPanel = panel('Event details', h('span', 'micro', e.slug));
  const form = h('form', 'settings-form');
  const fields = [
    ['Title', 'text', 'title', e.title, 'full'],
    ['Subtitle', 'text', 'subtitle', e.subtitle || '', 'full'],
    ['Description', 'textarea', 'description', e.description || '', 'full'],
    ['External link (optional — card and page point here; RSVP here is closed)', 'text', 'external_url', e.externalUrl || '', 'full'],
    ['Cover image URL (optional — shown on the hub card)', 'text', 'cover_url', e.coverUrl || '', 'full'],
    ['Hero line', 'text', 'hero_line', e.heroLine || '', 'full'],
    ['Room', 'text', 'venue', e.venue || '', 'half'],
    ['City', 'text', 'city', e.city || '', 'half'],
    ['Capacity', 'number', 'capacity', e.capacity, 'half'],
    ['Starts', 'datetime-local', 'starts_at', toLocalInput(e.startsAt, e.timezone), 'half'],
    ['Ends', 'datetime-local', 'ends_at', toLocalInput(e.endsAt, e.timezone), 'half'],
    ['Theme', 'select', 'theme', e.theme, 'half', ['ink', 'paper', 'cobalt', 'acid']],
    ['RSVP opens', 'datetime-local', 'rsvp_open_at', toLocalInput(e.rsvpOpenAt, e.timezone), 'half'],
    ['RSVP closes', 'datetime-local', 'rsvp_close_at', toLocalInput(e.rsvpCloseAt, e.timezone), 'half'],
    ['Status', 'select', 'status', e.status, 'half', ['draft', 'published', 'archived']],
    ['Visibility', 'select', 'is_private', e.isPrivate ? '1' : '0', 'half', ['0', '1']],
    ['Kind of event', 'select', 'is_sample', e.isSample ? '1' : '0', 'half', ['0', '1']],
  ];
  const inputs = {};
  fields.forEach(([label, type, name, value, span, options]) => {
    const field = h('label', 'field');
    field.appendChild(h('span', null, label));
    let input;
    if (type === 'textarea') {
      input = h('textarea');
      input.rows = 3;
    } else if (type === 'select') {
      input = h('select');
      options.forEach((opt) => {
        let label = opt;
        if (name === 'is_private') label = opt === '1' ? 'Class only (private)' : 'Public on the class hub';
        if (name === 'is_sample') label = opt === '1' ? 'Sample event — demo guests, excluded from stats' : 'Real event';
        const o = h('option', null, label);
        o.value = opt;
        if (String(opt) === String(value)) o.selected = true;
        input.appendChild(o);
      });
    } else {
      input = h('input');
      input.type = type;
      if (value !== null && value !== undefined) input.value = value;
    }
    input.name = name;
    if (type === 'number') { input.min = '1'; input.max = '5000'; }
    if (span === 'full') field.style.gridColumn = '1 / -1';
    field.appendChild(input);
    form.appendChild(field);
    inputs[name] = input;
    if (locked) input.disabled = true;
  });

  // "The evening" section on the event page: a heading and three beats.
  const effectiveBeats = Array.isArray(e.storyBeats) && e.storyBeats.length ? e.storyBeats : defaultBeatsFor(e);
  const storyTitleField = h('label', 'field');
  storyTitleField.style.gridColumn = '1 / -1';
  storyTitleField.appendChild(h('span', null, 'Evening section heading (left side of the event page)'));
  const storyTitleInput = h('input');
  storyTitleInput.type = 'text';
  storyTitleInput.name = 'story_title';
  storyTitleInput.maxLength = 140;
  storyTitleInput.placeholder = DEFAULT_STORY_TITLE;
  storyTitleInput.value = e.storyTitle || '';
  if (locked) storyTitleInput.disabled = true;
  storyTitleField.appendChild(storyTitleInput);
  form.appendChild(storyTitleField);

  const beatsHead = h('div');
  beatsHead.style.gridColumn = '1 / -1';
  beatsHead.style.marginTop = '6px';
  beatsHead.appendChild(h('p', 'micro', 'The evening beats — three short lines under the heading'));
  form.appendChild(beatsHead);

  const beatInputs = [];
  for (let i = 0; i < 3; i += 1) {
    const beat = effectiveBeats[i] || { title: '', body: '' };
    const row = h('div');
    row.style.gridColumn = '1 / -1';
    row.style.display = 'grid';
    row.style.gap = '8px';
    const titleField = h('label', 'field');
    titleField.appendChild(h('span', null, `Beat 0${i + 1} title`));
    const titleInput = h('input');
    titleInput.type = 'text';
    titleInput.maxLength = 120;
    titleInput.value = beat.title || '';
    if (locked) titleInput.disabled = true;
    titleField.appendChild(titleInput);
    row.appendChild(titleField);
    const bodyField = h('label', 'field');
    bodyField.appendChild(h('span', null, `Beat 0${i + 1} text`));
    const bodyInput = h('textarea');
    bodyInput.rows = 2;
    bodyInput.maxLength = 400;
    bodyInput.value = beat.body || '';
    if (locked) bodyInput.disabled = true;
    bodyField.appendChild(bodyInput);
    row.appendChild(bodyField);
    form.appendChild(row);
    beatInputs.push({ title: titleInput, body: bodyInput });
  }

  const adaRow = h('div');
  adaRow.style.gridColumn = '1 / -1';
  adaRow.style.display = 'flex';
  adaRow.style.alignItems = 'center';
  adaRow.style.gap = '10px';
  adaRow.style.flexWrap = 'wrap';
  const adaBtn = actionButton('Draft with Ada ✨', async () => {
    adaBtn.disabled = true;
    const idle = adaBtn.textContent;
    adaBtn.textContent = 'Ada is thinking…';
    try {
      const notes = inputs.description ? inputs.description.value.trim() : '';
      const data = await fetchJSON('/api/ai/evening', {
        method: 'POST',
        body: JSON.stringify({ eventId: e.id, notes }),
      });
      if (data.story) {
        storyTitleInput.value = data.story.heading || '';
        (data.story.beats || []).slice(0, 3).forEach((beat, i) => {
          if (!beatInputs[i]) return;
          beatInputs[i].title.value = beat.title || '';
          beatInputs[i].body.value = beat.body || '';
        });
        toast(`Draft ready (${data.meta && data.meta.mode === 'live' ? 'live model' : 'simulated Ada'}). Review it, then Save changes.`, 4200);
      }
    } catch (err) {
      toast(err.message);
    } finally {
      adaBtn.disabled = locked;
      adaBtn.textContent = idle;
    }
  });
  if (locked) adaBtn.disabled = true;
  adaRow.appendChild(adaBtn);
  adaRow.appendChild(h('span', 'micro', 'Optional — fills the heading and beats above. Review, then Save changes.'));
  form.appendChild(adaRow);

  const error = h('p', 'field__error');
  form.appendChild(error);
  const save = h('button', 'btn btn--small', locked ? 'Locked — past event' : 'Save changes');
  save.type = 'submit';
  if (locked) save.disabled = true;
  form.appendChild(save);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (locked) return;
    error.textContent = '';
    save.disabled = true;
    try {
      const payload = {};
      Object.entries(inputs).forEach(([name, input]) => {
        let value = input.value;
        if (name === 'capacity') value = Number(value);
        if (name === 'is_private' || name === 'is_sample') value = value === '1' ? 1 : 0;
        if (name === 'rsvp_open_at' || name === 'rsvp_close_at' || name === 'starts_at' || name === 'ends_at') {
          value = value ? new Date(value).toISOString() : null;
        }
        payload[name] = value;
      });
      payload.story_title = storyTitleInput.value.trim();
      payload.storyBeats = beatInputs
        .map(({ title, body }) => ({ title: title.value.trim(), body: body.value.trim() }))
        .filter((beat) => beat.title || beat.body);
      await fetchJSON(`/api/studio/events/${e.slug}`, { method: 'PATCH', body: JSON.stringify(payload) });
      toast('Event updated.');
      await loadEvents();
      await loadEvent(e.slug);
    } catch (err) {
      error.textContent = err.message;
    } finally {
      save.disabled = false;
    }
  });
  formPanel.body.appendChild(form);
  grid.appendChild(formPanel.wrap);

  const side = h('div');
  const links = panel('Public links', h('span', 'micro', 'share these'));
  const linkRows = [
    ['Event page', `${location.origin}/e/${e.slug}`],
    ['Recap', `${location.origin}/e/${e.slug}/recap`],
    ['Door / check-in', `${location.origin}/studio?view=door&event=${e.slug}`],
  ];
  linkRows.forEach(([label, url]) => {
    const row = h('div', 'big-ticket__row');
    row.appendChild(h('span', 'micro', label));
    const btn = h('button', 'row-btn', 'Copy');
    btn.type = 'button';
    btn.addEventListener('click', () => copyText(url));
    row.appendChild(btn);
    links.body.appendChild(row);
  });
  side.appendChild(links.wrap);

  // Workspace-level Ada AI provider settings (organizer only, key write-only).
  const aiPanel = panel('Ada AI', h('span', 'micro', 'recap + evening drafts'));
  aiPanel.wrap.id = 'ada-ai';
  const aiStatus = h('p', 'micro', 'Checking AI settings…');
  aiStatus.style.marginBottom = '4px';
  aiPanel.body.appendChild(aiStatus);
  const aiField = (label, input) => {
    const wrap = h('label', 'field');
    wrap.style.marginTop = '10px';
    wrap.appendChild(h('span', null, label));
    wrap.appendChild(input);
    return wrap;
  };
  const aiEndpoint = h('input');
  aiEndpoint.type = 'url';
  aiEndpoint.placeholder = 'https://api.openai.com/v1/chat/completions';
  aiEndpoint.autocomplete = 'off';
  const aiModelInput = h('input');
  aiModelInput.type = 'text';
  aiModelInput.placeholder = 'gpt-5-mini';
  aiModelInput.autocomplete = 'off';
  const aiKeyInput = h('input');
  aiKeyInput.type = 'password';
  aiKeyInput.placeholder = 'sk-… (leave blank to keep the saved key)';
  aiKeyInput.autocomplete = 'new-password';
  aiPanel.body.appendChild(aiField('Endpoint URL (OpenAI-compatible, https)', aiEndpoint));
  aiPanel.body.appendChild(aiField('Model', aiModelInput));
  aiPanel.body.appendChild(aiField('API key', aiKeyInput));
  aiPanel.body.appendChild(h('p', 'micro', 'The key is stored server-side in the class database and never shown again. The endpoint must accept OpenAI-style chat completions and JSON output. Without a key, Ada stays in free simulated mode.'));
  const aiActions = h('div');
  aiActions.style.display = 'flex';
  aiActions.style.gap = '8px';
  aiActions.style.flexWrap = 'wrap';
  aiActions.style.marginTop = '10px';
  const clearAiKey = actionButton('Remove key', async () => {
    if (!confirm('Remove the saved API key? Ada will return to simulated mode.')) return;
    clearAiKey.disabled = true;
    try {
      const data = await fetchJSON('/api/studio/ai', { method: 'POST', body: JSON.stringify({ clearApiKey: true }) });
      paintAiSettings(data.ai);
      toast('API key removed. Ada is back in simulated mode.');
    } catch (err) { toast(err.message); } finally { clearAiKey.disabled = false; }
  });
  const saveAi = actionButton('Save AI settings', async () => {
    saveAi.disabled = true;
    try {
      const payload = { endpoint: aiEndpoint.value.trim(), model: aiModelInput.value.trim() };
      if (aiKeyInput.value.trim()) payload.apiKey = aiKeyInput.value.trim();
      const data = await fetchJSON('/api/studio/ai', { method: 'POST', body: JSON.stringify(payload) });
      paintAiSettings(data.ai);
      toast(data.ai.configured ? 'Ada is live — drafts will use the connected model.' : 'Saved. Ada is still simulated until an API key is added.');
    } catch (err) { toast(err.message); } finally { saveAi.disabled = false; }
  });
  aiActions.appendChild(saveAi);
  aiActions.appendChild(clearAiKey);
  aiPanel.body.appendChild(aiActions);
  side.insertBefore(aiPanel.wrap, links.wrap);

  function paintAiSettings(ai) {
    aiStatus.textContent = ai.configured
      ? `Live — ${ai.model} @ ${ai.endpointHost}${ai.source === 'env' ? ' (server env)' : ''}`
      : 'Simulated — no API key saved yet. Add one below to switch Ada to a live model.';
    aiStatus.style.color = ai.configured ? 'var(--ok)' : 'var(--muted)';
    aiEndpoint.value = ai.endpoint || '';
    aiModelInput.value = ai.model || '';
    aiKeyInput.value = '';
    clearAiKey.hidden = !(ai.configured && ai.source === 'settings');
  }
  fetchJSON('/api/studio/ai').then((data) => paintAiSettings(data.ai)).catch(() => {
    aiStatus.textContent = 'Could not load AI settings.';
  });

  const handover = panel('Handover package', h('span', 'micro', 'pass it on'));
  handover.body.appendChild(h('p', null, 'The app, the organizer manual and the deployment guide — exactly the version this site runs — in one zip. Use it to redeploy somewhere else, or to hand the class tool to the next committee. Guest data is never included.'));
  handover.body.appendChild(actionButton('Download package (.zip) ↓', downloadHandover));
  side.appendChild(handover.wrap);

  const danger = panel('Danger zone', h('span', 'micro', 'careful'));
  danger.wrap.classList.add('danger-zone');
  danger.body.appendChild(h('p', null, 'Archiving hides the event from public lists but keeps guest records and the recap. Deleting is permanent: the event, its guests, tickets, recap and activity are removed. Export the guest CSV first.'));
  if (!locked) {
    danger.body.appendChild(actionButton('Archive event', async () => {
      if (!confirm('Archive this event? The public page will stop appearing in listings.')) return;
      try {
        await fetchJSON(`/api/studio/events/${e.slug}`, { method: 'PATCH', body: JSON.stringify({ status: 'archived' }) });
        toast('Event archived.');
        await loadEvents();
        await loadEvent(e.slug);
      } catch (err) { toast(err.message); }
    }));
  }
  danger.body.appendChild(actionButton('Delete event permanently', async () => {
    if (!confirm(`Delete "${e.title}" permanently? Its guests, tickets, recap and activity will be removed. This cannot be undone.`)) return;
    try {
      await fetchJSON(`/api/studio/events/${e.slug}`, { method: 'DELETE' });
      toast('Event deleted.');
      state.slug = '';
      await loadEvents();
      if (state.slug) await loadEvent(state.slug);
      else render();
    } catch (err) { toast(err.message); }
  }));
  side.appendChild(danger.wrap);
  grid.appendChild(side);
  view.appendChild(grid);
}

/* --------------------------------------------------------------- new event */

function openEventModal() {
  const modal = $('#event-modal');
  const now = new Date();
  const start = new Date(now.getTime() + 30 * 864e5);
  start.setHours(18, 30, 0, 0);
  const end = new Date(start.getTime() + 2.5 * 36e5);
  const toInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (!$('#ne-start').value) {
    $('#ne-start').value = toInput(start);
    $('#ne-end').value = toInput(end);
  }
  $('#ne-error').textContent = '';
  $('#ne-private').checked = false;
  modal.showModal();
  setTimeout(() => $('#ne-title').focus(), 50);
}

$('#new-event-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const error = $('#ne-error');
  error.textContent = '';
  const button = $('#ne-submit');
  button.disabled = true;
  const get = (id) => document.getElementById(id).value.trim();
  const payload = {
    title: get('ne-title'),
    subtitle: get('ne-subtitle'),
    description: get('ne-description'),
    kind: get('ne-kind'),
    capacity: Number(get('ne-capacity')),
    startsAt: new Date(get('ne-start')).toISOString(),
    endsAt: new Date(get('ne-end')).toISOString(),
    venue: get('ne-venue'),
    city: get('ne-city'),
    speakerName: get('ne-speaker'),
    speakerRole: get('ne-role'),
    theme: get('ne-theme'),
    rsvpMode: get('ne-mode'),
    heroLine: get('ne-hero'),
    isPrivate: document.getElementById('ne-private').checked,
    status: 'published',
  };
  try {
    const data = await fetchJSON('/api/studio/events', { method: 'POST', body: JSON.stringify(payload) });
    $('#event-modal').close();
    toast(`“${data.event.title}” is live.`);
    await loadEvents();
    await loadEvent(data.event.slug);
    navigate('overview');
  } catch (err) {
    error.textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

/* ------------------------------------------------------------------ router */

function navigate(next) {
  state.view = next;
  updateUrl();
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

$$('.side-nav a, .studio-mobile-nav a').forEach((a) => {
  a.addEventListener('click', (ev) => {
    ev.preventDefault();
    navigate(a.dataset.view);
  });
});

$('#event-select').addEventListener('change', async (ev) => {
  try {
    await loadEvent(ev.target.value);
    navigate('overview');
  } catch (error) {
    toast(error.message);
  }
});

$('#new-event').addEventListener('click', openEventModal);
document.querySelectorAll('#event-modal [data-close]').forEach((btn) => {
  btn.addEventListener('click', () => $('#event-modal').close());
});

async function downloadHandover() {
  try {
    // Fetched rather than linked so an expired session shows a message
    // instead of saving a JSON error as a .zip.
    const res = await fetch('/api/studio/handover.zip');
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error((data && data.message) || `The package could not be built (${res.status}).`);
    }
    const disposition = res.headers.get('content-disposition') || '';
    const name = (disposition.match(/filename="([^"]+)"/) || [])[1] || 'assembly-gmba2026-handover.zip';
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    toast('Handover package downloaded.');
  } catch (err) {
    toast(err.message || 'The package could not be downloaded.');
  }
}

/* --------------------------------------------------------------- gate */

function showGate() {
  $('#studio-app').hidden = true;
  $('#studio-gate').hidden = false;
  setTimeout(() => $('#gate-passcode').focus(), 60);
}

function showApp() {
  $('#studio-gate').hidden = true;
  $('#studio-app').hidden = false;
}

$('#gate-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#gate-passcode');
  const error = $('#gate-error');
  const card = $('.gate-card');
  const button = $('#gate-submit');
  error.textContent = '';
  button.disabled = true;
  try {
    await fetchJSON('/api/studio/login', {
      method: 'POST',
      body: JSON.stringify({ passcode: input.value.trim() }),
    });
    input.value = '';
    await startStudio();
  } catch (err) {
    error.textContent = err.message || 'That passcode is not right.';
    input.select();
    card.classList.remove('is-shaking');
    void card.offsetWidth;
    card.classList.add('is-shaking');
  } finally {
    button.disabled = false;
  }
});

async function logout() {
  try { await fetchJSON('/api/studio/logout', { method: 'POST' }); } catch { /* ignore */ }
  state.events = [];
  state.event = null;
  view.innerHTML = '';
  showGate();
  toast('Logged out.');
}
$('#studio-logout').addEventListener('click', logout);
$('#studio-logout-mobile').addEventListener('click', logout);
$('#studio-handover').addEventListener('click', downloadHandover);

async function startStudio() {
  showApp();
  try {
    const session = await fetchJSON('/api/studio/session');
    const warn = $('#passcode-warning');
    if (warn) warn.hidden = !session.passcodeIsDefault;
    await loadEvents();
    await loadEvent(state.slug);
    setActiveNav();
  } catch (error) {
    view.innerHTML = `<div class="empty"><strong>Studio could not load.</strong>${error.message}</div>`;
  }
}

(async function boot() {
  try {
    const session = await fetchJSON('/api/studio/session');
    if (!session.organizer) { showGate(); return; }
    await startStudio();
  } catch (error) {
    view.innerHTML = `<div class="empty"><strong>Studio could not load.</strong>${error.message}</div>`;
  }
}());
