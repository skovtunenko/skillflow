  // Owns small helpers with no state: DOM builders, card and prose text, chips, time formats, the clipboard.
  // ---------- DOM helpers ----------
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) {
      var x = arguments[i];
      if (x || x === 0) parent.appendChild(typeof x === 'string' || typeof x === 'number' ? document.createTextNode(String(x)) : x);
    }
    return parent;
  }
  function inline(target, text) {
    var TAG = { code: 'code', b: 'strong', i: 'em' };
    sfText.parseInline(text).forEach(function (part) { target.appendChild(TAG[part.t] ? el(TAG[part.t], null, part.text) : document.createTextNode(part.text)); });
    return target;
  }
  function listEl(b) {
    var list = el(b.type);
    b.items.forEach(function (it, i) { var li = inline(el('li'), it); if (b.subs && b.subs[i]) li.appendChild(listEl(b.subs[i])); list.appendChild(li); });
    return list;
  }
  function rich(text) {
    var box = el('div', 'prose');
    parseProse(text).forEach(function (b) {
      if (b.type === 'p') { box.appendChild(inline(el('p'), b.text)); return; }
      box.appendChild(listEl(b));
    });
    return box.childNodes.length ? box : null;
  }
  var MOST_PROSE_LINES_ON_A_CARD = 3;
  function cardProse(text) {
    var wrap = el('div', 'nb'), rows = [], inner = 0;
    function count(list) { Object.keys(list.subs || {}).forEach(function (k) { inner += list.subs[k].items.length; count(list.subs[k]); }); }
    parseProse(text).forEach(function (b) {
      if (b.type === 'p') { rows.push({ b: b }); return; }
      b.items.forEach(function (_, i) { rows.push({ b: b, i: i }); });
      count(b);
    });
    var shown = Math.min(rows.length, MOST_PROSE_LINES_ON_A_CARD);
    if (rows.length - shown + inner) shown = Math.min(shown, 2);
    var more = rows.length - shown + inner, list = null;
    rows.slice(0, shown).forEach(function (r, k) {
      if (r.b.type === 'p') {
        var c = inline(el('div', 'cl'), r.b.text); c.style.webkitLineClamp = k === shown - 1 && !more ? MOST_PROSE_LINES_ON_A_CARD - k : 1;
        wrap.appendChild(c); list = null;
        return;
      }
      if (!list || list.b !== r.b) { list = { b: r.b, e: wrap.appendChild(el(r.b.type, 'cl-list')) }; }
      var li = add(el('li', 'cl one'), el('span', 'mk', r.b.type === 'ul' ? '•' : (r.i + 1) + '.'));
      list.e.appendChild(inline(li, ' ' + plain(r.b.items[r.i])));
    });
    if (more) wrap.appendChild(el('div', 'cl one more', '+' + more + ' more'));
    return wrap.childNodes.length ? wrap : null;
  }
  function button(cls, content, onClick, label) {
    var b = el('button', cls); b.type = 'button';
    (Array.isArray(content) ? content : [content]).forEach(function (c) {
      if (c == null) return;
      b.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', onClick);
    return b;
  }
  function tipped(b, tip) { b.dataset.tip = tip; return b; }
  function slider(row, selectorOfThePickedItem) {
    var thumb = el('i', 'thumb'); thumb.setAttribute('aria-hidden', 'true'); row.insertBefore(thumb, row.firstChild);
    function slideFromTheNextMoveOn() { thumb.classList.add('go'); }
    function moveTheMark() {
      var on = row.querySelector(selectorOfThePickedItem), rowIsNotShownYet = !!on && !on.offsetWidth;
      thumb.hidden = !on;
      if (!on || rowIsNotShownYet) return;
      thumb.style.width = on.offsetWidth + 'px'; thumb.style.height = on.offsetHeight + 'px';
      thumb.style.transform = 'translate(' + on.offsetLeft + 'px,' + on.offsetTop + 'px)';
      if (!thumb.classList.contains('go')) requestAnimationFrame(slideFromTheNextMoveOn);
    }
    sized(moveTheMark).observe(row);
    return moveTheMark;
  }
  function execChip(by) {
    var c = el('span', 'ex'); c.style.setProperty('--x', 'var(--' + (EXEC[by] ? by : 'muted') + ')');
    c.style.setProperty('--xs', 'var(--' + (EXEC[by] ? by + '-soft' : 'surface-2') + ')');
    return add(c, glyph(EXEC[by] ? by : 'step'), document.createTextNode(EXEC[by] || by || '?'));
  }
  function title(n) {
    if (!n) return '';
    if (n.kind === 'end') return 'end';
    if (n.kind === 'catch') return 'catch · ' + title(byId[n.step]);
    if (n.kind === 'when') return n.outcome;
    return n.name || n.kind;
  }
  function unclearOf(n) {
    var list = (n.unclear || []).slice();
    (n.whens || []).forEach(function (w) { list = list.concat(w.unclear || []); });
    return list;
  }
  function hhmm(t) { var d = new Date(t); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }
  function shortDate(iso) {
    var d = new Date(iso), now = new Date();
    if (isNaN(d)) return iso.slice(0, 10);
    if (d.toDateString() === now.toDateString()) return 'today ' + hhmm(iso);
    return d.toLocaleDateString('en', d.getFullYear() === now.getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' }) + ', ' + hhmm(iso);
  }
  function copyText(text, done) {
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(copyWithoutTheClipboardApi(text)); });
    else done(copyWithoutTheClipboardApi(text));
  }
  function copyWithoutTheClipboardApi(text) {
    var t = el('textarea'); t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(t); return ok;
  }

