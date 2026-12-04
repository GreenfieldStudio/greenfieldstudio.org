// Candlelit Study: sleep timer, sleep screen, stopped-sound button (WR-1913). Loaded after the page by scene.js.
//   timer:  off on every visit until a time is tapped. The last FADE_S fall evenly in dB to FLOOR_DB, then zero, as
//           AudioParam automation after the limiter; the end is a silent source's onended on the same clock. The
//           deadline is wall time: after an interruption the fade is laid out again from what is left.
//   screen: fades to black and stops drawing; until DIM_AT of that fade the page works as before. With the timer it
//           comes by itself when the last fade begins, once per timer.
// `doc`, `win`, `nav` and `now` (ms) are injectable for tests.
export const TIMES = [30, 45, 60, 0];
export const DEFAULT_MIN = 0; // off
export const FADE_S = 600;
export const FLOOR_DB = -60;
export const SCREEN_S = 4, SCREEN_TIMER_S = 300, DIM_AT = 0.5;
export const STOPPED = 'Sound stopped, tap to resume';
export const ENDED = 'Sleep timer ended. Sound is off.';
export const TITLE = 'Candlelit Study';

// The timer's gain with `left` seconds to go: 1 until the last FADE_S, then linear in dB.
export function gainAt(left) { return left >= FADE_S ? 1 : 10 ** (FLOOR_DB * (1 - Math.max(0, left) / FADE_S) / 20); }

// Lays the fade out on the AudioParam `p` from context time t with `left` seconds to go. A level that differs now is glided
// over at most a second.
export function layFade(p, t, left) {
  const from = p.value, g = Math.min(1, left / 2), mid = left - g;
  p.cancelScheduledValues(t);
  p.setValueAtTime(from, t);
  p.linearRampToValueAtTime(gainAt(mid), t + g);
  if (mid > FADE_S) p.setValueAtTime(1, t + left - FADE_S);
  p.exponentialRampToValueAtTime(gainAt(0), t + left);
  p.setValueAtTime(0, t + left + 0.05);
}

export function mountNight(sound, { doc = document, win = window, nav = navigator, now = () => Date.now() } = {}) {
  if (!sound || !sound.night) return null;
  const el = doc.getElementById('sound');
  let st = null, btn = null, say = null;
  let min = DEFAULT_MIN, deadline = 0, ctx = null, out = null, end = null, stopped = false, shownForTimer = false;
  let cover = null, span = 0, dimmed = false, dimTimer = 0, darkTimer = 0, halted = false;

  const make = (tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    if (tag === 'button') e.type = 'button';
    return e;
  };
  const box = make('div', 'wa-sound-vol wa-modes wa-night', 'Sleep timer ');
  box.style.flexWrap = 'wrap'; box.style.columnGap = '4px'; // on a very narrow phone a button may still go to a second line
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', 'Sleep timer');
  const choices = TIMES.map((m) => {
    const b = make('button', 'wa-btn', m ? `${m} min` : 'Off');
    b.style.cssText = 'padding:0 8px;min-width:44px;justify-content:center'; // Off stays on the first line at 360 px wide
    b.addEventListener('click', () => choose(m));
    box.appendChild(b);
    return b;
  });
  const dim = make('button', 'wa-btn', 'Sleep screen');
  dim.addEventListener('click', () => darken(SCREEN_S));
  const note = make('p', 'wa-sound-status');
  el.append(box, note, dim);

  const left = () => (deadline - now()) / 1000;
  const pagePaused = () => !!(win.WA_CONTROLS && win.WA_CONTROLS.state().paused);

  function describe() {
    choices.forEach((b, i) => {
      const on = TIMES[i] === min;
      b.setAttribute('aria-pressed', String(on));
      b.className = on ? 'wa-btn wa-btn-brass' : 'wa-btn';
    });
    const text = !min ? 'Sleep timer off.'
      : deadline ? `${Math.max(1, Math.ceil(left() / 60))} min left on the timer. It fades over the last ${FADE_S / 60} min.`
        : `Starts with the sound: ${min} min, fading over the last ${FADE_S / 60} min.`;
    if (note.textContent !== text) note.textContent = text;
  }

  // The one place the button's "stopped" state is decided: the sound should be on, the page did not pause it, and the
  // browser's context is not running.
  function render() {
    const silent = !!(st && st.on && ctx && ctx.state !== 'running' && !pagePaused());
    if (silent && !stopped) {
      stopped = true; btn.textContent = STOPPED; btn.setAttribute('aria-pressed', 'false'); say(`${STOPPED}.`);
    } else if (!silent && stopped) {
      stopped = false;
      if (st.on) { // not stopped any more: it runs again, or the visitor paused the page over it
        const runs = ctx.state === 'running';
        btn.textContent = 'Sound off'; btn.setAttribute('aria-pressed', String(runs)); say(runs ? 'Sound is on.' : 'Sound is paused.');
      }
    }
    if (nav.mediaSession && st) nav.mediaSession.playbackState = st.on && ctx && ctx.state === 'running' && !pagePaused() ? 'playing' : 'paused';
    describe();
  }

  function wire() {
    if (!st || !st.nodes || st.ctx === ctx) return;
    ctx = st.ctx; deadline = 0; end = null;
    out = ctx.createGain();
    st.nodes.limiter.disconnect();
    st.nodes.limiter.connect(out);
    out.connect(ctx.destination);
    const mine = ctx;
    ctx.addEventListener('statechange', () => { if (mine === ctx) wake(); });
  }

  function dropEnd() {
    if (!end) return;
    end.onended = null;
    try { end.stop(); } catch { /* already stopped */ }
    end.disconnect(); end = null;
  }

  function lay() {
    if (!deadline || !ctx) return;
    const s = left();
    if (s <= 0.1) { finish(); return; }
    layFade(out.gain, ctx.currentTime, s);
    dropEnd();
    const src = ctx.createConstantSource();
    src.offset.value = 0;
    src.connect(out);
    src.onended = () => { if (src === end) finish(); };
    src.start();
    src.stop(ctx.currentTime + s + 0.1);
    end = src;
  }

  function arm() { deadline = now() + min * 60000; shownForTimer = false; lay(); }

  // Stops the automation where it is; with `to`, glides to that level over a second.
  function hold(to) {
    const t = ctx.currentTime, from = out.gain.value;
    out.gain.cancelScheduledValues(t);
    out.gain.setValueAtTime(from, t);
    if (to !== undefined) out.gain.linearRampToValueAtTime(to, t + 1);
  }

  // No timer and the sound on: full level, whatever an earlier fade or end left on the gain.
  function full() { deadline = 0; dropEnd(); hold(1); }

  // The sound is being switched off: the timer is dropped and the level stays where it is on the way out.
  function disarm() {
    if (!deadline) return;
    deadline = 0; dropEnd(); hold();
  }

  function finish() {
    deadline = 0; dropEnd();
    for (const p of [out.gain, st.nodes.vol.gain]) { p.cancelScheduledValues(ctx.currentTime); p.setValueAtTime(0, ctx.currentTime); }
    st.on = false; st.muted = true; stopped = false;
    btn.textContent = 'Sound on'; btn.setAttribute('aria-pressed', 'false'); say(ENDED);
    ctx.suspend().catch(() => {});
    if (!shownForTimer && !pagePaused()) { shownForTimer = true; darken(SCREEN_S); } // never over a page the visitor paused
    render();
  }

  // The context or the page woke or stopped: an overdue timer ends; a running one is laid out from the wall clock again.
  function wake() {
    if (deadline && left() <= 0.1) { finish(); return; }
    if (deadline && ctx.state === 'running') lay();
    render();
  }

  // Once a second (less often in a hidden page, where nothing here is needed for the fade itself).
  function tick() {
    if (deadline) {
      if (left() <= 0) { finish(); return; }
      if (left() <= FADE_S && !shownForTimer && st.on && !stopped && !pagePaused()) { shownForTimer = true; darken(SCREEN_TIMER_S); }
    }
    render();
  }

  function choose(m) {
    lift();
    min = m;
    if (st && st.on && ctx) { if (m) arm(); else full(); }
    describe();
  }

  function stopDrawing() {
    const h = win.WA && win.WA.health();
    if (!h || h.gated || pagePaused()) return;
    win.WA.pause(); halted = true;
  }

  function darken(seconds) {
    if (cover) { if (dimmed || seconds >= span) return; brighten(); } // a faster fade replaces one still light
    cover = make('button', 'wa-sleep');
    cover.setAttribute('aria-label', 'Sleep screen. Tap to show the scene again.');
    cover.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;margin:0;padding:0;border:0;border-radius:0;'
      + `background:#000;z-index:2147483647;outline:none;pointer-events:none;opacity:0;transition:opacity ${seconds}s linear`;
    cover.addEventListener('click', brighten);
    host().appendChild(cover);
    void cover.offsetWidth; // the browser takes opacity 0 first, so the change to 1 is a fade
    cover.style.opacity = '1';
    span = seconds; dimmed = false;
    dimTimer = win.setTimeout(take, seconds * DIM_AT * 1000);
    darkTimer = win.setTimeout(stopDrawing, seconds * 1000);
  }

  // The page is dimmed now: the cover takes the tap, the scroll, the pointer and the focus.
  function take() {
    dimmed = true;
    Object.assign(cover.style, { pointerEvents: 'auto', touchAction: 'none', cursor: 'none' });
    cover.focus();
  }

  // A control was used through a still light page: that fade is over.
  function lift() { if (!dimmed) brighten(); }

  // Only the fullscreen element's own subtree is shown in fullscreen (older iPad Safari has the prefixed name only).
  function host() { return doc.fullscreenElement || doc.webkitFullscreenElement || doc.body; }
  function rehost() {
    if (!cover) return;
    if (dimmed) { host().appendChild(cover); cover.focus(); return; }
    const s = span; brighten(); darken(s); // moved, it would be black at once: the fade starts again
  }

  function brighten() {
    if (!cover) return;
    win.clearTimeout(dimTimer); win.clearTimeout(darkTimer);
    cover.remove(); cover = null;
    if (halted && !pagePaused()) win.WA.start();
    halted = false;
  }

  // Heard after Pause all's own handler: a pause lifts a light fade; a screen asked for on a paused page stays.
  let was = pagePaused();
  doc.addEventListener('click', () => { const is = pagePaused(); if (is && !was) lift(); was = is; });

  sound.night((parts) => {
    ({ st, btn, say } = parts);
    return {
      // The button (or the space key). A closed context is never reused, whether the sound was on, off or ended by the
      // timer. While stopped: resume inside this gesture, and nothing else.
      tap() {
        lift();
        if (ctx && ctx.state === 'closed') { // it cannot be resumed: forget it, and the same tap starts a new one
          dropEnd(); st.ctx = st.nodes = null; ctx = null; deadline = 0; st.on = false; stopped = false;
          btn.textContent = 'Sound on'; btn.setAttribute('aria-pressed', 'false'); // stays so if the new one fails to start
          return false;
        }
        if (!stopped) return false;
        ctx.resume().catch(() => {}); // not awaited: it may never settle during a phone call
        return true;
      },
      // After every toggle: on starts a timer (if one is chosen), off drops it.
      changed() {
        wire();
        if (st.on && ctx) { if (!min) full(); else if (!deadline) arm(); }
        else if (ctx) disarm();
        render();
      },
    };
  });
  wire();
  if (min && st.on && !st.starting && ctx) arm(); // the sound was switched on before this file arrived
  render();
  win.setInterval(tick, 1000);
  doc.addEventListener('visibilitychange', () => { if (ctx) wake(); });
  doc.addEventListener('fullscreenchange', rehost);
  doc.addEventListener('webkitfullscreenchange', rehost);
  if (nav.mediaSession && win.MediaMetadata) nav.mediaSession.metadata = new win.MediaMetadata({ title: TITLE, artist: 'Greenfield Ambience' });

  return {
    choose, darken, brighten, tick,
    state: () => ({ minutes: min, left: deadline ? left() : null, stopped, dark: !!cover, halted }),
  };
}
