// The words over the still stay true until the live picture draws. A classic script: it runs when a module does not.
(function (w) {
  'use strict';
  var d = w.document, stage = d.getElementById('stage'), canvas = d.getElementById('scene');
  var TEXT = {
    slow: 'Still building the live picture. This is a still from the scene.',
    stuck: 'The live picture is taking too long on this device. This is a still from the scene.',
    noload: 'The live picture did not load. This is a still from the scene; reload the page to try again.',
    failed: 'The live picture cannot be drawn here. This is a still from the scene.',
    lost: 'The graphics stopped twice. This is a still from the scene; reload the page to try again.',
    paused: 'Paused. This is a still from the scene; press Resume for the live picture.'
  };
  var waited = 0, broken = false, lost = 0, down = false, state = '';
  function health() { return w.WA && w.WA.health ? w.WA.health() : null; }
  function live(h) { return !!h && h.firstFrameMs !== null; }
  function put(text) {   // '' takes back the paused words only
    var m = stage.getElementsByClassName('wa-poster-msg');
    for (var i = 0; i < m.length; i++) if (m[i].textContent !== text && (text || m[i].textContent === TEXT.paused)) m[i].textContent = text;
  }
  function say() {
    var h = health(), c = w.WA_CONTROLS;
    if (live(h)) return w.clearInterval(timer);
    if (lost > 1) state = 'lost';
    else if (h && (h.failed || h.errors.length)) state = 'failed';
    else if (broken) state = 'noload';
    // Paused: nothing is being built.
    else if (c && c.state().paused && h && !h.running && !down && !stage.getElementsByClassName('wa-start').length) return put(TEXT.paused);
    else if (down || (h && h.gated)) return;   // a lost context: core.js's own words stand until it is back
    else if (waited >= 90) state = 'stuck';
    else if (waited >= 30) state = 'slow';
    put(state ? TEXT[state] : '');
  }
  w.addEventListener('click', say);
  var timer = w.setInterval(function () {
    var h = health();
    // Count only seconds in which the visitor really waits.
    if (!d.hidden && !(h && (h.gated || h.running === false))) waited++;
    say();
  }, 1000);
  w.addEventListener('error', function (e) {
    var src = (e.target && e.target.src) || e.filename || '';
    // shared/funnel.js is optional: its failure says nothing about the picture.
    if (health() || src.indexOf(w.location.origin + '/') !== 0 || !/\.js($|\?)/.test(src) || /\/shared\/funnel\.js($|\?)/.test(src)) return;
    broken = true;
    say();
  }, true);
  // Registered before core.js's own listeners, so it can stop the rebuild. A loss in a hidden tab is not held against the page.
  canvas.addEventListener('webglcontextlost', function () { down = true; if (!d.hidden && !live(health())) lost++; });
  canvas.addEventListener('webglcontextrestored', function (e) { down = false; if (lost > 1 && !live(health())) { e.stopImmediatePropagation(); say(); } });
})(window);
