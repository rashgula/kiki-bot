/* kiki-enhance.js — cursor, page-transition, nav-bubble, scroll-reveal */
(function() {
  'use strict';

  /* ── 1. CUSTOM CURSOR ── */
  const cur = document.createElement('div');
  cur.id = 'kk-cursor';
  document.body.appendChild(cur);
  document.body.classList.add('kk-cursor-on');

  let cx = -200, cy = -200;
  document.addEventListener('mousemove', e => {
    cx = e.clientX; cy = e.clientY;
    cur.style.transform = `translate3d(${cx}px,${cy}px,0)`;
    cur.classList.add('kk-visible');
  });
  document.addEventListener('mouseleave', () => cur.classList.remove('kk-visible'));

  const hoverSels = 'a, button, [role="button"], input, select, textarea, label, .v2-card, .v2-stat, .v2-faq-item summary, .cat-nav-btn, .dash-nav-btn, .cmd-row';
  document.addEventListener('mouseover', e => {
    if (e.target.closest(hoverSels)) cur.classList.add('kk-hover');
  });
  document.addEventListener('mouseout', e => {
    if (e.target.closest(hoverSels)) cur.classList.remove('kk-hover');
  });
  document.addEventListener('mousedown', () => cur.classList.add('kk-click'));
  document.addEventListener('mouseup',   () => cur.classList.remove('kk-click'));

  /* ── 2. PAGE TRANSITION CURTAIN ── */
  const curtain = document.createElement('div');
  curtain.id = 'kk-curtain';
  document.body.appendChild(curtain);

  // Enter: curtain slides up and away
  requestAnimationFrame(() => {
    curtain.classList.add('kk-out');
    requestAnimationFrame(() => {
      curtain.classList.remove('kk-out');
      curtain.classList.add('kk-in');
      setTimeout(() => curtain.classList.remove('kk-in'), 400);
    });
  });

  // Exit: catch internal link clicks
  document.addEventListener('click', e => {
    const a = e.target.closest('a[href]');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript') || a.target === '_blank') return;
    // Only same-origin links
    try {
      const url = new URL(href, location.href);
      if (url.origin !== location.origin) return;
    } catch { return; }
    e.preventDefault();
    curtain.style.transition = 'transform .4s cubic-bezier(.86,0,.07,1)';
    curtain.classList.add('kk-out');
    setTimeout(() => { location.href = href; }, 420);
  });

  /* ── 3. NAV HOVER BUBBLES ── */
  document.querySelectorAll('.wg-nav-link').forEach(link => {
    const text = link.textContent.trim().split('\n')[0].trim();
    if (!text) return;
    const bubble = document.createElement('span');
    bubble.className = 'kk-nav-bubble';
    bubble.textContent = text;
    link.appendChild(bubble);
  });

  /* ── 4. SCROLL REVEAL ── */
  const revealTargets = [
    '.v2-sec', '.v2-stat', '.v2-card', '.v2-faq-item',
    '.v2-layers li', '.v2-demo', '.kiki-hero-card',
    '.v2-cta', '.v2-flow-node', '.wg-trust', '.wg-actions',
    '.v2-named-card',
  ].join(',');

  const revObs = new IntersectionObserver(entries => {
    entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('reveal', 'is-visible');
        revObs.unobserve(e.target);
      }
    });
  }, { threshold: 0.07, rootMargin: '0px 0px -36px 0px' });

  document.querySelectorAll(revealTargets).forEach(el => {
    el.classList.add('reveal');
    revObs.observe(el);
  });
  document.querySelectorAll('.v2-stats').forEach(ul => ul.classList.add('reveal-group'));

  /* ── 5. BACK-TO-TOP BUTTON ── */
  const totop = document.querySelector('.v2-totop');
  if (totop) {
    window.addEventListener('scroll', () => {
      totop.dataset.show = window.scrollY > 400 ? 'true' : 'false';
    }, { passive: true });
    totop.addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  }
})();
