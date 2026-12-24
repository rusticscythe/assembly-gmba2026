'use strict';

(function () {
  const dialog = document.getElementById('photo-dialog');
  const image = document.getElementById('photo-dialog-image');
  const caption = document.getElementById('photo-dialog-caption');
  const close = document.getElementById('photo-dialog-close');

  if (!dialog || !image || !caption || !close) return;

  document.querySelectorAll('[data-photo]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      image.src = link.href;
      image.alt = link.querySelector('img')?.alt || '';
      caption.textContent = link.dataset.caption || '';
      if (typeof dialog.showModal === 'function') dialog.showModal();
    });
  });

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
})();
