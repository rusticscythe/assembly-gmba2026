/* global qrcode */
(function () {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

  async function fetchJSON(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'content-type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    if (!res.ok) {
      const error = new Error((data && data.message) || `Request failed (${res.status})`);
      error.status = res.status;
      error.code = data && data.error;
      error.data = data;
      throw error;
    }
    return data;
  }

  let toastTimer;
  function toast(message, ms = 3200) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('is-on'), ms);
  }

  function tz(event) {
    return (event && event.timezone) || 'Asia/Shanghai';
  }

  function formatDate(iso, event, opts = {}) {
    if (!iso) return '';
    const date = new Date(iso);
    return new Intl.DateTimeFormat('en-GB', {
      weekday: opts.weekday === false ? undefined : 'short',
      day: '2-digit',
      month: opts.month || 'short',
      year: opts.year === false ? undefined : 'numeric',
      timeZone: tz(event),
    }).format(date);
  }

  function formatTime(iso, event) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: tz(event),
    }).format(new Date(iso));
  }

  function formatTimeRange(startIso, endIso, event) {
    return `${formatTime(startIso, event)}–${formatTime(endIso, event)}`;
  }

  function formatDateTime(iso, event) {
    return `${formatDate(iso, event)} · ${formatTime(iso, event)}`;
  }

  function daysUntil(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    return Math.ceil(ms / 86400000);
  }

  function money(value, digits = 2) {
    return `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  }

  function renderQR(el, text, size = 4) {
    if (!el || typeof qrcode === 'undefined') return;
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const svg = qr.createSvgTag({ cellSize: size, margin: 0, scalable: true })
        .replace(/fill="black"/g, 'fill="currentColor"')
        .replace(/stroke="black"/g, 'stroke="currentColor"');
      el.innerHTML = svg;
    } catch (error) {
      el.textContent = '';
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied to clipboard');
      return true;
    } catch {
      const input = document.createElement('textarea');
      input.value = text;
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      try {
        document.execCommand('copy');
        toast('Copied to clipboard');
        return true;
      } catch {
        toast('Select and copy the link manually');
        return false;
      } finally {
        input.remove();
      }
    }
  }

  function icsDate(iso) {
    return new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  }

  function downloadIcs(event) {
    const stamp = icsDate(new Date().toISOString());
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Assembly//Event//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      `UID:${event.id || event.slug}@assembly.demo`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(event.startsAt)}`,
      `DTEND:${icsDate(event.endsAt)}`,
      `SUMMARY:${(event.title || '').replace(/\n/g, ' ')}`,
      `DESCRIPTION:${(event.description || '').replace(/\n/g, ' ').slice(0, 300)}`,
      `LOCATION:${[event.venue, event.city].filter(Boolean).join(', ')}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ];
    const blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${event.slug || 'event'}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Calendar file downloaded');
  }

  function observeReveals() {
    const items = $$('.reveal');
    if (!items.length) return;
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
    items.forEach((el, i) => {
      el.style.setProperty('--delay', `${(i % 4) * 90}ms`);
      io.observe(el);
    });
  }

  function setupNav() {
    const nav = $('#nav');
    if (!nav) return;
    const onScroll = () => nav.classList.toggle('is-scrolled', window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  function setupCursorGlow() {
    const glow = $('#cursor-glow');
    if (!glow || !window.matchMedia('(pointer: fine)').matches) return;
    let x = window.innerWidth / 2;
    let y = window.innerHeight / 2;
    let tx = x;
    let ty = y;
    window.addEventListener('pointermove', (e) => { tx = e.clientX; ty = e.clientY; }, { passive: true });
    const loop = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      glow.style.transform = `translate(${x}px, ${y}px)`;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  function statusLabel(state) {
    return ({
      open: 'Registration open',
      upcoming: 'Opens soon',
      full: 'Waitlist only',
      closed: 'Registration closed',
      past: 'Event finished',
      archived: 'Archived',
      draft: 'Draft',
    })[state] || state;
  }

  function seatDots(total, filled, max = 60) {
    const shown = Math.min(total, max);
    const ratio = total > 0 ? filled / total : 0;
    let html = '';
    for (let i = 0; i < shown; i += 1) {
      html += `<i class="${i < Math.round(ratio * shown) ? 'is-filled' : ''}"></i>`;
    }
    return html;
  }

  window.UI = {
    $, $$, fetchJSON, toast, formatDate, formatTime, formatTimeRange, formatDateTime,
    daysUntil, money, renderQR, copyText, downloadIcs, observeReveals, setupNav,
    setupCursorGlow, statusLabel, seatDots, tz,
  };
}());
