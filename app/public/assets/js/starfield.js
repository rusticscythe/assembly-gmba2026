/* Drifting starfield + faint constellation lines for the night sections. */
(function () {
  'use strict';

  function init(container, options = {}) {
    if (!container) return null;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    container.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const count = options.count || (window.innerWidth < 700 ? 90 : 170);
    const color = options.color || '247, 228, 178';
    let width = 0;
    let height = 0;
    let dpr = 1;
    let stars = [];
    let raf = 0;
    let running = true;

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function makeStars() {
      stars = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: Math.random() * 1.2 + 0.25,
        a: Math.random() * 0.55 + 0.15,
        speed: Math.random() * 0.012 + 0.002,
        phase: Math.random() * Math.PI * 2,
      }));
    }

    function draw(time) {
      ctx.clearRect(0, 0, width, height);
      const t = time * 0.001;
      for (const star of stars) {
        const alpha = star.a * (0.62 + 0.38 * Math.sin(t * star.speed * 60 + star.phase));
        star.y -= star.speed;
        if (star.y < -2) { star.y = height + 2; star.x = Math.random() * width; }
        ctx.beginPath();
        ctx.fillStyle = `rgba(${color}, ${alpha.toFixed(3)})`;
        ctx.arc(star.x, star.y, star.r, 0, Math.PI * 2);
        ctx.fill();
      }
      if (running && !reduced) raf = requestAnimationFrame(draw);
    }

    resize();
    makeStars();
    draw(0);
    if (!reduced) raf = requestAnimationFrame(draw);

    const onResize = () => { resize(); makeStars(); };
    window.addEventListener('resize', onResize, { passive: true });

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        const visible = entries.some((e) => e.isIntersecting);
        if (visible && !running && !reduced) { running = true; raf = requestAnimationFrame(draw); }
        if (!visible) { running = false; cancelAnimationFrame(raf); }
      }, { threshold: 0 });
      io.observe(container);
    }

    return { destroy() { running = false; cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); } };
  }

  window.Starfield = { init };
}());
