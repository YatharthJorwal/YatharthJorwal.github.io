/* ============================================================================
   fx.js · shared motion layer for the Graphite theme (Yatharth Webs)
   Classic script, no dependencies. Load on any page with:
       <script src="assets/fx.js" defer></script>
   It is safe to load twice (second run is a no-op) and does nothing harmful on
   pages that have none of the hooks. All styling lives in assets/styles.css
   (section 17); this file only sets CSS variables and toggles classes.

   HOOKS (attributes you put in the HTML)
   data-spot             Cursor spotlight. Sets --mx, --my in px relative to the element's top-left
                         corner (e.g. "214.0px") and toggles .is-spot.
   data-magnetic[="k"]   Element is pulled towards the pointer. Sets --tx, --ty (px, max 12 / 8) and
                         toggles .is-magnetic. k = strength 0..1, default 0.3.
   .reveal               Gets class "in" when it scrolls into view (and "is-revealing" for the length
                         of the entrance). Coexists with a page's own IntersectionObserver.
     data-reveal="up|left|right|flip|zoom"   entrance style (CSS only, default up)
     data-delay="ms"                         delay for this element
     data-stagger="ms"   On a parent: cascade step for its .reveal descendants (default 70, 0 = off).
                         Without it, .reveal siblings that enter together still cascade by 70ms.
   data-parallax="0.15"  Slow vertical drift on scroll. Sets --plx (px). Positive = lags behind the
                         page (feels further away), negative = moves ahead. Range -1..1.
   .steps                Gets class "go" when 35% visible (timeline fill).
   .nav                  Gets class "is-scrolled" once the page is scrolled.
   <html>                Gets class "fx" (script is running) and "fx-fine" (fine pointer + motion ok).

   RULES
   Spotlight and magnetic run only when (hover:hover) and (pointer:fine) matches and
   prefers-reduced-motion is off. With reduced motion every .reveal is shown at once and nothing moves.

   API
   window.FX.refresh()   Re-scan the page for hooks. Called automatically (MutationObserver) when
                         scripts add elements, so you rarely need it.
   ========================================================================== */
(() => {
  'use strict';
  if (window.FX && typeof window.FX.refresh === 'function') return; // already running

  const doc = document, root = doc.documentElement;
  const mq = q => (window.matchMedia ? window.matchMedia(q) : { matches: false });
  const mqFine = mq('(hover:hover) and (pointer:fine)');
  const mqReduce = mq('(prefers-reduced-motion: reduce)');
  const onMQ = (m, fn) => {
    if (m.addEventListener) m.addEventListener('change', fn);
    else if (m.addListener) m.addListener(fn);
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const num = (v, d) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
  const reduced = () => mqReduce.matches;
  const interactive = () => mqFine.matches && !mqReduce.matches;
  const hasIO = 'IntersectionObserver' in window;

  /* ------------------------------------------------------------ reveal --- */
  const seenReveal = new WeakSet(), seenSteps = new WeakSet(), seenPlx = new WeakSet();
  let revealIO = null, stepsIO = null, plxIO = null;

  function show(el, delay) {
    if (reduced()) { el.classList.add('in'); return; }
    el.style.setProperty('--rv-delay', delay + 'ms');
    el.classList.add('is-revealing', 'in');
    setTimeout(() => {
      el.classList.remove('is-revealing');
      el.style.removeProperty('--rv-delay');
    }, delay + 1000);
  }

  function onReveal(entries) {
    const groups = new Map();
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const el = en.target;
      const vh = en.rootBounds ? en.rootBounds.height : window.innerHeight;
      /* wait for 12% (same as the pages' own observers) unless the element is too tall to ever get there */
      if (en.intersectionRatio < 0.12 && en.boundingClientRect.height * 0.12 < vh * 0.9) continue;
      revealIO.unobserve(el);
      let delay;
      if (el.hasAttribute('data-delay')) {
        delay = clamp(num(el.getAttribute('data-delay'), 0), 0, 3000);
      } else {
        const host = el.closest('[data-stagger]');
        const step = host ? clamp(num(host.getAttribute('data-stagger'), 70), 0, 400) : 70;
        const key = host || el.parentElement || el;
        const i = groups.get(key) || 0;
        groups.set(key, i + 1);
        delay = Math.min(i * step, 490);
      }
      show(el, delay);
    }
  }

  function onSteps(entries) {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      en.target.classList.add('go');
      stepsIO.unobserve(en.target);
    }
  }

  /* ---------------------------------------------------------- parallax --- */
  const plxLive = new Set(), plxNow = new WeakMap();

  function onPlx(entries) {
    for (const en of entries) {
      if (en.isIntersecting) plxLive.add(en.target); else plxLive.delete(en.target);
    }
    if (plxLive.size && !reduced()) updateParallax();
  }

  function updateParallax() {
    if (!plxLive.size) return;
    const vh = window.innerHeight, half = vh / 2, writes = [];
    const y = window.scrollY || root.scrollTop || 0;
    const lastRef = Math.max(half, root.scrollHeight - half);
    plxLive.forEach(el => {                                   // read phase
      if (!el.isConnected) { plxLive.delete(el); return; }
      const r = el.getBoundingClientRect();
      const speed = clamp(num(el.getAttribute('data-parallax'), 0.15), -1, 1);
      /* natural centre in page coordinates (without the offset we applied ourselves) */
      const centre = r.top - (plxNow.get(el) || 0) + r.height / 2 + y;
      /* offset is zero when the element sits mid-screen. Elements that can never get there (top of the
         first screen, bottom of the last) are anchored to the page start / end, so they rest in place. */
      const ref = Math.min(Math.max(centre, half), lastRef);
      writes.push([el, clamp((y + half - ref) * speed, -140, 140)]);
    });
    for (const [el, v] of writes) {                           // write phase
      plxNow.set(el, v);
      el.style.setProperty('--plx', v.toFixed(1) + 'px');
    }
  }

  function clearParallax() {
    doc.querySelectorAll('[data-parallax]').forEach(el => {
      plxNow.delete(el);
      el.style.removeProperty('--plx');
    });
  }

  /* ------------------------------------------------ pointer: spot/magnet --- */
  let px = -1, py = -1, pTarget = null, pQueued = false, hasPointer = false;
  let spotEl = null, spotRect = null;
  let magEl = null, magRect = null, magK = 0.3;

  function setSpot(el) {
    if (el !== spotEl) {
      if (spotEl) spotEl.classList.remove('is-spot');
      spotEl = el; spotRect = null;
      if (el) el.classList.add('is-spot');
    }
    if (!el) return;
    const r = spotRect || (spotRect = el.getBoundingClientRect());
    el.style.setProperty('--mx', (px - r.left).toFixed(1) + 'px');
    el.style.setProperty('--my', (py - r.top).toFixed(1) + 'px');
  }

  function releaseMagnet(el) {
    el.classList.remove('is-magnetic');
    el.style.setProperty('--tx', '0px');
    el.style.setProperty('--ty', '0px');
  }

  function setMagnet(el) {
    if (el !== magEl) {
      if (magEl) releaseMagnet(magEl);
      magEl = el; magRect = null;
      if (el) {
        el.classList.add('is-magnetic');
        magK = clamp(num(el.getAttribute('data-magnetic'), 0.3), 0, 1);
      }
    }
    if (!el) return;
    /* rect is cached on entry (before the pull is applied) so the pull does not feed back into itself */
    const r = magRect || (magRect = el.getBoundingClientRect());
    el.style.setProperty('--tx', clamp((px - (r.left + r.width / 2)) * magK, -12, 12).toFixed(1) + 'px');
    el.style.setProperty('--ty', clamp((py - (r.top + r.height / 2)) * magK, -8, 8).toFixed(1) + 'px');
  }

  function dropPointer() {
    setSpot(null); setMagnet(null);
    hasPointer = false; pTarget = null;
  }

  function pointerFrame() {
    pQueued = false;
    if (!hasPointer) return;
    if (!interactive()) { dropPointer(); return; }
    const t = pTarget && pTarget.nodeType === 1 && pTarget.isConnected ? pTarget : null;
    setSpot(t ? t.closest('[data-spot]') : null);
    setMagnet(t ? t.closest('[data-magnetic]') : null);
  }

  function onPointerMove(e) {
    if (e.pointerType === 'touch') return;
    px = e.clientX; py = e.clientY; pTarget = e.target; hasPointer = true;
    if (!pQueued) { pQueued = true; requestAnimationFrame(pointerFrame); }
  }

  /* ------------------------------------------------------------ scroll --- */
  let scrollQueued = false, nav = null;

  /* things that depend on where the page is scrolled to */
  function syncScroll() {
    const y = window.scrollY || root.scrollTop || 0;
    if (nav) nav.classList.toggle('is-scrolled', y > 8);
    if (!reduced()) updateParallax();
  }

  function scrollFrame() {
    scrollQueued = false;
    syncScroll();
    /* content moved under a still pointer: cached boxes are stale */
    if (magEl) setMagnet(null);
    if (spotEl) { spotRect = null; setSpot(spotEl); }
  }

  function queueScroll() {
    if (!scrollQueued) { scrollQueued = true; requestAnimationFrame(scrollFrame); }
  }

  /* ----------------------------------------------------------- refresh --- */
  let refreshQueued = false, ready = false;

  function refresh() {
    refreshQueued = false;
    if (!ready || !doc.body) return;   // called before the DOM is parsed: init() will scan
    const still = reduced();

    doc.querySelectorAll('.reveal:not(.in)').forEach(el => {
      if (still || !revealIO) { el.classList.add('in'); return; }
      if (!seenReveal.has(el)) { seenReveal.add(el); revealIO.observe(el); }
    });
    doc.querySelectorAll('.steps:not(.go)').forEach(el => {
      if (still || !stepsIO) { el.classList.add('go'); return; }
      if (!seenSteps.has(el)) { seenSteps.add(el); stepsIO.observe(el); }
    });
    if (plxIO) doc.querySelectorAll('[data-parallax]').forEach(el => {
      if (!seenPlx.has(el)) { seenPlx.add(el); plxIO.observe(el); }
    });

    nav = doc.querySelector('.nav');
    syncScroll();
  }

  function queueRefresh() {
    if (!refreshQueued) { refreshQueued = true; requestAnimationFrame(refresh); }
  }

  /* -------------------------------------------------------------- init --- */
  function syncMode() {
    root.classList.toggle('fx-fine', interactive());
    if (!interactive()) dropPointer();
    if (reduced()) clearParallax();
    refresh();
  }

  function init() {
    ready = true;
    root.classList.add('fx');
    if (hasIO) {
      revealIO = new IntersectionObserver(onReveal, { threshold: [0, 0.12] });
      stepsIO = new IntersectionObserver(onSteps, { threshold: 0.35 });
      plxIO = new IntersectionObserver(onPlx, { rootMargin: '25% 0px 25% 0px' });
    }
    syncMode();

    doc.addEventListener('pointermove', onPointerMove, { passive: true });
    root.addEventListener('pointerleave', dropPointer);
    /* an iframe swallows pointer events, so nothing would tell us the pointer left a hovered element */
    doc.addEventListener('pointerover', e => { if (e.target && e.target.tagName === 'IFRAME') dropPointer(); }, { passive: true });
    window.addEventListener('blur', dropPointer);
    window.addEventListener('scroll', queueScroll, { passive: true });
    window.addEventListener('resize', queueScroll, { passive: true });
    window.addEventListener('pageshow', e => { if (e.persisted) syncMode(); });
    onMQ(mqFine, syncMode);
    onMQ(mqReduce, syncMode);

    /* pages build cards from scripts after load: pick those up without anyone having to call refresh() */
    if ('MutationObserver' in window) {
      new MutationObserver(list => {
        for (const m of list) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) { queueRefresh(); return; }
          }
        }
      }).observe(doc.body, { childList: true, subtree: true });
    }
  }

  window.FX = { refresh };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
