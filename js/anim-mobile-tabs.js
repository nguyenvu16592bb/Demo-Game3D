// anim-mobile-tabs.js — mobile tab switching for the Animation page (v2 layout).
// Tiny and standalone: it ONLY toggles body[data-mtab] (+ .active on the tab
// buttons) and remembers the choice in sessionStorage. All showing/hiding is
// pure CSS in main.css (body.anim-page[data-mtab=...] rules), so the page
// still shows the Xem tab even if this file fails to load. It touches no app
// state and no other page: the tab bar exists only on tools/animation.html.
(function () {
  'use strict';
  var KEY = 'demo3d-anim-mtab';
  var TABS = ['view', 'packs', 'state', 'nav'];
  function current() {
    try {
      var v = sessionStorage.getItem(KEY);
      if (TABS.indexOf(v) >= 0) return v;
    } catch (e) { /* storage unavailable — fall through to the default */ }
    return document.body.getAttribute('data-mtab') || 'view';
  }
  function set(tab) {
    if (TABS.indexOf(tab) < 0) tab = 'view';
    document.body.setAttribute('data-mtab', tab);
    try { sessionStorage.setItem(KEY, tab); } catch (e) { /* ignore */ }
    var btns = document.querySelectorAll('.mobile-tabbar [data-mtab]');
    for (var i = 0; i < btns.length; i++) {
      var on = btns[i].getAttribute('data-mtab') === tab;
      btns[i].classList.toggle('active', on);
      btns[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
  }
  document.addEventListener('DOMContentLoaded', function () {
    set(current());
    var btns = document.querySelectorAll('.mobile-tabbar [data-mtab]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () { set(this.getAttribute('data-mtab')); });
    }
  });
})();
