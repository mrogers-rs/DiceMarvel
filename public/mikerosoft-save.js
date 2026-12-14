// MikeroSoft Games save relay. Load this first, as a plain (non-module) script in <head>:
//   <script src="mikerosoft-save.js" data-game="<launcher id>"></script>
// Played from the MikeroSoft Games home-screen app, a game runs in the launcher's frame, and
// iPhones throw away a framed site's localStorage between launches. This keeps a copy of the
// game's localStorage in the launcher: every change is sent there, and at start-up, if the
// launcher's copy is newer, it is restored and the page reloads once to pick it up.
// Outside the launcher it does nothing.
(function () {
  var LAUNCHER = 'https://mikerosoftgames.pages.dev';
  var script = document.currentScript, GAME = script && script.getAttribute('data-game');
  var framed; try { framed = window.parent !== window; } catch (e) { framed = true; }
  if (!framed || !GAME) return;
  var ls; try { ls = window.localStorage; ls.length; } catch (e) { return; }
  var STAMP = 'mikerosoft.savedAt';
  var proto = Storage.prototype, oSet = proto.setItem, oRemove = proto.removeItem, oClear = proto.clear;
  var ready = false, timer = 0, answered = false;
  var bootStamp = Number(ls.getItem(STAMP) || 0);

  function snapshot() {
    var items = {};
    for (var i = 0; i < ls.length; i++) { var k = ls.key(i); if (k !== STAMP) items[k] = ls.getItem(k); }
    return items;
  }
  function send() {
    clearTimeout(timer); timer = 0;
    if (!ready) return;
    try {
      var t = Date.now();
      oSet.call(ls, STAMP, String(t));
      window.parent.postMessage({ type: 'mikerosoft:save', game: GAME, data: JSON.stringify({ savedAt: t, items: snapshot() }) }, LAUNCHER);
    } catch (e) { /* not in the launcher, or storage blocked */ }
  }
  function changed() { if (ready && !timer) timer = setTimeout(send, 300); }

  proto.setItem = function (k, v) { oSet.call(this, k, v); if (this === ls) changed(); };
  proto.removeItem = function (k) { oRemove.call(this, k); if (this === ls) changed(); };
  proto.clear = function () { oClear.call(this); if (this === ls) changed(); };
  var flush = function () { if (timer) send(); };
  document.addEventListener('visibilitychange', function () { if (document.hidden) flush(); });
  window.addEventListener('pagehide', flush);

  var giveUp = setTimeout(function () { ready = true; }, 3000); // no launcher answered: carry on without it
  window.addEventListener('message', function on(e) {
    var d = e.data;
    if (e.origin !== LAUNCHER || !d || d.type !== 'mikerosoft:data' || d.game !== GAME) return;
    window.removeEventListener('message', on); clearTimeout(giveUp);
    var late = ready; // the game already started without the launcher's copy
    var snap = null; try { snap = JSON.parse(d.data); } catch (err) { /* no copy yet */ }
    // Compare with what this frame had when it started, not with anything written since.
    if (snap && snap.items && Number(snap.savedAt || 0) > bootStamp) {
      // The launcher's copy is newer (this frame's storage was wiped): restore it and restart.
      try {
        ready = false; clearTimeout(timer); timer = 0;
        oClear.call(ls);
        for (var k in snap.items) if (Object.prototype.hasOwnProperty.call(snap.items, k)) oSet.call(ls, k, snap.items[k]);
        var stamp = late ? Date.now() : Number(snap.savedAt);
        oSet.call(ls, STAMP, String(stamp));
        // After a late answer the launcher may hold this page's blank start: send the good copy back, marked newest.
        if (late) window.parent.postMessage({ type: 'mikerosoft:save', game: GAME, data: JSON.stringify({ savedAt: stamp, items: snap.items }) }, LAUNCHER);
        location.reload();
        return;
      } catch (err) { /* storage blocked: play on without it */ }
    }
    ready = true;
    if (ls.length) changed(); // give the launcher a copy of what is here
  });
  try { window.parent.postMessage({ type: 'mikerosoft:load', game: GAME }, LAUNCHER); } catch (e) { ready = true; }
})();
