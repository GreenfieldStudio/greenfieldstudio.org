/* Greenfield Studio — the only script on the site. Progressive enhancement only:
   without it every Play button is a plain link to the full-page game, every video
   shows its poster, and nothing is lost but the inline stage. */
(() => {
  'use strict';

  /* One-line switch. When set (e.g. to a portal page), every Play button on the site
     links there instead of embedding /play/ — for the day a publishing deal wants the
     browser version to live elsewhere. null = play here, on greenfieldstudio.org. */
  const PLAY_OVERRIDE = null;

  const mq = (q) => window.matchMedia && window.matchMedia(q).matches;
  const reducedMotion = mq('(prefers-reduced-motion: reduce)');
  const saveData = !!(navigator.connection && navigator.connection.saveData);

  /* Touch-first or small screens get the full page: the game locks orientation,
     requests fullscreen on first touch and handles portrait itself, all of which
     work better top-level than inside an iframe in a scrolling page. */
  const wantsFullPage = () => mq('(pointer: coarse)') || window.innerWidth < 820 || window.innerHeight < 480;

  if (PLAY_OVERRIDE) {
    // Every link into the game (any Play button, any query string), not only the stage's own.
    document.querySelectorAll('a[href]').forEach((a) => {
      const u = new URL(a.getAttribute('href'), location.href);
      if (u.origin !== location.origin || !/\/play\/(index\.html)?$/.test(u.pathname)) return;
      a.href = PLAY_OVERRIDE;
      a.target = '_blank';
      a.rel = 'noopener';
    });
  }

  // ── ambient video loops: start only when on screen, never under reduced motion ──
  const loops = [...document.querySelectorAll('video[data-autoplay]')];
  const armed = new WeakSet();
  const arm = (v) => {
    if (armed.has(v)) return;
    armed.add(v);
    v.querySelectorAll('source[data-src]').forEach((s) => { s.src = s.dataset.src; });
    v.load();
  };
  if (loops.length && !reducedMotion && !saveData && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const v = e.target;
        if (e.isIntersecting) {
          arm(v);
          const p = v.play();
          if (p && p.catch) p.catch(() => {});
        } else if (!v.paused) {
          v.pause();
        }
      }
    }, { threshold: 0.25 });
    // Wait for load so the loops never compete with the page's own first paint.
    const start = () => loops.forEach((v) => io.observe(v));
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start, { once: true });
  }

  // ── the stage: one click swaps the loop for the live game ──────────────────────
  document.querySelectorAll('[data-stage-wrap]').forEach((wrap) => {
    const stage = wrap.querySelector('[data-stage]');
    const play = wrap.querySelector('[data-play]');
    const veil = wrap.querySelector('[data-veil]');
    if (!stage || !play) return;
    const src = stage.dataset.playSrc || play.getAttribute('href');
    let frame = null;

    const open = () => {
      if (frame) return;
      frame = document.createElement('iframe');
      frame.src = src;
      frame.title = 'Minigolf Pro — playable game';
      frame.allow = 'fullscreen; autoplay; gamepad; clipboard-write';
      frame.setAttribute('allowfullscreen', '');
      stage.appendChild(frame);
      stage.classList.add('is-playing');
      wrap.classList.add('is-playing');
      stage.querySelectorAll('video').forEach((v) => v.pause());
      // Keyboard players land in the game, not on the page behind it.
      frame.addEventListener('load', () => { try { frame.focus(); } catch (_) {} }, { once: true });
    };

    const close = () => {
      if (!frame) return;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      frame.remove();
      frame = null;
      stage.classList.remove('is-playing');
      wrap.classList.remove('is-playing');
      play.focus();
    };

    const onPlay = (e) => {
      if (PLAY_OVERRIDE || wantsFullPage()) return; // let the link navigate
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new-tab intents
      e.preventDefault();
      open();
    };
    play.addEventListener('click', onPlay);
    // The whole stage is a target, not just the button.
    if (veil) veil.addEventListener('click', (e) => { if (e.target === veil) { if (PLAY_OVERRIDE || wantsFullPage()) location.href = play.href; else open(); } });

    wrap.querySelector('[data-close]')?.addEventListener('click', close);
    wrap.querySelector('[data-fullscreen]')?.addEventListener('click', () => {
      const el = frame || stage;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        const r = req.call(el);
        if (r && r.catch) r.catch(() => { window.open(src, '_blank', 'noopener'); });
      } else {
        window.open(src, '_blank', 'noopener');
      }
    });
    // Warm the game's entry files on hover/focus intent, so the click feels instant.
    let warmed = false;
    const warm = () => {
      if (warmed || PLAY_OVERRIDE || saveData || wantsFullPage()) return;
      warmed = true;
      const base = new URL(src, location.href);
      fetch(base, { credentials: 'same-origin' })
        .then((r) => (r.ok ? r.text() : ''))
        .then((html) => {
          if (!html) return;
          const doc = new DOMParser().parseFromString(html, 'text/html');
          doc.querySelectorAll('script[type="module"][src], link[rel="modulepreload"][href], link[rel="stylesheet"][href]').forEach((el) => {
            const url = new URL(el.getAttribute('src') || el.getAttribute('href'), base);
            if (url.origin !== base.origin) return; // the game's own files only: this page's policy blocks a third-party prefetch
            const l = document.createElement('link');
            l.rel = 'prefetch';
            l.href = url.href;
            document.head.appendChild(l);
          });
        })
        .catch(() => {});
    };
    play.addEventListener('pointerenter', warm, { once: true });
    play.addEventListener('focus', warm, { once: true });
    wrap._gs = { open, warm };
  });

  // ── "Play" buttons outside a stage (e.g. the hero): bring the stage into view and start it ──
  const firstStage = document.querySelector('[data-stage-wrap]');
  document.querySelectorAll('[data-play-jump]').forEach((btn) => {
    btn.addEventListener('pointerenter', () => firstStage && firstStage._gs && firstStage._gs.warm(), { once: true });
    btn.addEventListener('click', (e) => {
      if (PLAY_OVERRIDE || wantsFullPage() || !firstStage || !firstStage._gs) return; // plain link to /play/
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      firstStage._gs.open(); // open first: the stage changes shape, and we centre the final box
      firstStage.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
    });
  });

  // ── a video with a branded play button instead of the browser's control bar ──
  // Without JS the <video> keeps its native controls; with it, the controls return on play.
  document.querySelectorAll('[data-video]').forEach((box) => {
    const v = box.querySelector('video');
    const btn = box.querySelector('[data-video-play]');
    if (!v || !btn) return;
    v.controls = false;
    btn.hidden = false;
    btn.addEventListener('click', () => {
      btn.hidden = true;
      v.controls = true;
      const p = v.play();
      if (p && p.catch) p.catch(() => {});
      v.focus();
    });
  });

  // ── a film's own page: one click swaps the poster for YouTube's privacy-enhanced player, in place ──
  // Nothing is requested from YouTube before the click. A chapter link starts the same player at
  // that moment; without JS (or with a modified click) every one of these is a plain link to YouTube.
  const embed = document.querySelector('a[data-embed]');
  if (embed && /^[A-Za-z0-9_-]{11}$/.test(embed.dataset.embed)) {
    const play = (start) => {
      const f = document.createElement('iframe');
      f.src = `https://www.youtube-nocookie.com/embed/${embed.dataset.embed}?autoplay=1&rel=0&playsinline=1${start ? `&start=${start}` : ''}`;
      f.title = embed.dataset.filmTitle || 'Greenfield Ambience film';
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.setAttribute('allowfullscreen', '');
      f.referrerPolicy = 'strict-origin-when-cross-origin'; // YouTube refuses embeds with no referrer
      embed.replaceChildren(f);
      embed.classList.add('is-playing');
      embed.removeAttribute('href'); // the frame, not a link, from here on
      embed.removeAttribute('aria-label');
      f.focus(); // keyboard focus was on the link that just turned into the frame
    };
    const plain = (e) => e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
    embed.addEventListener('click', (e) => { if (plain(e) || embed.classList.contains('is-playing')) return; e.preventDefault(); play(0); });
    document.querySelectorAll('.chapters a[data-start]').forEach((a) => a.addEventListener('click', (e) => {
      if (plain(e)) return;
      e.preventDefault();
      play(Number(a.dataset.start) || 0);
      embed.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'center' });
    }));
  }

  // ── films and Shorts: a click opens YouTube's privacy-enhanced player in a dialog ──
  // Nothing is requested from YouTube until someone presses one; closing the dialog
  // removes the player. Without JS (or <dialog>), each card is a plain link to YouTube.
  const films = document.querySelectorAll('a[data-film]');
  const dlg = document.querySelector('[data-player]');
  if (films.length && dlg && typeof dlg.showModal === 'function') {
    const slot = dlg.querySelector('[data-player-frame]');
    const title = dlg.querySelector('[data-player-title]');
    const watch = dlg.querySelector('[data-player-watch]');
    let opener = null;
    dlg.addEventListener('close', () => { slot.textContent = ''; delete dlg.dataset.shape; if (opener) opener.focus(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // the backdrop
    dlg.querySelector('[data-player-close]').addEventListener('click', () => dlg.close());
    films.forEach((a) => a.addEventListener('click', (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // new-tab intents
      const id = a.dataset.film;
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return;
      e.preventDefault();
      opener = a;
      const f = document.createElement('iframe');
      f.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
      f.title = a.dataset.filmTitle || 'Greenfield Studio video';
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.setAttribute('allowfullscreen', '');
      f.referrerPolicy = 'strict-origin-when-cross-origin'; // YouTube refuses embeds with no referrer
      slot.appendChild(f);
      title.textContent = f.title;
      watch.href = a.href;
      if (a.dataset.filmShape === 'short') dlg.dataset.shape = 'short'; // a portrait frame
      dlg.showModal();
    }));
  }
})();
