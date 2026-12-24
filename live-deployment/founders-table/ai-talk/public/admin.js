'use strict';

(function () {
  const els = {};
  const state = {
    data: null,
    filter: 'all',
    query: '',
    pendingCancelId: null,
    authenticated: false,
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    [
      'login-view', 'dashboard', 'login-form', 'admin-password', 'login-error',
      'login-message', 'login-submit', 'logout-button', 'organizer-tag', 'admin-title', 'admin-subtitle',
      'admin-window', 'stat-registered', 'stat-remaining', 'stat-canceled', 'stat-window',
      'stat-window-note', 'stat-capacity-note', 'admin-search', 'copy-emails', 'refresh-button', 'guest-rows',
      'admin-empty', 'admin-empty-copy', 'admin-cancel-dialog', 'admin-cancel-copy',
      'admin-cancel-close', 'admin-cancel-confirm',
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });

    els['login-form'].addEventListener('submit', onLogin);
    els['logout-button'].addEventListener('click', onLogout);
    els['refresh-button'].addEventListener('click', () => loadRegistrations(true));
    els['copy-emails'].addEventListener('click', onCopyEmails);
    els['admin-search'].addEventListener('input', onSearch);
    els['admin-password'].addEventListener('input', () => {
      FT.clearFieldError(els['admin-password'], els['login-error']);
      els['login-message'].hidden = true;
    });

    document.querySelectorAll('.filter-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        state.filter = tab.dataset.filter;
        document.querySelectorAll('.filter-tab').forEach((item) => {
          const active = item === tab;
          item.classList.toggle('is-active', active);
          item.setAttribute('aria-selected', String(active));
        });
        renderRows();
      });
    });

    els['admin-cancel-close'].addEventListener('click', closeCancelDialog);
    els['admin-cancel-confirm'].addEventListener('click', onConfirmCancel);
    els['admin-cancel-dialog'].addEventListener('click', (event) => {
      if (event.target === els['admin-cancel-dialog']) closeCancelDialog();
    });

    checkSession();
  }

  async function checkSession() {
    try {
      const payload = await FT.api('/ai-talk/api/admin/session');
      if (payload.authenticated) {
        state.authenticated = true;
        showDashboard();
        await loadRegistrations();
      } else {
        showLogin();
      }
    } catch (error) {
      showLogin(error.message);
    }
  }

  async function onLogin(event) {
    event.preventDefault();
    FT.clearFieldError(els['admin-password'], els['login-error']);
    els['login-message'].hidden = true;

    const password = els['admin-password'].value;
    if (!password) {
      FT.showFieldError(els['admin-password'], els['login-error'], 'Please enter the admin password.');
      els['admin-password'].focus();
      return;
    }

    setButtonLoading(els['login-submit'], true, 'Open dashboard');
    try {
      await FT.api('/ai-talk/api/admin/login', {
        method: 'POST',
        body: { password },
      });
      state.authenticated = true;
      els['admin-password'].value = '';
      showDashboard();
      await loadRegistrations();
    } catch (error) {
      if (error.status === 401) {
        FT.showFieldError(els['admin-password'], els['login-error'], 'That password does not match.');
        els['admin-password'].select();
      } else {
        els['login-message'].textContent = error.message;
        els['login-message'].hidden = false;
      }
    } finally {
      setButtonLoading(els['login-submit'], false, 'Open dashboard');
    }
  }

  async function onLogout() {
    try {
      await FT.api('/ai-talk/api/admin/logout', { method: 'POST' });
    } catch {
      // The important part is clearing the local view.
    }
    state.authenticated = false;
    state.data = null;
    showLogin();
  }

  async function loadRegistrations(fromButton) {
    if (fromButton) {
      els['refresh-button'].disabled = true;
      els['refresh-button'].textContent = 'Refreshing…';
    }
    try {
      const payload = await FT.api('/ai-talk/api/admin/registrations');
      state.data = payload;
      renderAll();
    } catch (error) {
      if (error.status === 401) {
        state.authenticated = false;
        showLogin('Your session expired. Please sign in again.');
      } else {
        FT.toast(error.message);
      }
    } finally {
      if (fromButton) {
        els['refresh-button'].disabled = false;
        els['refresh-button'].textContent = 'Refresh';
      }
    }
  }

  function renderAll() {
    const data = state.data;
    if (!data) return;

    els['admin-subtitle'].textContent = `${data.registered} confirmed · ${data.checkedIn || 0} checked in · ${data.seatsRemaining} ${data.seatsRemaining === 1 ? 'seat' : 'seats'} left`;
    els['stat-registered'].textContent = String(data.registered);
    els['stat-capacity-note'].textContent = `of ${data.capacity} seats`;
    els['stat-remaining'].textContent = String(data.seatsRemaining);
    els['stat-canceled'].textContent = String(data.canceled);

    const windowStatus = statusLabel(data.status);
    els['stat-window'].textContent = windowStatus.value;
    els['stat-window-note'].textContent = windowStatus.note;
    els['admin-window'].textContent = `${windowStatus.label} · ${FT.formatWindow(data.registration.opensAt, data.registration.closesAt)} (Beijing)`;

    renderRows();
  }

  function statusLabel(status) {
    if (status === 'cancelled') {
      return { value: 'CANCELLED', label: 'Cancelled', note: 'till further notice' };
    }
    if (status === 'upcoming') {
      return { value: 'SOON', label: 'Opens soon', note: 'registration not open yet' };
    }
    if (status === 'open') {
      return { value: 'OPEN', label: 'Open now', note: 'registration is live' };
    }
    if (status === 'full') {
      return { value: 'FULL', label: 'Table full', note: 'registration window still open' };
    }
    return { value: 'CLOSED', label: 'Closed', note: 'registration has ended' };
  }

  function visibleRegistrations() {
    if (!state.data) return [];
    const query = state.query.trim().toLowerCase();
    return state.data.registrations.filter((registration) => {
      if (state.filter !== 'all' && registration.status !== state.filter) return false;
      if (!query) return true;
      return [registration.name, registration.email, registration.ticketCode]
        .some((value) => String(value).toLowerCase().includes(query));
    });
  }

  function renderRows() {
    const body = els['guest-rows'];
    body.replaceChildren();
    const rows = visibleRegistrations();
    const hasAny = state.data && state.data.registrations.length > 0;

    els['admin-empty'].hidden = rows.length > 0;
    if (rows.length === 0) {
      const filtered = hasAny;
      els['admin-empty'].querySelector('.admin-empty__title').textContent = filtered
        ? 'No guests match that view.'
        : 'No guests here yet.';
      if (filtered) {
        els['admin-empty-copy'].textContent = 'Try a different search or filter.';
      } else if (state.data.status === 'upcoming') {
        els['admin-empty-copy'].textContent = 'Registration has not opened yet. The list will fill up here.';
      } else if (state.data.status === 'cancelled') {
        els['admin-empty-copy'].textContent = 'This event is currently cancelled. No registrations are being accepted.';
      } else if (state.data.status === 'closed') {
        els['admin-empty-copy'].textContent = 'Registration has closed and no one signed up.';
      } else {
        els['admin-empty-copy'].textContent = 'The list will fill up as soon as people RSVP.';
      }
    }

    for (const registration of rows) {
      const tr = document.createElement('tr');
      if (registration.status === 'canceled') tr.classList.add('is-canceled');

      const guestCell = document.createElement('td');
      guestCell.dataset.label = 'Guest';
      const name = document.createElement('span');
      name.className = 'guest-name';
      name.textContent = registration.name;
      const email = document.createElement('span');
      email.className = 'guest-email';
      email.textContent = registration.email;
      guestCell.append(name, email);

      const codeCell = document.createElement('td');
      codeCell.dataset.label = 'Code';
      const code = document.createElement('span');
      code.className = 'code-pill';
      code.textContent = registration.ticketCode;
      codeCell.append(code);

      const statusCell = document.createElement('td');
      statusCell.dataset.label = 'Status';
      const status = document.createElement('span');
      status.className = `table-status${registration.status === 'canceled' ? ' is-canceled' : ''}`;
      status.textContent = registration.status === 'active' ? 'Confirmed' : 'Canceled';
      if (registration.canceledAt) {
        status.title = `Canceled ${FT.formatFullDateTime(registration.canceledAt)}`;
      }
      statusCell.append(status);

      const checkinCell = document.createElement('td');
      checkinCell.dataset.label = 'Check-in';
      if (registration.status === 'active') {
        const label = document.createElement('label');
        label.className = 'checkin';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'checkin__input';
        input.checked = Boolean(registration.checkedInAt);
        input.setAttribute('aria-label', `${input.checked ? 'Undo check-in for' : 'Check in'} ${registration.name}`);
        if (registration.checkedInAt) input.title = `Checked in ${FT.formatFullDateTime(registration.checkedInAt)}`;
        const box = document.createElement('span');
        box.className = 'checkin__box';
        box.setAttribute('aria-hidden', 'true');
        const text = document.createElement('span');
        text.className = 'checkin__label';
        text.textContent = input.checked ? 'Checked in' : 'Check in';
        input.addEventListener('change', () => onCheckIn(registration, input));
        label.append(input, box, text);
        checkinCell.append(label);
      } else {
        const dash = document.createElement('span');
        dash.className = 'table-date';
        dash.textContent = '—';
        checkinCell.append(dash);
      }

      const dateCell = document.createElement('td');
      dateCell.dataset.label = 'Registered';
      const date = document.createElement('span');
      date.className = 'table-date';
      date.textContent = FT.formatDateTime(registration.createdAt);
      date.title = FT.formatFullDateTime(registration.createdAt);
      dateCell.append(date);

      const actionCell = document.createElement('td');
      actionCell.dataset.label = 'Action';
      if (registration.status === 'active') {
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'table-action';
        cancel.textContent = 'Cancel RSVP';
        cancel.setAttribute('aria-label', `Cancel RSVP for ${registration.name}`);
        cancel.addEventListener('click', () => openCancelDialog(registration));
        actionCell.append(cancel);
      } else {
        const dash = document.createElement('span');
        dash.className = 'table-date';
        dash.textContent = '—';
        actionCell.append(dash);
      }

      tr.append(guestCell, codeCell, statusCell, checkinCell, dateCell, actionCell);
      body.append(tr);
    }
  }

  function onSearch(event) {
    state.query = event.target.value;
    renderRows();
  }

  async function onCopyEmails() {
    const emails = visibleRegistrations()
      .filter((registration) => registration.status === 'active')
      .map((registration) => registration.email);

    if (emails.length === 0) {
      FT.toast('There are no confirmed guests in this view to copy.');
      return;
    }

    try {
      await FT.copyText(emails.join(', '));
      FT.toast(`${emails.length} ${emails.length === 1 ? 'email' : 'emails'} copied.`);
    } catch {
      FT.toast('Could not copy the emails automatically.');
    }
  }

  async function onCheckIn(registration, input) {
    const checked = input.checked;
    input.disabled = true;
    try {
      const payload = await FT.api(`/ai-talk/api/admin/registrations/${registration.id}/check-in`, {
        method: 'POST',
        body: { checkedIn: checked },
      });
      state.data = payload;
      renderAll();
      FT.toast(checked
        ? `${registration.name} checked in.`
        : `Check-in undone for ${registration.name}.`);
    } catch (error) {
      input.checked = !checked;
      input.disabled = false;
      if (error.status === 401) {
        state.authenticated = false;
        showLogin('Your session expired. Please sign in again.');
      } else {
        FT.toast(error.message);
      }
    }
  }

  function openCancelDialog(registration) {
    state.pendingCancelId = registration.id;
    els['admin-cancel-copy'].textContent = `${registration.name} (${registration.email}) will lose their seat immediately. The seat will reopen for someone else.`;
    if (typeof els['admin-cancel-dialog'].showModal === 'function') {
      els['admin-cancel-dialog'].showModal();
    } else if (window.confirm(`Cancel the RSVP for ${registration.name}?`)) {
      onConfirmCancel();
    }
  }

  function closeCancelDialog() {
    state.pendingCancelId = null;
    if (els['admin-cancel-dialog'].open) els['admin-cancel-dialog'].close();
  }

  async function onConfirmCancel() {
    if (!state.pendingCancelId) return;
    const id = state.pendingCancelId;
    setButtonLoading(els['admin-cancel-confirm'], true, 'Cancel RSVP');

    try {
      const payload = await FT.api(`/ai-talk/api/admin/registrations/${id}/cancel`, {
        method: 'POST',
      });
      state.data = payload;
      closeCancelDialog();
      renderAll();
      els['admin-title'].focus({ preventScroll: true });
      FT.toast('RSVP canceled. The seat is available again.');
    } catch (error) {
      closeCancelDialog();
      FT.toast(error.message);
    } finally {
      setButtonLoading(els['admin-cancel-confirm'], false, 'Cancel RSVP');
    }
  }

  function showLogin(message) {
    state.authenticated = false;
    els['dashboard'].hidden = true;
    els['login-view'].hidden = false;
    els['logout-button'].hidden = true;
    els['organizer-tag'].hidden = true;
    if (message) {
      els['login-message'].textContent = message;
      els['login-message'].hidden = false;
    }
    window.setTimeout(() => {
      if (!els['login-view'].hidden) els['admin-password'].focus();
    }, 80);
  }

  function showDashboard() {
    els['login-view'].hidden = true;
    els['dashboard'].hidden = false;
    els['logout-button'].hidden = false;
    els['organizer-tag'].hidden = false;
    els['login-message'].hidden = true;
  }

  function setButtonLoading(button, loading, idleLabel) {
    const label = button.querySelector('.btn__label');
    const spinner = button.querySelector('.spinner');
    button.disabled = loading;
    if (label) label.textContent = loading ? 'Working…' : idleLabel;
    if (spinner) spinner.hidden = !loading;
  }
})();
