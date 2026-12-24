'use strict';

(function () {
  const els = {};
  const state = {
    data: null,
    clockOffset: 0,
    countdownTimer: null,
    refreshTimer: null,
    pollTimer: null,
    target: 0,
    submitted: false,
    manageLink: '',
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    [
      'header-seats', 'header-seat-text', 'event-date', 'event-time', 'event-venue',
      'event-city', 'event-seats', 'hero-note', 'rsvp-status-pill', 'seats-claimed',
      'seat-meter', 'rsvp-loading', 'rsvp-state', 'rsvp-heading', 'rsvp-description',
      'countdown-block', 'countdown-label', 'countdown', 'state-actions', 'rsvp-form',
      'rsvp-name', 'rsvp-email', 'rsvp-name-error', 'rsvp-email-error', 'rsvp-form-error',
      'rsvp-submit', 'confirmation', 'confirmation-title', 'confirmation-name',
      'confirmation-code', 'confirmation-manage', 'copy-manage-link',
      'lineup-title', 'lineup-lede', 'guest-marcelo', 'mystery-04',
      'marcelo-photo', 'marcelo-name', 'marcelo-role', 'marcelo-bio', 'marcelo-tags',
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });

    els['rsvp-submit'].dataset.idle = 'Reserve my seat';
    els['rsvp-form'].addEventListener('submit', onSubmit);
    els['copy-manage-link'].addEventListener('click', onCopyManageLink);
    els['rsvp-name'].addEventListener('input', () => clearError('name'));
    els['rsvp-email'].addEventListener('input', () => clearError('email'));

    loadEvent();
  }

  async function loadEvent() {
    window.clearTimeout(state.refreshTimer);
    window.clearTimeout(state.pollTimer);
    state.pollTimer = null;
    try {
      const data = await FT.api('/ai-talk/api/event');
      state.data = data;
      state.clockOffset = Date.parse(data.now) - Date.now();
      render();
    } catch (error) {
      showLoadError(error);
    }
  }

  function render() {
    if (!state.data) return;
    const data = state.data;
    const event = data.event;
    const registration = data.registrationWindow;

    if (!state.submitted) {
      els['rsvp-loading'].hidden = true;
      els['rsvp-state'].hidden = false;
    }

    const startDate = new Date(event.startsAt);
    els['event-date'].textContent = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai', weekday: 'short', month: 'short', day: 'numeric',
    }).format(startDate).replace(',', ' ·');
    els['event-time'].textContent = '14:00 onwards';
    els['event-venue'].textContent = 'Room B253';
    els['event-city'].textContent = 'Lihua Building · Tsinghua SEM Campus';
    els['event-seats'].textContent = `${data.capacity} Students`;

    updateSeats(data.registered, data.capacity, false);
    updateHeaderSeats(data);
    updateHeroCta(data);
    renderLineup(data);

    if (state.submitted) {
      updateConfirmedHeader(data);
      return;
    }

    els['rsvp-heading'].hidden = false;
    els['rsvp-description'].hidden = false;

    const copy = statusCopy(data);
    els['rsvp-heading'].textContent = copy.heading;
    els['rsvp-description'].textContent = copy.description;
    els['rsvp-status-pill'].textContent = copy.pill;
    els['rsvp-status-pill'].className = `status-pill ${copy.pillClass}`;

    els['rsvp-form'].hidden = !data.registrationOpen;
    els['state-actions'].hidden = !(data.status === 'upcoming' || data.status === 'full' || data.status === 'closed');
    els['countdown-block'].hidden = !(data.status === 'upcoming' || data.status === 'open');

    stopCountdown();

    if (data.status === 'upcoming') {
      els['countdown-label'].textContent = 'Registration opens in';
      startCountdown(Date.parse(registration.opensAt));
    } else if (data.status === 'open') {
      els['countdown-label'].textContent = 'Registration closes in';
      startCountdown(Date.parse(registration.closesAt));
    }

    schedulePoll();
  }

  function schedulePoll() {
    window.clearTimeout(state.pollTimer);
    state.pollTimer = null;
    if (state.submitted || !state.data || state.data.status === 'closed') return;
    // Keep seat availability fresh: a full table can reopen when someone cancels.
    state.pollTimer = window.setTimeout(loadEvent, 30_000);
  }

  function renderLineup(data) {
    const marcelo = (data.event.guests || []).find((guest) => guest.id === 'marcelo');
    const card = els['guest-marcelo'];
    const mystery = els['mystery-04'];
    if (!card || !mystery) return;

    if (marcelo && marcelo.revealed === true) {
      card.hidden = false;
      mystery.hidden = true;
      els['marcelo-photo'].src = marcelo.photo;
      els['marcelo-photo'].alt = `${marcelo.name}, ${marcelo.role}`;
      els['marcelo-name'].textContent = marcelo.name;
      els['marcelo-role'].textContent = marcelo.role;
      els['marcelo-bio'].textContent = marcelo.bio;
      els['marcelo-tags'].replaceChildren();
      (marcelo.tags || []).forEach((tag) => {
        const span = document.createElement('span');
        span.textContent = tag;
        els['marcelo-tags'].appendChild(span);
      });
      els['lineup-title'].replaceChildren(document.createTextNode('Four builders revealed.'));
      els['lineup-lede'].textContent = 'All four guests are revealed. Four builders, four companies, and the personal AI techniques they actually use.';
    } else {
      card.hidden = true;
      mystery.hidden = false;
      els['lineup-title'].replaceChildren(
        document.createTextNode('Three builders revealed.'),
        document.createElement('br'),
        document.createTextNode('One still under wraps.'),
      );
      els['lineup-lede'].textContent = 'Three guests are revealed today. The last will be unboxed as we get closer — different companies, different products, and the personal AI techniques they actually use.';
    }
  }

  function statusCopy(data) {
    const remaining = data.seatsRemaining;
    const total = data.capacity;
    const openTime = FT.formatDateTime(data.registrationWindow.opensAt);
    const closeTime = FT.formatDateTime(data.registrationWindow.closesAt);

    if (data.status === 'upcoming') {
      return {
        pill: 'Opens soon',
        pillClass: 'is-upcoming',
        heading: 'The guest list is opening soon.',
        description: `Registration goes live ${openTime} Beijing time. ${total} seats, first come, first served.`,
      };
    }
    if (data.status === 'open') {
      return {
        pill: 'Open now',
        pillClass: 'is-open',
        heading: 'Save your seat at the table.',
        description: `Four builders, one candid afternoon, snacks and drinks included. ${remaining} of ${total} seats left — first come, first served.`,
      };
    }
    if (data.status === 'full') {
      return {
        pill: 'Table full',
        pillClass: 'is-full',
        heading: 'Every seat is taken.',
        description: `The guest list is full right now. If someone releases a seat, registration will reopen automatically before ${closeTime}.`,
      };
    }
    return {
      pill: 'Closed',
      pillClass: 'is-closed',
      heading: 'Registration is closed.',
      description: 'The registration window has ended. If you already have a seat, you can still view it from the link below.',
    };
  }

  function updateHeaderSeats(data) {
    els['header-seats'].classList.remove('is-closed');
    if (data.status === 'closed') {
      const ended = Date.parse(data.event.endsAt) < Date.parse(data.now);
      els['header-seat-text'].textContent = ended ? 'EVENT ENDED' : 'REGISTRATION CLOSED';
      els['header-seats'].setAttribute('aria-label', ended ? 'Event ended' : 'Registration closed');
      els['header-seats'].classList.add('is-closed');
      return;
    }
    const label = `${data.seatsRemaining} ${data.seatsRemaining === 1 ? 'SEAT' : 'SEATS'} LEFT`;
    els['header-seat-text'].textContent = label;
    els['header-seats'].setAttribute(
      'aria-label',
      `${data.seatsRemaining} of ${data.capacity} seats remaining`,
    );
    els['header-seats'].classList.toggle('is-full', data.seatsRemaining === 0);
    els['header-seats'].classList.toggle('is-upcoming', data.status === 'upcoming');
  }

  function updateSeats(registered, capacity, animate) {
    const total = Math.max(1, Number(capacity) || 30);
    const count = Math.max(0, Math.min(Number(registered) || 0, total));
    if (els['seat-meter'].children.length !== total) {
      els['seat-meter'].replaceChildren();
      for (let i = 0; i < total; i += 1) {
        const seat = document.createElement('span');
        seat.className = 'seat-meter__seat';
        els['seat-meter'].append(seat);
      }
    }
    els['seats-claimed'].textContent = `${count} of ${total} seats claimed`;
    els['seat-meter'].setAttribute('aria-label', `${count} of ${total} seats claimed`);
    Array.from(els['seat-meter'].children).forEach((seat, index) => {
      const filled = index < count;
      const wasFilled = seat.classList.contains('is-filled');
      seat.classList.toggle('is-filled', filled);
      if (animate && filled && !wasFilled) {
        seat.classList.remove('is-newest');
        void seat.offsetWidth;
        seat.classList.add('is-newest');
      }
    });
  }

  function updateHeroCta(data) {
    if (data.status === 'upcoming') {
      els['hero-note'].textContent = `Registration opens ${FT.formatDateTime(data.registrationWindow.opensAt)} · ${data.capacity} seats`;
    } else if (data.status === 'open') {
      els['hero-note'].textContent = `${data.seatsRemaining} of ${data.capacity} seats left · snacks & drinks provided`;
    } else if (data.status === 'full') {
      els['hero-note'].textContent = `All ${data.capacity} seats are currently taken`;
    } else {
      els['hero-note'].textContent = 'The recap is live · photos, questions, and field notes';
    }
  }

  function startCountdown(target) {
    if (!Number.isFinite(target)) return;
    state.target = target;

    const tick = () => {
      const remaining = target - (Date.now() + state.clockOffset);
      if (remaining <= 0) {
        setCountdown(0);
        stopCountdown();
        if (!state.refreshTimer) {
          state.refreshTimer = window.setTimeout(loadEvent, 1400);
        }
        return;
      }
      setCountdown(remaining);
    };

    tick();
    state.countdownTimer = window.setInterval(tick, 1000);
  }

  function setCountdown(milliseconds) {
    const parts = FT.countdownParts(milliseconds);
    const values = {
      days: FT.pad(parts.days),
      hours: FT.pad(parts.hours),
      minutes: FT.pad(parts.minutes),
      seconds: FT.pad(parts.seconds),
    };
    Object.keys(values).forEach((unit) => {
      const node = els.countdown.querySelector(`[data-unit="${unit}"]`);
      if (node) node.textContent = values[unit];
    });
    els.countdown.setAttribute(
      'aria-label',
      `${parts.days} days, ${parts.hours} hours, ${parts.minutes} minutes and ${parts.seconds} seconds`,
    );
  }

  function stopCountdown() {
    if (state.countdownTimer) {
      window.clearInterval(state.countdownTimer);
      state.countdownTimer = null;
    }
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (!state.data || !state.data.registrationOpen) return;

    clearFormErrors();
    const name = els['rsvp-name'].value.trim().replace(/\s+/g, ' ');
    const email = els['rsvp-email'].value.trim();

    let valid = true;
    if (!name) {
      FT.showFieldError(els['rsvp-name'], els['rsvp-name-error'], 'Please enter your name.');
      valid = false;
    }
    if (!email) {
      FT.showFieldError(els['rsvp-email'], els['rsvp-email-error'], 'Please enter your email address.');
      valid = false;
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      FT.showFieldError(els['rsvp-email'], els['rsvp-email-error'], 'That email address does not look right.');
      valid = false;
    }
    if (!valid) {
      (els['rsvp-name-error'].textContent ? els['rsvp-name'] : els['rsvp-email']).focus();
      return;
    }

    const button = els['rsvp-submit'];
    setSubmitLoading(true);

    try {
      const payload = await FT.api('/ai-talk/api/registrations', {
        method: 'POST',
        body: { name, email },
      });

      state.manageLink = `${window.location.origin}/ai-talk/manage?token=${encodeURIComponent(payload.manageToken)}`;
      FT.store.setToken(payload.manageToken);
      state.submitted = true;
      state.data = Object.assign({}, state.data, {
        status: 'confirmed',
        registered: payload.registered,
        seatsRemaining: payload.seatsRemaining,
        capacity: payload.capacity,
      });
      updateSeats(payload.registered, payload.capacity, true);
      updateHeaderSeats(state.data);
      showConfirmation(payload.registration);
      if (window.history.replaceState) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search + '#rsvp');
      }
    } catch (error) {
      if (error.code === 'FULL') {
        FT.toast('All seats were just taken. Refreshing the guest list…');
        await loadEvent();
        return;
      }
      if (error.code === 'ALREADY_REGISTERED') {
        showFormError('This email already has a seat. Use “Find my RSVP” below to edit or cancel it.');
      } else if (error.field === 'name') {
        FT.showFieldError(els['rsvp-name'], els['rsvp-name-error'], error.message);
        els['rsvp-name'].focus();
      } else if (error.field === 'email') {
        FT.showFieldError(els['rsvp-email'], els['rsvp-email-error'], error.message);
        els['rsvp-email'].focus();
      } else {
        showFormError(error.message);
      }
    } finally {
      setSubmitLoading(false);
    }
  }

  function showConfirmation(registration) {
    els['rsvp-heading'].hidden = true;
    els['rsvp-description'].hidden = true;
    els['rsvp-form'].hidden = true;
    els['state-actions'].hidden = true;
    els['countdown-block'].hidden = true;
    els['rsvp-status-pill'].textContent = 'Seat confirmed';
    els['rsvp-status-pill'].className = 'status-pill is-confirmed';
    stopCountdown();
    window.clearTimeout(state.pollTimer);

    const firstName = registration.name.split(/\s+/)[0];
    els['confirmation-title'].textContent = `You're in, ${firstName}.`;
    els['confirmation-name'].textContent = registration.name;
    els['confirmation-code'].textContent = registration.ticketCode;
    els['confirmation-manage'].href = state.manageLink;
    els['confirmation'].hidden = false;

    window.setTimeout(() => {
      const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      els['confirmation'].scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      els['copy-manage-link'].focus({ preventScroll: true });
    }, 140);
  }

  function updateConfirmedHeader(data) {
    els['rsvp-status-pill'].textContent = 'Seat confirmed';
    els['rsvp-status-pill'].className = 'status-pill is-confirmed';
    updateHeaderSeats(data);
  }

  async function onCopyManageLink() {
    if (!state.manageLink) return;
    try {
      await FT.copyText(state.manageLink);
      FT.toast('Manage link copied. Keep it somewhere handy.');
    } catch {
      FT.toast('Could not copy automatically. Open “Manage my RSVP” to save the link.');
    }
  }

  function setSubmitLoading(loading) {
    const button = els['rsvp-submit'];
    const label = button.querySelector('.btn__label');
    const spinner = button.querySelector('.spinner');
    button.disabled = loading;
    spinner.hidden = !loading;
    label.textContent = loading ? 'Saving your seat…' : button.dataset.idle;
  }

  function clearError(field) {
    if (field === 'name') FT.clearFieldError(els['rsvp-name'], els['rsvp-name-error']);
    if (field === 'email') FT.clearFieldError(els['rsvp-email'], els['rsvp-email-error']);
    els['rsvp-form-error'].hidden = true;
  }

  function clearFormErrors() {
    clearError('name');
    clearError('email');
    els['rsvp-form-error'].hidden = true;
    els['rsvp-form-error'].textContent = '';
  }

  function showFormError(message) {
    els['rsvp-form-error'].textContent = message;
    els['rsvp-form-error'].hidden = false;
  }

  function showLoadError(error) {
    stopCountdown();
    els['rsvp-state'].hidden = true;
    els['rsvp-loading'].hidden = false;
    els['rsvp-loading'].replaceChildren();

    const message = document.createElement('span');
    message.textContent = error.message || 'We could not load the guest list.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn--outline btn--small';
    retry.textContent = 'Try again';
    retry.addEventListener('click', () => {
      els['rsvp-loading'].replaceChildren();
      const spinner = document.createElement('span');
      spinner.className = 'spinner';
      spinner.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.textContent = 'Checking the guest list…';
      els['rsvp-loading'].append(spinner, text);
      loadEvent();
    });
    els['rsvp-loading'].append(message, retry);
    els['rsvp-status-pill'].textContent = 'Unavailable';
    els['rsvp-status-pill'].className = 'status-pill is-closed';
  }
})();
