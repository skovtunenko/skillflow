  // Owns the page's status messages: the toast, the Scenario live region, and the tooltip of a control. They join the body after review-ui.js's dialog.
  var tipEl = el('div', 'tip'); tipEl.id = 'sf-tip'; tipEl.setAttribute('role', 'tooltip'); tipEl.popover = 'manual'; onBody(tipEl);
  var tipFor = null, tipSaid = null, wantsTip = null, tipByFocus = null, tipTimer = null, tipWarm = 0;
  var NEXT_TIP_WITHOUT_WAIT_MS = 400, CROSSING_ONTO_TIP_MS = 120, ONLY_PASSING_OVER_MS = 450;
  function tipText(t) { return t.dataset.tip || (t.textContent.trim() ? '' : t.getAttribute('aria-label')) || ''; }
  function showTip(t) {
    var text = t.isConnected ? tipText(t) : '';
    if (!text) return;
    tipEl.textContent = text;
    tipFor = t; tipSaid = t.matches('label') && t.control || t;
    if (text !== t.getAttribute('aria-label')) tipSaid.setAttribute('aria-describedby', tipEl.id);
    tipEl.showPopover();
    var r = t.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight, vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    tipEl.style.left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8)) + 'px';
    tipEl.style.top = (r.bottom + 6 + h > vh - 8 ? r.top - h - 6 : r.bottom + 6) + 'px';
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (!tipFor) return;
    if (tipSaid.getAttribute('aria-describedby') === tipEl.id) tipSaid.removeAttribute('aria-describedby');
    tipFor = null; tipWarm = Date.now() + NEXT_TIP_WITHOUT_WAIT_MS; tipEl.hidePopover();
  }
  function aimTip(t, now) {
    if (t === wantsTip) return;
    wantsTip = t; clearTimeout(tipTimer);
    tipTimer = setTimeout(function () { hideTip(); if (t) showTip(t); }, now ? 0 : tipFor ? CROSSING_ONTO_TIP_MS : t && Date.now() > tipWarm ? ONLY_PASSING_OVER_MS : 0);
  }
  function tipOf(e) { return tipEl.contains(e.target) ? tipFor : e.target.closest('[data-tip],button[aria-label]'); }
  listen(document, 'pointerover', function (e) { if (e.pointerType !== 'touch' && !e.buttons) aimTip(tipOf(e)); });
  listen(document, 'focusin', function (e) { var t = tipOf(e); if (t && e.target.matches(':focus-visible')) { tipByFocus = t; aimTip(t, true); } });
  listen(document, 'focusout', function () { if (wantsTip === tipByFocus) aimTip(null, true); tipByFocus = null; });
  listen(document, 'pointerdown', hideTip);
  listen(document, 'keydown', function (e) { if (e.key === 'Escape') hideTip(); else if (e.key === 'Tab' && !tipFor) wantsTip = null; });
  listen(document, 'scroll', hideTip, { capture: true, passive: true });
  var toastTimer = null;
  var toastEl = el('div', 'toast'); toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'polite');
  onBody(toastEl);
  var scnLive = el('div', 'vh'); scnLive.setAttribute('role', 'status'); onBody(scnLive);
  var READ_A_NOTE_MS = 4000, READ_A_LONG_NOTE_OR_AN_ERROR_MS = 8000, UNTIL_DISMISSED = 0, toastMs = READ_A_NOTE_MS;
  function toast(text, errorOrInfo, labelAndRun) {
    var isInfo = errorOrInfo === 'info', isError = errorOrInfo === true;
    keepFocus();
    toastEl.replaceChildren(glyph(isInfo ? 'info' : isError ? 'fail' : 'check'), el('span', null, text));
    if (labelAndRun) toastEl.append(button('tbtn', labelAndRun[0], function () { hideToast(); labelAndRun[1](); }), button('tbtn', glyph('close'), hideToast, 'Dismiss'));
    toastEl.classList.toggle('bad', isError); toastEl.classList.add('on');
    toastMs = labelAndRun ? UNTIL_DISMISSED : errorOrInfo ? READ_A_LONG_NOTE_OR_AN_ERROR_MS : READ_A_NOTE_MS; armToast();
  }
  function armToast() { clearTimeout(toastTimer); if (toastMs !== UNTIL_DISMISSED) toastTimer = setTimeout(hideToast, toastMs); }
  function hideToast() {
    clearTimeout(toastTimer); keepFocus(); toastEl.classList.remove('on');
    Array.prototype.forEach.call(toastEl.querySelectorAll('.tbtn'), function (b) { b.remove(); });
  }
  function keepFocus() { if (toastEl.contains(document.activeElement)) ptitle.focus({ preventScroll: true }); }
  toastEl.addEventListener('mouseover', function () { clearTimeout(toastTimer); });
  toastEl.addEventListener('focusin', function () { clearTimeout(toastTimer); });
  toastEl.addEventListener('mouseleave', function () { if (toastEl.classList.contains('on') && !toastEl.contains(document.activeElement)) armToast(); });
  toastEl.addEventListener('focusout', function (e) { if (toastEl.classList.contains('on') && !toastEl.contains(e.relatedTarget) && !toastEl.matches(':hover')) armToast(); });

