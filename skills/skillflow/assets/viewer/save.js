  // Owns saving the page with its comments to an HTML file, and autosave. Assigns comment-store.js's copyId,
  // fileVersion, savedRev and savedAt.
  var AUTOSAVE_MS = 4000, THE_DOWNLOAD_READS_THE_URL_MS = 1000, saveHandle = carry ? carry.saveHandle : null, saveError = '', downloaded = carry ? carry.downloaded : false, autosaveTimer = null;
  var saveAction = EXPORTS ? 'Export review page' : 'Save';
  function dirty() { return rev > savedRev; }
  function renderSaveStatus() {
    var d = dirty(), state, long, short;
    if (saveError) { state = 'err'; long = saveError; short = 'Save failed'; }
    else if (saveHandle && d) { state = 'busy'; long = 'Autosaving…'; short = 'Saving…'; }
    else if (saveHandle) { state = 'ok'; long = 'Autosaved ' + hhmm(savedAt); short = hhmm(savedAt); }
    else if (d && !stored) { state = 'err'; long = 'Not kept: press ' + saveAction; short = 'Not kept'; }
    else if (d) { state = 'warn'; long = savedAt ? 'Unsaved since ' + hhmm(savedAt) : 'Not saved to a file yet'; short = 'Unsaved'; }
    else if (savedAt) { state = 'ok'; long = (downloaded ? 'Downloaded ' : 'Saved ') + hhmm(savedAt); short = hhmm(savedAt); }
    else { state = 'none'; long = EXPORTS ? 'Review page not exported yet' : 'Not saved to a file yet'; short = EXPORTS ? 'Not exported' : 'Not saved'; }
    sstat.dataset.state = state;
    sstat.replaceChildren(el('i', 'sdot'), el('span', 'full', long), el('span', 'short', short));
    var tip = downloaded && !d ? 'The browser downloaded the page; check that the file is in your downloads.' : saveHandle ? 'Autosave keeps ' + saveHandle.name + ' current while this tab is open.' : d && savedAt ? 'Press ' + saveAction + ' to save again and resume autosave.' : '';
    sstat.dataset.tip = long + (tip ? '. ' + tip : '');
    saveBtn.classList.toggle('primary', state === 'warn' || state === 'err');
    saveBtn.setAttribute('aria-label', saveLabel + '. ' + long);
  }
  function decodedOrAsWritten(path) { try { return decodeURIComponent(path); } catch (e) { return path; } }
  function fileName() {
    var m = /([^\/]+\.html?)$/i.exec(decodedOrAsWritten(location.pathname || ''));
    return m ? m[1] : (M.title + '-flow.html').replace(/[^\w.-]+/g, '-');
  }
  function buildSavedHtml(r, t, id) {
    var copy = EXPORTS ? new DOMParser().parseFromString(host.page(), 'text/html').documentElement : PRISTINE.cloneNode(true), box = copy.querySelector('#sf-comments');
    if (!box) throw new Error('this page has no comment block; render it again');
    box.textContent = JSON.stringify(envelope(r, t, id)).replace(/</g, '\\u003c');
    return '<!doctype html>\n' + copy.outerHTML + '\n';
  }
  function markSaved(r, t, id) {
    if (id && id !== copyId) {
      var old = slot(); copyId = id; remember(0); removeSlotIfAllowed(old);
    }
    fileVersion = t;
    savedRev = r; savedAt = t; saveError = ''; downloaded = false; persist(); renderSaveStatus();
  }
  function behind() { var n = EXPORTS ? host.errors() : 0; return n ? ' The page holds the last valid flow: the editor\'s text has ' + plural(n, 'error') + ' and is not in it.' : ''; }
  function failSave(text) { saveError = text; renderSaveStatus(); toast(text, true); }
  function writeTo(h, html) { return h.createWritable().then(function (w) { return w.write(html).then(function () { return w.close(); }); }); }
  var pendingSave = carry ? carry.pendingSave : null;
  function useHandle(h, html, r, t, id) {
    return settle(writeTo(h, html).then(function () { return h; }, function () { return null; })
      .then(function (done) { return { h: done, html: html, r: r, t: t, id: id }; }));
  }
  function laterViewerTookTheWrite() { return life.signal.aborted; }
  function settle(write) {
    pendingSave = write;
    return write.then(function (w) {
      if (laterViewerTookTheWrite()) return;
      pendingSave = null;
      if (!w.h) { saveHandle = null; download(w.html, w.r, w.t, true, w.id); return; }
      saveHandle = w.h; markSaved(w.r, w.t, w.id);
      toast('Saved ' + plural(comments.length, 'comment') + ' to ' + w.h.name + '. Autosave keeps the file current while this tab is open.' + behind());
      if (dirty()) scheduleAutosave();
    });
  }
  if (pendingSave) settle(pendingSave);
  function download(html, r, t, after, id) {
    var ok = false, name = fileName();
    try {
      var url = URL.createObjectURL(new Blob([html], { type: 'text/html' })), a = el('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, THE_DOWNLOAD_READS_THE_URL_MS);
      ok = true;
    } catch (e) { ok = false; }
    if (!ok) { failSave('Save failed: the browser blocked the download'); return; }
    markSaved(r, t, id); downloaded = true; renderSaveStatus();
    toast((after ? 'Could not write the file, so the browser downloaded ' : 'Downloaded ') + name + ' with ' + plural(comments.length, 'comment') + '.' + behind());
  }
  function saveHtml() {
    var id = saveHandle ? copyId : newId(), r = rev, t = Date.now(), html;
    try { html = buildSavedHtml(r, t, id); } catch (e) { failSave('Save failed: ' + e.message); return; }
    if (!(typeof window.showSaveFilePicker === 'function' && window.isSecureContext)) { download(html, r, t, false, id); return; }
    var picked = saveHandle ? Promise.resolve(saveHandle) : window.showSaveFilePicker({ suggestedName: fileName(), types: [{ description: 'HTML page', accept: { 'text/html': ['.html'] } }] });
    picked.then(function (h) { return useHandle(h, html, r, t, id); }, function (e) { if (!(e && e.name === 'AbortError')) download(html, r, t, true, id); });
  }
  function scheduleAutosave() { if (!saveHandle) return; clearTimeout(autosaveTimer); autosaveTimer = setTimeout(autosave, AUTOSAVE_MS); }
  if (carry && dirty()) scheduleAutosave();
  var autosaving = carry ? carry.autosaving : null;
  function autosave() {
    if (!saveHandle || !dirty()) return;
    if (autosaving) { scheduleAutosave(); return; }
    var r = rev, t = Date.now(), h = saveHandle, html;
    try { html = buildSavedHtml(r, t, copyId); } catch (e) { saveHandle = null; failSave('Autosave failed: ' + e.message); return; }
    track(writeTo(h, html).then(function () { return { h: h, r: r, t: t, ok: true }; }, function () { return { h: h, ok: false }; }));
  }
  function track(write) {
    autosaving = write;
    write.then(function (w) {
      if (laterViewerTookTheWrite()) return;
      autosaving = null;
      if (saveHandle === w.h) { if (w.ok) markSaved(w.r, w.t); else { saveHandle = null; failSave('Autosave failed: press ' + saveAction + ' to save again'); } }
      if (saveHandle && dirty()) scheduleAutosave();
    });
  }
  if (autosaving) track(autosaving);
  listen(window, 'beforeunload', function (e) {
    if (comments.length && dirty() && !stored) { e.preventDefault(); e.returnValue = ''; }
  });
  var sfSaved = function () { return buildSavedHtml(rev, Date.now(), newId()); };
  var sfSaveTo = function (h) { var id = newId(), r = rev, t = Date.now(); return useHandle(h, buildSavedHtml(r, t, id), r, t, id); };

