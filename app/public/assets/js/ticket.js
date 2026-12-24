const {
  $, fetchJSON, renderQR, toast, downloadIcs, formatDate, formatTimeRange, copyText,
} = window.UI;

const token = location.pathname.split('/').filter(Boolean)[1];
let guest = null;
let event = null;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statusChip() {
  if (guest.status === 'waitlisted') return ['Waitlisted', 'chip--warn', 'On the list.'];
  if (guest.status === 'canceled') return ['Released', 'chip--muted', 'Seat released.'];
  return ['Confirmed', 'chip--ok', "You're in."];
}

function render() {
  const [label, chipClass, title] = statusChip();
  const root = $('#ticket-root');
  root.innerHTML = '';

  const head = el('div', 'ticket-head');
  head.appendChild(el('p', 'eyebrow', 'Your seat'));
  head.appendChild(el('h1', null, title));
  head.appendChild(el('p', null, guest.status === 'waitlisted'
    ? 'You will be moved in automatically if a seat opens. Keep this link.'
    : guest.status === 'canceled'
      ? 'This seat is no longer held. You can take it back while a chair is free.'
      : 'Keep this link private. It is your ticket and your only way to manage the seat.'));
  root.appendChild(head);

  const ticket = el('div', 'big-ticket');
  const top = el('div', 'big-ticket__top');
  const statusRow = el('div', 'big-ticket__status');
  statusRow.appendChild(el('span', `chip ${chipClass}`, label));
  statusRow.appendChild(el('span', 'big-ticket__event', guest.ticketCode));
  top.appendChild(statusRow);
  top.appendChild(el('p', 'big-ticket__event', `${event.edition || ''} · ${event.series || ''}`));
  top.appendChild(el('h2', 'big-ticket__title', event.title));
  top.appendChild(el('p', 'big-ticket__sub', `${formatDate(event.startsAt, event)} · ${formatTimeRange(event.startsAt, event.endsAt, event)}`));

  const grid = el('div', 'big-ticket__grid');
  const qr = el('div', 'big-ticket__qr');
  grid.appendChild(qr);
  const info = el('div', 'big-ticket__info');
  const rows = [
    ['Guest', guest.name],
    ['Room', event.venue || 'TBA'],
    ['Date', formatDate(event.startsAt, event)],
    ['Status', label],
  ];
  rows.forEach(([k, v]) => {
    const row = el('div', 'big-ticket__row');
    row.appendChild(el('span', 'micro', k));
    row.appendChild(el('b', null, v));
    info.appendChild(row);
  });
  grid.appendChild(info);
  top.appendChild(grid);
  ticket.appendChild(top);
  ticket.appendChild(el('div', 'big-ticket__perf'));

  const bottom = el('div', 'big-ticket__bottom');
  bottom.appendChild(el('p', 'micro', guest.status === 'confirmed'
    ? 'Show this code at the door. One seat, one person.'
    : guest.status === 'waitlisted'
      ? 'No seat is held yet. We will email you the moment one opens.'
      : 'Released. The link still works while the room is open.'));
  ticket.appendChild(bottom);
  root.appendChild(ticket);

  const actions = el('div', 'ticket-actions');
  if (guest.status === 'confirmed') {
    const calendar = el('button', 'btn btn--small btn--ghost', 'Add to calendar');
    calendar.type = 'button';
    calendar.addEventListener('click', () => downloadIcs(event));
    actions.appendChild(calendar);
    const copy = el('button', 'btn btn--small btn--ghost', 'Copy this link');
    copy.type = 'button';
    copy.addEventListener('click', () => copyText(location.href));
    actions.appendChild(copy);
    if (event.state !== 'past' && event.state !== 'closed') {
      const cancel = el('button', 'btn btn--small btn--ghost', 'Release my seat');
      cancel.type = 'button';
      cancel.addEventListener('click', () => $('#cancel-dialog').showModal());
      actions.appendChild(cancel);
    }
  }
  if (guest.status === 'canceled' && ['open', 'full'].includes(event.state)) {
    const restore = el('button', 'btn btn--small', 'Take the seat back');
    restore.type = 'button';
    restore.addEventListener('click', restoreSeat);
    actions.appendChild(restore);
  }
  if (guest.status === 'waitlisted') {
    const leave = el('button', 'btn btn--small btn--ghost', 'Leave the waitlist');
    leave.type = 'button';
    leave.addEventListener('click', () => $('#cancel-dialog').showModal());
    actions.appendChild(leave);
  }
  root.appendChild(actions);

  const note = el('p', 'ticket-note');
  note.textContent = 'Private link · anyone with it can manage this seat. Add the event to your calendar, and come 15 minutes early.';
  root.appendChild(note);

  renderQR(qr, `${location.origin}/t/${token}`, 6);
  $('#event-link').href = `/e/${event.slug}`;
  document.title = `${guest.status === 'confirmed' ? 'Your ticket' : 'Your RSVP'} — ${event.title}`;
  document.body.dataset.theme = event.theme || 'ink';
}

async function load() {
  const data = await fetchJSON(`/api/guest?token=${encodeURIComponent(token)}`);
  guest = data.guest;
  event = data.event;
  render();
}

async function cancelSeat() {
  const dialog = $('#cancel-dialog');
  dialog.close();
  try {
    const data = await fetchJSON('/api/guest/cancel', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
    guest = data.guest;
    event = data.event;
    render();
    toast(data.promoted ? `Seat released. ${data.promoted.name} moved off the waitlist.` : 'Seat released.');
  } catch (error) {
    toast(error.message);
  }
}

async function restoreSeat() {
  try {
    const data = await fetchJSON('/api/guest/restore', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
    guest = data.guest;
    event = data.event;
    render();
    toast('Your seat is back.');
  } catch (error) {
    toast(error.message);
  }
}

$('#confirm-cancel').addEventListener('click', cancelSeat);
document.querySelectorAll('[data-close]').forEach((btn) => {
  btn.addEventListener('click', () => $('#cancel-dialog').close());
});

load().catch((error) => {
  $('#ticket-root').innerHTML = `<div class="ticket-head"><p class="eyebrow">Not found</p><h1>This ticket is not valid.</h1><p>${error.message} Check the link from your confirmation, or <a href="/" style="color:var(--gold)">start again</a>.</p></div>`;
});
