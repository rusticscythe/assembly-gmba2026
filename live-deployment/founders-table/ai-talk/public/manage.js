'use strict';

(function () {
  const els = {};
  const state = {
    token: '',
    registration: null,
    data: null,
    canEdit: false,
    manageLink: '',
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    [
      'manage-loading', 'lookup-view', 'manage-view', 'lookup-form', 'lookup-email',
      'lookup-error', 'lookup-message', 'lookup-submit', 'manage-kicker', 'manage-title',
      'manage-copy', 'manage-status', 'manage-message', 'manage-name', 'manage-email',
      'manage-ticket-code', 'manage-when', 'manage-where', 'manage-registered', 'edit-form',
      'edit-name', 'edit-name-error', 'edit-submit', 'edit-name-hint', 'edit-closed-note',
      'copy-self-link', 'add-to-calendar-self', 'cancel-section', 'cancel-rsvp', 'restore-panel', 'restore-copy',
      'restore-rsvp', 'cancel-dialog', 'cancel-dialog-close', 'cancel-dialog-confirm',
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });

    els['lookup-form'].addEventListener('submit', onLookup);
    els['edit-form'].addEventListener('submit', onEditName);
    els['cancel-rsvp'].addEventListener('click', openCancelDialog);
    els['cancel-dialog-close'].addEventListener('click', closeCancelDialog);
    els['cancel-dialog-confirm'].addEventListener('click', onCancelConfirmed);
    els['restore-rsvp'].addEventListener('click', onRestore);
    els['copy-self-link'].addEventListener('click', onCopyLink);
    els['lookup-email'].addEventListener('input', () => {
      FT.clearFieldError(els['lookup-email'], els['lookup-error']);
      els['lookup-message'].hidden = true;
    });
    els['edit-name'].addEventListener('input', () => {
      FT.clearFieldError(els['edit-name'], els['edit-name-error']);
    });
    els['cancel-dialog'].addEventListener('click', (event) => {
      if (event.target === els['cancel-dialog']) closeCancelDialog();
    });

    const params = new URLSearchParams(window.location.search);
    const urlToken = params.get('token');
    const isNewSearch = params.get('new') === '1';
    const storedToken = FT.store.getToken();

    if (isNewSearch) {
      FT.store.clearToken();
      window.history.replaceState(null, '', '/ai-talk/manage');
      showLookup('Enter the email from the RSVP you want to manage.');
      return;
    }

    state.token = urlToken || storedToken || '';
    if (state.token) {
      loadRsvp(state.token);
    } else {
      showLookup();
    }
  }

  async function loadRsvp(token) {
    setView('loading');
    clearMessage();
    try {
      const payload = await FT.api(`/ai-talk/api/rsvp?token=${encodeURIComponent(token)}`);
      state.token = token;
      applyPayload(payload);
      FT.store.setToken(token);
      renderView();
    } catch (error) {
      if (error.status === 404 || error.status === 400) {
        FT.store.clearToken();
        state.token = '';
        window.history.replaceState(null, '', '/ai-talk/manage');
        showLookup('That manage link is invalid or has expired. Enter your email to find your RSVP.');
        return;
      }
      showLookup('We could not load your RSVP just now. Check your connection and try again.');
    }
  }

  function applyPayload(payload) {
    state.registration = payload.registration;
    state.canEdit = Boolean(payload.canEdit);
    state.data = payload;
    state.manageLink = `${window.location.origin}/ai-talk/manage?token=${encodeURIComponent(state.token)}`;
  }

  function renderView(message) {
    const registration = state.registration;
    if (!registration) return;

    const active = registration.status === 'active';
    const event = state.data.event;
    const window = state.data.registrationWindow;

    setView('manage');

    els['manage-kicker'].textContent = active ? 'Your RSVP' : 'Your cancellation';
    els['manage-title'].textContent = active ? "You're on the list." : 'Your seat is released.';
    els['manage-copy'].textContent = active
      ? (state.canEdit
        ? 'We saved your seat at the table. Need to change the name on the ticket? You can do that below.'
        : 'Registration has closed, and your seat is confirmed. We look forward to seeing you on Dec 14.')
      : (state.canEdit
        ? 'Your spot has been released. If you change your mind, you can restore it while a seat is still available.'
        : 'This RSVP was canceled, and the registration window has now closed.');

    els['manage-status'].textContent = active ? 'Confirmed' : 'Canceled';
    els['manage-status'].className = `status-badge${active ? '' : ' is-canceled'}${!state.canEdit ? ' is-closed' : ''}`;

    els['manage-name'].textContent = registration.name;
    els['manage-name'].classList.toggle('is-canceled', !active);
    els['manage-email'].textContent = registration.email;
    els['manage-ticket-code'].textContent = registration.ticketCode;
    els['manage-when'].textContent = `${FT.formatDate(event.startsAt)} · 14:00 onwards`;
    els['manage-where'].textContent = `${event.venue}, ${event.city}`;
    els['manage-registered'].textContent = FT.formatDateTime(registration.createdAt);

    els['edit-form'].hidden = !(active && state.canEdit);
    els['edit-closed-note'].hidden = !(active && !state.canEdit);
    els['cancel-section'].hidden = !(active && state.canEdit);
    els['restore-panel'].hidden = !(!active && state.canEdit);
    els['add-to-calendar-self'].hidden = !active;

    if (active && state.canEdit) {
      els['edit-name'].value = registration.name;
      els['edit-name-hint'].textContent = `Edits close ${FT.formatDateTime(window.closesAt)}`;
    }

    if (!active && state.canEdit) {
      const seatsLeft = Number(state.data.seatsRemaining) || 0;
      els['restore-rsvp'].disabled = seatsLeft <= 0;
      els['restore-copy'].textContent = seatsLeft > 0
        ? `Your seat was released. There ${seatsLeft === 1 ? 'is' : 'are'} ${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} available, so you can put your name back on the list.`
        : `Your seat was released, but all ${state.data.capacity} seats are currently taken. Check back if someone else cancels.`;
    }

    if (message) {
      showMessage(message);
    } else {
      clearMessage();
    }
  }

  async function onLookup(event) {
    event.preventDefault();
    FT.clearFieldError(els['lookup-email'], els['lookup-error']);
    els['lookup-message'].hidden = true;

    const email = els['lookup-email'].value.trim();
    if (!email) {
      FT.showFieldError(els['lookup-email'], els['lookup-error'], 'Please enter your email address.');
      els['lookup-email'].focus();
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      FT.showFieldError(els['lookup-email'], els['lookup-error'], 'That email address does not look right.');
      els['lookup-email'].focus();
      return;
    }

    setButtonLoading(els['lookup-submit'], true, 'Find my RSVP');
    try {
      const payload = await FT.api('/ai-talk/api/rsvp/lookup', {
        method: 'POST',
        body: { email },
      });
      state.token = payload.manageToken;
      FT.store.setToken(state.token);
      window.history.replaceState(null, '', `/ai-talk/manage?token=${encodeURIComponent(state.token)}`);
      applyPayload(payload);
      renderView();
      els['manage-title'].focus({ preventScroll: true });
    } catch (error) {
      if (error.status === 404) {
        FT.showFieldError(els['lookup-email'], els['lookup-error'], 'No RSVP found for that email address.');
        els['lookup-email'].focus();
      } else if (error.field === 'email') {
        FT.showFieldError(els['lookup-email'], els['lookup-error'], error.message);
      } else {
        els['lookup-message'].textContent = error.message;
        els['lookup-message'].hidden = false;
      }
    } finally {
      setButtonLoading(els['lookup-submit'], false, 'Find my RSVP');
    }
  }

  async function onEditName(event) {
    event.preventDefault();
    FT.clearFieldError(els['edit-name'], els['edit-name-error']);
    clearMessage();

    const name = els['edit-name'].value.trim().replace(/\s+/g, ' ');
    if (!name) {
      FT.showFieldError(els['edit-name'], els['edit-name-error'], 'Please enter your name.');
      els['edit-name'].focus();
      return;
    }

    setButtonLoading(els['edit-submit'], true, 'Save name');
    try {
      const payload = await FT.api('/ai-talk/api/rsvp', {
        method: 'PATCH',
        body: { token: state.token, name },
      });
      applyPayload(payload);
      renderView('Name updated. Your ticket is up to date.');
    } catch (error) {
      if (error.code === 'CLOSED' || error.code === 'NOT_OPEN') {
        state.canEdit = false;
        renderView();
        showMessage(error.message);
      } else if (error.field === 'name') {
        FT.showFieldError(els['edit-name'], els['edit-name-error'], error.message);
      } else {
        showMessage(error.message);
      }
    } finally {
      setButtonLoading(els['edit-submit'], false, 'Save name');
    }
  }

  function openCancelDialog() {
    if (typeof els['cancel-dialog'].showModal === 'function') {
      els['cancel-dialog'].showModal();
    } else if (window.confirm('Cancel this RSVP and release your seat?')) {
      onCancelConfirmed();
    }
  }

  function closeCancelDialog() {
    if (els['cancel-dialog'].open) els['cancel-dialog'].close();
  }

  async function onCancelConfirmed() {
    setButtonLoading(els['cancel-dialog-confirm'], true, 'Yes, cancel it');
    try {
      const payload = await FT.api('/ai-talk/api/rsvp/cancel', {
        method: 'POST',
        body: { token: state.token },
      });
      applyPayload(payload);
      closeCancelDialog();
      renderView('Your seat has been released.');
      els['manage-title'].focus({ preventScroll: true });
      FT.toast('Your RSVP was canceled.');
    } catch (error) {
      closeCancelDialog();
      showMessage(error.message);
      FT.toast(error.message);
    } finally {
      setButtonLoading(els['cancel-dialog-confirm'], false, 'Yes, cancel it');
    }
  }

  async function onRestore() {
    setButtonLoading(els['restore-rsvp'], true, 'Restore my seat');
    try {
      const payload = await FT.api('/ai-talk/api/rsvp/restore', {
        method: 'POST',
        body: { token: state.token },
      });
      applyPayload(payload);
      renderView('Your seat is back. See you at the table.');
      els['manage-title'].focus({ preventScroll: true });
      FT.toast('Your seat has been restored.');
    } catch (error) {
      showMessage(error.message);
      FT.toast(error.message);
    } finally {
      setButtonLoading(els['restore-rsvp'], false, 'Restore my seat');
    }
  }

  async function onCopyLink() {
    if (!state.manageLink) return;
    try {
      await FT.copyText(state.manageLink);
      FT.toast('Manage link copied. Keep it somewhere handy.');
    } catch {
      FT.toast('Could not copy automatically. Select the address in your browser.');
    }
  }

  function setView(view) {
    els['manage-loading'].hidden = view !== 'loading';
    els['lookup-view'].hidden = view !== 'lookup';
    els['manage-view'].hidden = view !== 'manage';
  }

  function showLookup(message) {
    setView('lookup');
    if (message) {
      els['lookup-message'].textContent = message;
      els['lookup-message'].hidden = false;
    }
    window.setTimeout(() => {
      if (!els['lookup-view'].hidden) els['lookup-email'].focus();
    }, 80);
  }

  function showMessage(message) {
    if (!message) {
      clearMessage();
      return;
    }
    els['manage-message'].textContent = message;
    els['manage-message'].hidden = false;
  }

  function clearMessage() {
    els['manage-message'].textContent = '';
    els['manage-message'].hidden = true;
  }

  function setButtonLoading(button, loading, idleLabel) {
    const label = button.querySelector('.btn__label');
    const spinner = button.querySelector('.spinner');
    button.disabled = loading;
    if (label) label.textContent = loading ? 'Working…' : idleLabel;
    if (spinner) spinner.hidden = !loading;
  }
})();
