// WR-1895: while the live picture builds, the words over the still stay true: slow, too long, did not load, or cannot. A
// graphics context lost twice before the first picture is not rebuilt again. A classic script: it runs when a module does not.
(function (w) {
  'use strict';
  var d = w.document, stage = d.getElementById('stage'), canvas = d.getElementById('scene');
  var TEXT = {
    slow: 'Still building the live picture. This is a still from the scene.',
    stuck: 'The live picture is taking too long on this device. This is a still from the scene.',
    noload: 'The live picture did not load. This is a still from the scene; reload the page to try again.',
    failed: 'The live picture cannot be drawn here. This is a still from the scene.',
    lost: 'The graphics stopped twice. This is a still from the scene; reload the page to try again.'
  };
  var waited = 0, broken = false, lost = 0, state = '';
  function health() { return w.WA && w.WA.health ? w.WA.health() : null; }
  function live(h) { return !!h && h.firstFrameMs !== null; }
  function say() {
    var h = health();
    if (live(h)) return w.clearInterval(timer);
    if (lost > 1) state = 'lost';
    else if (h && (h.failed || h.errors.length)) state = 'failed';
    else if (broken) state = 'noload';
    else if (h && h.gated) return;
    else if (waited >= 90) state = 'stuck';
    else if (waited >= 30) state = 'slow';
    if (!state) return;
    var m = stage.getElementsByClassName('wa-poster-msg');
    for (var i = 0; i < m.length; i++) if (m[i].textContent !== TEXT[state]) m[i].textContent = TEXT[state];
  }
  var timer = w.setInterval(function () {
    var h = health();
    // Only seconds in which the visitor really waits: not hidden, not paused or off screen, not before the Start button.
    if (!d.hidden && !(h && (h.gated || h.running === false))) waited++;
    say();
  }, 1000);
  w.addEventListener('error', function (e) {
    var src = (e.target && e.target.src) || e.filename || '';
    if (health() || src.indexOf(w.location.origin + '/') !== 0 || !/\.js($|\?)/.test(src)) return;
    broken = true;
    say();
  }, true);
  // Registered before core.js's own listeners, so it can stop the rebuild. A loss in a hidden tab is not held against the page.
  canvas.addEventListener('webglcontextlost', function () { if (!d.hidden && !live(health())) lost++; });
  canvas.addEventListener('webglcontextrestored', function (e) { if (lost > 1 && !live(health())) { e.stopImmediatePropagation(); say(); } });
})(window);
