/* SkillFlow review comments as data: the intent tags, and the parse of comments from a saved page or this browser's storage, a trust boundary. */
const sfComments = (function () {
  'use strict';
  var INTENTS = [['Wrong', 'the node does not match how the skill works', 'fail', '✕'], ['Confusing', 'the reviewer cannot tell what the node means', 'ask', '?'],
    ['Missing', 'something the skill does is missing here', 'input', '+'], ['Simplify', 'the node is too detailed or too complex', 'code', '↘'], ['Remove', 'the node should go', 'end', '−']];
  var INTENT_NAMES = INTENTS.map(function (x) { return x[0]; });
  function newId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function stamp(x) { var d = typeof x === 'string' && x ? new Date(x) : null; return d && !isNaN(d) ? d.toISOString() : ''; }
  function isLine(x) { return typeof x === 'number' && Math.floor(x) === x && x >= 1; }
  function cleanComments(listFromAnyone) {
    var seen = Object.create(null), SHORT_PLAIN_ID = /^[\w-]{1,64}$/;
    function text(x) { return typeof x === 'string' ? x : ''; }
    return (Array.isArray(listFromAnyone) ? listFromAnyone : []).filter(function (c) {
      if (!c || typeof c !== 'object' || typeof c.words !== 'string') return false;
      c.intents = (Array.isArray(c.intents) ? c.intents : []).filter(function (x, i, all) { return INTENT_NAMES.indexOf(x) >= 0 && all.indexOf(x) === i; });
      if (!c.words.trim() && !c.intents.length) return false;
      if (typeof c.id !== 'string' || !SHORT_PLAIN_ID.test(c.id) || seen[c.id]) c.id = newId();
      seen[c.id] = true;
      c.kind = text(c.kind); c.name = text(c.name); c.text = text(c.text); c.at = stamp(c.at);
      c.created = stamp(c.created);
      if (stamp(c.resolved)) c.resolved = stamp(c.resolved); else delete c.resolved;
      if (!isLine(c.line)) delete c.line;
      if (c.on == null) c.on = 'node';
      if (c.on === 'node') return typeof c.anchor === 'string';
      return c.on === 'lines' && isLine(c.from) && isLine(c.to) && c.from <= c.to && typeof c.quote === 'string' && (c.anchor == null || typeof c.anchor === 'string');
    });
  }
  function readEnvelope(raw) {
    function num(x) { return typeof x === 'number' && isFinite(x) && x >= 0 ? Math.floor(x) : 0; }
    function count(x) { return Math.min(num(x), 1e9); }
    if (Array.isArray(raw)) raw = { comments: raw };
    if (!raw || typeof raw !== 'object') return null;
    var rev = count(raw.rev);
    var SHORT_PLAIN_KEY = /^[\w:-]{1,80}$/, UNKNOWN = -1;
    function key(x) { return typeof x === 'string' && SHORT_PLAIN_KEY.test(x) ? x : null; }
    var versionOfAFileIsItsSaveTime = num(raw.savedAt), fileVersionThatASlotContinues = typeof raw.from === 'number' ? num(raw.from) : UNKNOWN;
    return { v: 2, rev: rev, savedRev: Math.min(count(raw.savedRev), rev), savedAt: Date.now() >= num(raw.savedAt) ? num(raw.savedAt) : 0, updatedAt: num(raw.updatedAt),
      ver: versionOfAFileIsItsSaveTime, from: fileVersionThatASlotContinues, copy: key(raw.copy), base: key(raw.base), comments: cleanComments(raw.comments) };
  }
  var FNV_1A_OFFSET = 2166136261, FNV_1A_PRIME = 16777619;
  function hash(s) { var h = FNV_1A_OFFSET; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, FNV_1A_PRIME); } return (h >>> 0).toString(36); }
  return { INTENTS: INTENTS, INTENT_NAMES: INTENT_NAMES, newId: newId, stamp: stamp, cleanComments: cleanComments, readEnvelope: readEnvelope, hash: hash };
})();
