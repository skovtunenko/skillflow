  // Owns the review comments and their copies: the anchors of cards and invariants, this browser's storage slots, the merge
  // of another tab's writes, and where each comment shows now (R). Sets _anchor on model nodes and invariants.
  var anchors = Object.create(null), seenAnchor = Object.create(null);
  Object.keys(byId).forEach(function (id) {
    var n = byId[id];
    if (!inMainFlow(id) || n.kind === 'when') return;
    var t = { kind: n.kind, name: n.kind === 'catch' ? byId[n.step].name : n.kind === 'end' ? '' : n.name,
      text: n.kind === 'end' ? n.text || '' : '', line: n.line, id: id };
    var k = t.kind + ':' + (t.name || plain(t.text));
    seenAnchor[k] = (seenAnchor[k] || 0) + 1;
    t.anchor = seenAnchor[k] > 1 ? k + '#' + seenAnchor[k] : k;
    n._anchor = t.anchor; anchors[t.anchor] = t;
  });
  M.context.invariants.forEach(function (r, i) {
    var k = 'invariant:' + plain(r.text);
    seenAnchor[k] = (seenAnchor[k] || 0) + 1;
    var t = { kind: 'invariant', name: '', text: r.text, line: r.line, rule: i, anchor: seenAnchor[k] > 1 ? k + '#' + seenAnchor[k] : k };
    r._anchor = t.anchor; anchors[t.anchor] = t;
  });
  var starts = [];
  (M.context.inputs.concat(M.context.outputs)).forEach(function (x) { if (x.line) starts.push([x.line, null]); });
  Object.keys(anchors).forEach(function (k) { if (anchors[k].line) starts.push([anchors[k].line, k]); });
  Object.keys(byId).forEach(function (id) { var w = byId[id]; if (w.kind === 'when' && w.line && inMainFlow(id)) starts.push([w.line, w._decide._anchor]); });
  starts.sort(function (a, b) { return a[0] - b[0]; });

  var STORE = 'skillflow-comments:' + M.title + '/' + M.source, stored = true;
  function intentColor(name) { var x = INTENTS.filter(function (i) { return i[0] === name; })[0]; return 'var(--' + (x ? x[2] : 'accent') + ')'; }
  var SRC_TEXT = String(M.sourceText || '').replace(/\r\n|[\r\v\f\x85\u2028\u2029]/g, '\n');
  var SRC = SRC_TEXT.split('\n');
  function isOpen(c) { return !c.resolved; }
  var inFile = null;
  try { inFile = readEnvelope(JSON.parse(document.getElementById('sf-comments').textContent)); } catch (e) { inFile = null; }
  var copyId = carry ? carry.copyId : inFile ? inFile.copy || 'u' + inFile.updatedAt : M.copy || null;
  var freshKey = carry ? carry.freshKey : 'fresh:' + hash(String(M.sourceText || ''));
  function pageKey() { return copyId ? 'file:' + copyId : freshKey; }
  function slot() { return STORE + '#' + pageKey(); }
  function readSlot(key) { try { var s = window.localStorage.getItem(key); return s ? readEnvelope(JSON.parse(s)) : null; } catch (e) { return null; } }
  function removeSlotIfAllowed(key) { try { window.localStorage.removeItem(key); } catch (e) { return; } }
  var fileVersion = carry ? carry.fileVersion : inFile ? inFile.ver : null;
  var mainSlot = readSlot(slot());
  if (inFile && mainSlot && mainSlot.from !== fileVersion) copyId = copyId + '-v' + fileVersion;
  var others = [];
  function otherSlots() {
    var keys = [], list = [];
    try { keys = Object.keys(window.localStorage); } catch (e) { stored = false; }
    keys.forEach(function (key) {
      if (key === STORE || (key.indexOf(STORE + '#') === 0 && key !== slot())) { var o = readSlot(key); if (o) list.push([key, o]); }
    });
    return list;
  }
  others = otherSlots();
  var inStore = stored ? readSlot(slot()) : null;
  var own = !!inStore && (inFile ? inStore.from === fileVersion : true);
  var env = own ? inStore : inFile || readEnvelope([]);
  var comments = env.comments, rev = env.rev, updatedAt = env.updatedAt, savedRev, savedAt;
  if (env === inFile) { savedRev = inFile.savedRev; savedAt = inFile.savedAt; }
  else if (own) {
    savedAt = inFile ? inFile.savedAt : 0;
    savedRev = inFile && inFile.updatedAt === inStore.updatedAt ? rev : (inFile || comments.length ? -1 : rev);
  } else { savedRev = rev; savedAt = 0; }
  var extra = [], offered = Object.create(null);
  comments.forEach(function (c) { offered[c.id] = true; });
  others.forEach(function (o) { o[1].comments.forEach(function (c) { if (!offered[c.id]) { offered[c.id] = true; extra.push(c); } }); });
  if (carry) { comments = carry.comments; rev = carry.rev; updatedAt = carry.updatedAt; savedRev = carry.savedRev; savedAt = carry.savedAt; extra = carry.extra; }
  function envelope(r, t, id) { return { v: 2, rev: rev, savedRev: r, savedAt: t, updatedAt: updatedAt, from: fileVersion, copy: id || copyId, base: pageKey(), comments: comments }; }
  function anotherVersionHasTheSlot(theirs) { return !!theirs && fileVersion !== null && !lastSyncAt && theirs.from !== fileVersion; }
  function persist() {
    if (anotherVersionHasTheSlot(readSlot(slot()))) copyId += '-v' + fileVersion;
    if (adopt(readSlot(slot()))) afterAdopt();
    try { window.localStorage.setItem(slot(), JSON.stringify(envelope(savedRev, savedAt))); stored = true; remember(updatedAt); } catch (e) { stored = false; }
  }
  var idsAtLastSync = Object.create(null), lastSyncAt = inStore ? inStore.updatedAt : 0;
  function remember(at) { lastSyncAt = at; idsAtLastSync = Object.create(null); comments.forEach(function (c) { idsAtLastSync[c.id] = c.at || ''; }); }
  remember(lastSyncAt);
  function adopt(theirs) {
    if (!theirs || theirs.base !== pageKey() || theirs.updatedAt <= lastSyncAt || anotherVersionHasTheSlot(theirs)) return false;
    var mine = Object.create(null), there = Object.create(null), changed = false;
    comments.forEach(function (c) { mine[c.id] = c; });
    theirs.comments.forEach(function (c) {
      there[c.id] = true;
      if (!mine[c.id]) { if (!(c.id in idsAtLastSync)) { comments.push(c); changed = true; } }
      else if ((c.at || '') > (mine[c.id].at || '')) { mine[c.id].words = c.words; mine[c.id].intents = c.intents; mine[c.id].at = c.at; mine[c.id].created = c.created;
        if (c.resolved) mine[c.id].resolved = c.resolved; else delete mine[c.id].resolved;
        changed = true; }
    });
    for (var i = comments.length - 1; i >= 0; i--) if (comments[i].id in idsAtLastSync && !there[comments[i].id]) { comments.splice(i, 1); changed = true; }
    if (changed) { rev++; updatedAt = Math.max(updatedAt, theirs.updatedAt); }
    return changed;
  }
  function afterAdopt() { setTimeout(function () { refreshSafely(); renderSaveStatus(); scheduleAutosave(); }, 0); }
  function saveComments() { rev++; updatedAt = Math.max(Date.now(), updatedAt + 1); persist(); renderSaveStatus(); scheduleAutosave(); }
  listen(window, 'storage', function (e) {
    if (e.key !== slot()) return;
    var theirs = null;
    try { theirs = readEnvelope(JSON.parse(e.newValue || 'null')); } catch (err) { theirs = null; }
    var at = theirs ? theirs.updatedAt : 0;
    if (adopt(theirs)) { remember(at); afterAdopt(); toast('Comments updated from another tab of this page.'); }
  });

  function ownerOf(line) { var o = null; starts.forEach(function (s) { if (s[0] <= line) o = s[1]; }); return o; }
  function quoteAt(from, n) { return SRC.slice(from - 1, from - 1 + n).join('\n'); }
  var placesInTheTextOfThisViewer = Object.create(null);
  function R(c) { return placesInTheTextOfThisViewer[c.id] || (placesInTheTextOfThisViewer[c.id] = resolve(c)); }
  function sameKindAt(c) {
    for (var k in anchors) if (anchors[k].kind === c.kind && c.line && anchors[k].line === c.line) return k;
    return null;
  }
  function resolve(c) {
    var t = c.anchor ? anchors[c.anchor] : null;
    if (c.on !== 'lines') {
      if (t) return { status: 'found', anchor: c.anchor, line: t.line };
      var k = sameKindAt(c);
      return k ? { status: 'moved', anchor: k, line: anchors[k].line } : { status: 'lost', anchor: null, line: null };
    }
    var n = c.to - c.from + 1, at = null, copies = [];
    for (var i = 1; i + n - 1 <= SRC.length; i++) if (quoteAt(i, n) === c.quote) copies.push(i);
    var owner = c.anchor || null, own = copies.filter(function (l) { return ownerOf(l) === owner; });
    var places = own.length ? own : !t && copies.length === 1 ? copies : [], near = t ? t.line : c.from;
    places.forEach(function (l) { if (at == null || l === c.from || (at !== c.from && Math.abs(l - near) < Math.abs(at - near))) at = l; });
    if (at != null) return { status: at === c.from ? 'found' : 'moved', anchor: ownerOf(at), from: at, to: at + n - 1, line: at };
    return t ? { status: 'changed', anchor: c.anchor, line: t.line } : { status: 'lost', anchor: null, line: null };
  }

