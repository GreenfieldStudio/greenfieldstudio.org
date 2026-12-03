// WR-1895: while the live picture builds, the words over the still stay true: slow, too long, or cannot. A phone that loses
// its graphics twice before the first picture is not rebuilt again. A classic script: it also runs when a module does not.
(function (w) {
  'use strict';
  var d = w.document, stage = d.getElementById('stage'), canvas = d.getElementById('scene');
  var TEXT = {
    slow: 'Still building the live picture. This is a still from the scene; the sound below already works.',
    stuck: 'The live picture is taking too long on this device. This is a still from the scene; the sound below works.',
    failed: 'This device cannot draw the live picture. This is a still from the scene.'
  };
  var waited = 0, broken = false, lost = 0, state = '';
  function health() { return w.WA && w.WA.health ? w.WA.health() : null; }
  function live(h) { return !!h && h.firstFrameMs !== null; }
  function say() {
    var h = health();
    if (live(h)) return w.clearInterval(timer);
    if (broken || lost > 1 || (h && (h.failed || h.errors.length))) state = 'failed';
    else if (waited >= 90) state = 'stuck';
    else if (waited >= 30) state = 'slow';
    if (!state) return;
    var m = stage.getElementsByClassName('wa-poster-msg');
    for (var i = 0; i < m.length; i++) if (m[i].textContent !== TEXT[state]) m[i].textContent = TEXT[state];
  }
  var timer = w.setInterval(function () {
    var h = health();
    if (!d.hidden && !(h && h.gated)) waited++;   // seconds the visitor has really waited
    say();
  }, 1000);
  w.addEventListener('error', function (e) {
    var src = (e.target && e.target.src) || e.filename || '';
    if (health() || src.indexOf(w.location.origin + '/') !== 0 || !/\.js($|\?)/.test(src)) return;
    broken = true;
    say();
  }, true);
  // Registered before core.js's own listeners, so it can stop the rebuild.
  canvas.addEventListener('webglcontextlost', function () { if (!live(health())) lost++; });
  canvas.addEventListener('webglcontextrestored', function (e) { if (lost > 1 && !live(health())) { e.stopImmediatePropagation(); say(); } });
})(window);
