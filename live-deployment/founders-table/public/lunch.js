'use strict';

(function () {
  const els = {};
  const state = {
    data: null,
    busy: false,
  };

  document.addEventListener('DOMContentLoaded', init);

  function init() {
    [
      'lunch-loading', 'lunch-gate', 'lunch-room', 'lunch-login-form', 'lunch-password',
      'lunch-password-error', 'lunch-login-submit', 'question-card', 'question-category',
      'question-number', 'question-text', 'question-hint', 'copy-question', 'lunch-pick',
      'lunch-regenerate', 'lunch-swaps', 'lunch-note', 'lunch-announcer',
    ].forEach((id) => {
      els[id] = document.getElementById(id);
    });

    els['lunch-login-form'].addEventListener('submit', onLogin);
    els['lunch-password'].addEventListener('input', onPasswordInput);
    els['lunch-pick'].addEventListener('click', () => requestQuestion(false));
    els['lunch-regenerate'].addEventListener('click', () => requestQuestion(true));
    els['copy-question'].addEventListener('click', onCopyQuestion);

    loadSession();
  }

  async function loadSession() {
    try {
      const data = await FT.api('/api/lunch/session');
      if (data.authenticated) {
        renderRoom(data);
      } else {
        showGate();
      }
    } catch (error) {
      showGate();
      showError(error.message || 'We could not open the lunch room. Please try again.');
    } finally {
      els['lunch-loading'].hidden = true;
    }
  }

  function showGate(message) {
    state.data = null;
    els['lunch-loading'].hidden = true;
    els['lunch-room'].hidden = true;
    els['lunch-gate'].hidden = false;
    if (message) showError(message);
  }

  function onPasswordInput() {
    const input = els['lunch-password'];
    const digits = input.value.replace(/\D/g, '').slice(0, 4);
    if (input.value !== digits) input.value = digits;
    clearError();
    if (digits.length === 4 && !state.busy) {
      els['lunch-login-form'].requestSubmit();
    }
  }

  async function onLogin(event) {
    event.preventDefault();
    if (state.busy) return;
    const password = els['lunch-password'].value.trim();
    if (!/^\d{4}$/.test(password)) {
      showError('Enter the 4-digit password from your host.');
      els['lunch-password'].focus();
      return;
    }

    clearError();
    setBusy(true);
    try {
      const data = await FT.api('/api/lunch/login', {
        method: 'POST',
        body: { password },
      });
      els['lunch-password'].value = '';
      renderRoom(data);
      els['question-card'].focus({ preventScroll: true });
    } catch (error) {
      els['lunch-password'].value = '';
      if (error.code === 'INVALID_PASSWORD') {
        showError('That password does not match. Try again.');
        els['lunch-gate'].classList.remove('is-shaking');
        void els['lunch-gate'].offsetWidth;
        els['lunch-gate'].classList.add('is-shaking');
      } else {
        showError(error.message || 'We could not open the lunch room. Please try again.');
      }
      els['lunch-password'].focus();
    } finally {
      setBusy(false);
    }
  }

  async function requestQuestion(regenerate) {
    if (state.busy || !state.data) return;
    const previousId = state.data.question ? state.data.question.id : null;
    setBusy(true);
    clearError();
    try {
      const data = await FT.api('/api/lunch/question', {
        method: 'POST',
        body: { regenerate },
      });
      const changed = data.question && data.question.id !== previousId;
      renderRoom(data);
      if (changed) {
        announce(data.question);
        animateQuestion();
      }
    } catch (error) {
      if (error.code === 'NOT_AUTHENTICATED') {
        showGate('Your lunch session timed out. Enter the password again.');
      } else if (error.code === 'REGENERATE_LIMIT') {
        if (state.data) state.data.regenerationsRemaining = 0;
        updateRegenerateControl();
        FT.toast('You have used all three regenerations. Ask Maria this one!');
      } else if (error.code === 'RATE_LIMITED') {
        showError(error.message);
        FT.toast(error.message);
      } else {
        FT.toast(error.message || 'Something went wrong. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  function renderRoom(data) {
    state.data = data;
    els['lunch-loading'].hidden = true;
    els['lunch-gate'].hidden = true;
    els['lunch-room'].hidden = false;

    const question = data.question;
    const card = els['question-card'];

    if (question) {
      els['question-category'].textContent = question.category;
      els['question-number'].textContent = `Q${String(question.number).padStart(2, '0')}`;
      els['question-text'].textContent = question.text;
      els['question-hint'].textContent = 'Yours to ask Maria.';
      els['copy-question'].hidden = false;
      card.classList.remove('is-empty');
      els['lunch-pick'].hidden = true;
      els['lunch-regenerate'].hidden = false;
    } else {
      els['question-category'].textContent = 'Ready when you are';
      els['question-number'].textContent = '?';
      els['question-text'].textContent = 'Tap “Pick a question” and we\'ll hand you one that nobody else at the table has.';
      els['question-hint'].textContent = 'One question. Yours to ask.';
      els['copy-question'].hidden = true;
      card.classList.add('is-empty');
      els['lunch-pick'].hidden = false;
      els['lunch-regenerate'].hidden = true;
    }

    updateRegenerateControl();
  }

  function updateRegenerateControl() {
    if (!state.data) return;
    const remaining = Math.max(0, Number(state.data.regenerationsRemaining) || 0);
    const button = els['lunch-regenerate'];
    const swaps = els['lunch-swaps'];
    const note = els['lunch-note'];

    button.disabled = remaining === 0 || state.busy;
    swaps.textContent = remaining === 0
      ? 'no swaps left'
      : `${remaining} ${remaining === 1 ? 'swap' : 'swaps'} left`;
    button.classList.toggle('is-depleted', remaining === 0);

    if (!state.data.question) {
      note.textContent = 'Questions are spread across the table, so everyone asks something different. You can regenerate up to three times.';
    } else if (remaining === 0) {
      note.textContent = 'That is all three regenerations — this one is yours. Go ask Maria.';
    } else {
      note.textContent = `Every guest gets a different question. You have ${remaining} ${remaining === 1 ? 'swap' : 'swaps'} left.`;
    }
  }

  function setBusy(busy) {
    state.busy = busy;
    els['lunch-login-submit'].disabled = busy;
    els['lunch-pick'].disabled = busy;
    if (state.data) updateRegenerateControl();
    else els['lunch-regenerate'].disabled = busy;
    const spinner = els['lunch-login-submit'].querySelector('.spinner');
    if (spinner) spinner.hidden = !busy;
  }

  function animateQuestion() {
    const card = els['question-card'];
    card.classList.remove('is-new');
    void card.offsetWidth;
    card.classList.add('is-new');
    card.focus({ preventScroll: true });
  }

  function announce(question) {
    els['lunch-announcer'].textContent = `New question: ${question.text}`;
  }

  async function onCopyQuestion() {
    if (!state.data || !state.data.question) return;
    try {
      await FT.copyText(state.data.question.text);
      FT.toast('Question copied.');
    } catch {
      FT.toast('Could not copy the question.');
    }
  }

  function showError(message) {
    els['lunch-password-error'].textContent = message;
    els['lunch-password'].setAttribute('aria-invalid', 'true');
  }

  function clearError() {
    els['lunch-password-error'].textContent = '';
    els['lunch-password'].removeAttribute('aria-invalid');
  }
})();
