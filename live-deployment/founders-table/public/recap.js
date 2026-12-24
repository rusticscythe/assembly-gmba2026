'use strict';

(function () {
  document.addEventListener('DOMContentLoaded', init);

  function init() {
    const dialog = document.getElementById('photo-dialog');
    if (!dialog) return;
    const image = document.getElementById('photo-dialog-image');
    const caption = document.getElementById('photo-dialog-caption');
    const close = document.getElementById('photo-dialog-close');
    const links = Array.from(document.querySelectorAll('.photo-card__link'));

    links.forEach((link) => {
      link.addEventListener('click', (event) => {
        if (typeof dialog.showModal !== 'function') return;
        event.preventDefault();
        const thumbnail = link.querySelector('img');
        image.src = link.getAttribute('href');
        image.alt = thumbnail ? thumbnail.alt : '';
        caption.textContent = link.dataset.caption || '';
        dialog.showModal();
        close.focus();
      });
    });

    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      image.removeAttribute('src');
    });
  }
})();
