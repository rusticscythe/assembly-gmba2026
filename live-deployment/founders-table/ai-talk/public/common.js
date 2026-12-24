'use strict';

(function () {
  const FT = (window.FT = window.FT || {});
  const TIME_ZONE = 'Asia/Shanghai';

  FT.api = async function api(path, options) {
    const config = Object.assign({ method: 'GET', headers: {} }, options || {});
    config.headers = Object.assign({ Accept: 'application/json' }, config.headers || {});
    if (config.body && typeof config.body !== 'string') {
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(config.body);
    }
    config.credentials = 'same-origin';

    let response;
    try {
      response = await fetch(path, config);
    } catch {
      const error = new Error('We could not reach the server. Check your connection and try again.');
      error.code = 'NETWORK';
      throw error;
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      // Some endpoints intentionally return no JSON (for example CSV).
    }

    if (!response.ok || (payload && payload.ok === false)) {
      const detail = payload && payload.error ? payload.error : {};
      const error = new Error(detail.message || 'Something went wrong. Please try again.');
      error.code = detail.code || 'ERROR';
      error.field = detail.field;
      error.status = response.status;
      throw error;
    }

    return payload;
  };

  FT.formatDate = function formatDate(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  };

  FT.formatTime = function formatTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  };

  FT.formatDateTime = function formatDateTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  };

  FT.formatLongDate = function formatLongDate(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(iso));
  };

  FT.formatFullDateTime = function formatFullDateTime(iso) {
    if (!iso) return '';
    return new Intl.DateTimeFormat('en-US', {
      timeZone: TIME_ZONE,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(iso));
  };

  FT.formatWindow = function formatWindow(opensAt, closesAt) {
    return `${FT.formatDateTime(opensAt)} – ${FT.formatDateTime(closesAt)}`;
  };

  FT.countdownParts = function countdownParts(milliseconds) {
    const total = Math.max(0, Math.floor(milliseconds / 1000));
    return {
      days: Math.floor(total / 86400),
      hours: Math.floor((total % 86400) / 3600),
      minutes: Math.floor((total % 3600) / 60),
      seconds: total % 60,
    };
  };

  FT.pad = function pad(value) {
    return String(value).padStart(2, '0');
  };

  FT.store = {
    getToken() {
      try {
        return window.localStorage.getItem('ft_ai_manage_token') || '';
      } catch {
        return '';
      }
    },
    setToken(token) {
      try {
        window.localStorage.setItem('ft_ai_manage_token', token);
      } catch {
        // Private browsing can block storage; the link still works manually.
      }
    },
    clearToken() {
      try {
        window.localStorage.removeItem('ft_ai_manage_token');
      } catch {
        // Ignore.
      }
    },
  };

  FT.toast = function toast(message) {
    const node = document.getElementById('toast');
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    window.clearTimeout(FT._toastTimer);
    FT._toastTimer = window.setTimeout(() => {
      node.hidden = true;
    }, 3200);
  };

  FT.copyText = async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.classList.add('sr-only');
    document.body.appendChild(textarea);
    textarea.select();
    const copied = document.execCommand('copy');
    textarea.remove();
    if (!copied) throw new Error('Copy failed');
  };

  FT.setButtonLoading = function setButtonLoading(button, loading, idleLabel) {
    if (!button) return;
    const label = button.querySelector('.btn__label');
    const spinner = button.querySelector('.spinner');
    button.disabled = loading;
    if (label) {
      if (!label.dataset.idle) label.dataset.idle = idleLabel || label.textContent;
      label.textContent = loading ? 'Working…' : label.dataset.idle;
    }
    if (spinner) spinner.hidden = !loading;
  };

  FT.clearFieldError = function clearFieldError(input, errorNode) {
    if (input) input.removeAttribute('aria-invalid');
    if (errorNode) errorNode.textContent = '';
  };

  FT.showFieldError = function showFieldError(input, errorNode, message) {
    if (input) input.setAttribute('aria-invalid', 'true');
    if (errorNode) errorNode.textContent = message;
  };

  FT.escapeHtml = function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
})();
