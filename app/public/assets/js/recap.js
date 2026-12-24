const {
  $, $$, fetchJSON, formatDate, formatTimeRange,
} = window.UI;

const segments = location.pathname.split('/').filter(Boolean);
const slug = segments[1];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function stampFor(iso, event) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    day: '2-digit', month: '2-digit', year: '2-digit', timeZone: event.timezone || 'Asia/Shanghai',
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((p) => p.type === type)?.value || '';
  return `${get('day')} · ${get('month')} · ${get('year')}`;
}

function renderHeadline(text) {
  const h1 = $('#recap-headline');
  const words = String(text || 'That was the table.').trim().split(/\s+/);
  h1.innerHTML = '';
  if (words.length <= 3) {
    const em = document.createElement('em');
    em.textContent = words.pop();
    h1.append(document.createTextNode(`${words.join(' ')} `), em);
    return;
  }
  const tail = words.splice(-2);
  h1.append(document.createTextNode(words.join(' ') + ' '));
  h1.appendChild(document.createElement('br'));
  h1.append(document.createTextNode(tail[0] + ' '));
  const em = document.createElement('em');
  em.textContent = tail[1];
  h1.appendChild(em);
}

function render({ event, recap }) {
  document.body.dataset.theme = event.theme || 'ink';
  document.title = `${recap.headline} — ${event.title} — Assembly`;

  $('#series-label').textContent = (event.series || "FOUNDER'S TABLE").toUpperCase();
  $('#recap-edition').textContent = `${event.edition || ''} · THE RECAP`;
  renderHeadline(recap.headline);
  $('#recap-dek').textContent = recap.dek || '';
  $('#recap-date').textContent = formatDate(event.startsAt, event);
  $('#recap-venue').textContent = event.venue || 'TBA';
  $('#recap-count').textContent = `${event.counts.confirmed} seats`;
  $('#recap-byline').textContent = `Drafted by ${recap.model || 'Ada'} · edited by the host`;

  const cover = recap.photos?.[0] || { src: event.coverUrl, caption: event.heroLine };
  if (cover?.src) {
    $('#recap-cover-img').src = cover.src;
    $('#recap-cover-img').alt = cover.alt || cover.caption || event.title;
    $('#hero-bg').style.setProperty('--cover', `url("${cover.src}")`);
  }
  $('#recap-cover-caption').textContent = cover?.caption || 'The room, after.';
  $('#recap-stamp').textContent = stampFor(event.startsAt, event);

  const glyphs = ['✦', '✧', '✦'];
  const keywordGrid = $('#keyword-grid');
  keywordGrid.innerHTML = '';
  (recap.keywords || []).forEach((keyword, i) => {
    const card = el('article', 'keyword-card');
    const head = el('div', 'keyword-card__num');
    head.textContent = `${String(i + 1).padStart(2, '0')} ${glyphs[i % glyphs.length]}`;
    card.appendChild(head);
    card.appendChild(el('h3', null, keyword.word));
    card.appendChild(el('p', null, keyword.note));
    keywordGrid.appendChild(card);
  });

  $('#recap-summary').textContent = recap.summary || '';
  $('#summary-model').textContent = `${recap.model || 'Ada'} · ${(recap.tokensIn || 0).toLocaleString()} in / ${(recap.tokensOut || 0).toLocaleString()} out · $${(recap.costUsd || 0).toFixed(4)} per draft. Edited by the host before publishing.`;

  const quoteGrid = $('#quote-grid');
  quoteGrid.innerHTML = '';
  (recap.quotes || []).forEach((quote) => {
    const card = el('figure', 'quote-card');
    const block = el('blockquote');
    block.textContent = `“${quote.text}”`;
    card.appendChild(block);
    const cap = el('figcaption');
    cap.textContent = quote.name;
    card.appendChild(cap);
    quoteGrid.appendChild(card);
  });

  const list = $('#takeaway-list');
  list.innerHTML = '';
  (recap.takeaways || []).forEach((item, i) => {
    const li = document.createElement('li');
    li.appendChild(el('span', 'num', String(i + 1).padStart(2, '0')));
    const body = el('div');
    body.appendChild(el('h3', null, item.title));
    body.appendChild(el('p', null, item.body));
    li.appendChild(body);
    list.appendChild(li);
  });

  const gallery = $('#gallery-grid');
  gallery.innerHTML = '';
  (recap.photos || []).forEach((photo, i) => {
    const button = el('button', 'gallery-item');
    button.type = 'button';
    button.setAttribute('aria-label', `Open photo: ${photo.caption || ''}`);
    const img = new Image();
    img.src = photo.src;
    img.alt = photo.alt || photo.caption || `Photo ${i + 1}`;
    img.loading = 'lazy';
    button.appendChild(img);
    button.appendChild(el('span', null, photo.caption || ''));
    button.addEventListener('click', () => openLightbox(photo));
    gallery.appendChild(button);
  });

  $('#event-link').href = `/e/${event.slug}`;
  $('#back-event').href = `/e/${event.slug}`;
  const published = recap.publishedAt ? formatDate(recap.publishedAt, event) : formatDate(event.startsAt, event);
  $('#recap-footer-note').textContent = `Recap published ${published} · drafted with ${recap.model || 'Ada'}, edited by the host`;

  if (window.Starfield) window.Starfield.init($('#hero-stars'), { count: 80 });

  fetchJSON('/api/events').then((data) => {
    const next = data.events.find((e) => e.slug !== event.slug && ['open', 'upcoming'].includes(e.state));
    if (!next) return;
    const link = $('#next-event');
    link.href = `/e/${next.slug}`;
    link.innerHTML = `Take a seat at ${next.title} <span class="arrow">→</span>`;
  }).catch(() => {});
}

function openLightbox(photo) {
  const dialog = $('#lightbox');
  $('#lightbox-img').src = photo.src;
  $('#lightbox-img').alt = photo.alt || photo.caption || '';
  $('#lightbox-caption').textContent = photo.caption || '';
  dialog.showModal();
}

$('#lightbox-close').addEventListener('click', () => $('#lightbox').close());
$('#lightbox').addEventListener('click', (e) => {
  if (e.target === $('#lightbox')) $('#lightbox').close();
});

fetchJSON(`/api/events/${slug}/recap`)
  .then(render)
  .catch((error) => {
    $('#main').innerHTML = `<div class="container" style="padding:160px 0"><p class="eyebrow">No recap</p><h1 class="display">The page is still blank.</h1><p class="lede">${error.message} <a href="/e/${slug}" style="color:var(--gold)">Back to the event</a></p></div>`;
  });
