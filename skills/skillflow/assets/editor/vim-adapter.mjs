// Vim mode of the text field, with the engine of @replit/codemirror-vim-core. vim.js drives an editor of CodeMirror 5; this module gives it
// a small stand-in of that editor over the text field. Only what vim.js needs for the agreed keys is here. The text field stays the text:
// each change of vim.js goes in through code.setText as typing does, and the browser's Undo is the one undo history.
// Insert mode is the text field's own typing; vim.js reads that typing from the change events, so `.` and macros repeat it.
// The browser records each typed character as a step of its Undo; u and Ctrl+r take back and put back the undo block of one Vim command.
import {initVim} from "../../scripts/_vendor/codemirror-vim-core/vim.js";
import {newLine} from "./complete.mjs";

const LINE = 20; // the editor's line height in px, as code-pane.mjs
const NAMES = {normal: "NORMAL", insert: "INSERT", replace: "REPLACE", visual: "VISUAL", "visual-line": "VISUAL LINE", "visual-block": "VISUAL BLOCK", "command-line": "COMMAND"};

class Pos { constructor(line, ch, sticky) { Object.assign(this, {line, ch, sticky}); } }
// events of an element, or of the stand-in editor (its _handlers)
const on = (target, type, f) => { if (target.addEventListener) target.addEventListener(type, f); else (target._handlers[type] ??= []).push(f); };
const off = (target, type, f) => { if (target.removeEventListener) target.removeEventListener(type, f); else target._handlers[type] = (target._handlers[type] ?? []).filter((g) => g !== f); };
const signal = (target, type, ...args) => { for (const f of [...(target._handlers?.[type] ?? [])]) f(...args); };

/** CodeMirror's reader of one line of text, which vim.js uses to parse : commands and search queries. */
class StringStream {
  constructor(string) { this.string = string; this.pos = this.start = 0; }
  sol() { return this.pos === 0; }
  eol() { return this.pos >= this.string.length; }
  peek() { return this.string.charAt(this.pos) || undefined; }
  next() { if (this.pos < this.string.length) return this.string.charAt(this.pos++); }
  eat(match) {
    const char = this.string.charAt(this.pos);
    if (char && (typeof match === "string" ? char === match : match.test ? match.test(char) : match(char))) { this.pos++; return char; }
  }
  eatWhile(match) { const start = this.pos; while (this.eat(match)); return this.pos > start; }
  eatSpace() { return this.eatWhile(/[\s ]/); }
  skipToEnd() { this.pos = this.string.length; }
  backUp(n) { this.pos -= n; }
  current() { return this.string.slice(this.start, this.pos); }
  match(pattern, consume = true, caseInsensitive = false) {
    if (typeof pattern === "string") {
      const cased = (text) => (caseInsensitive ? text.toLowerCase() : text);
      if (cased(this.string.substr(this.pos, pattern.length)) !== cased(pattern)) return null;
      if (consume) this.pos += pattern.length;
      return true;
    }
    const found = this.string.slice(this.pos).match(pattern);
    if (!found || found.index > 0) return null;
    if (consume) this.pos += found[0].length;
    return found;
  }
}

/** `code` is the text pane (code-pane.mjs), `save()` the editor's Save; in the status line `bar`: `status` the mode name, `line` the command line. */
export function vimMode(code, {save, status, line, bar}) {
  const area = code.area;
  const lines = () => area.value.split("\n");
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  // the UTF-16 length of the character after `at` and of the one before it: 2 for a character beyond the BMP, as 😀
  const sizeAfter = (at) => (area.value.codePointAt(at) > 0xffff ? 2 : 1);
  const sizeBefore = (at) => (at > 1 && /[\uDC00-\uDFFF]/.test(area.value[at - 1]) && /[\uD800-\uDBFF]/.test(area.value[at - 2]) ? 2 : 1);
  const posFromIndex = (offset) => { const before = area.value.slice(0, clamp(offset, 0, area.value.length)).split("\n"); return new Pos(before.length - 1, before.at(-1).length); };
  // a line before the first is the start of the text, a line after the last its end, as in CodeMirror: dd on the last line deletes up to there
  const indexFromPos = ({line: at, ch}) => {
    const all = lines(), row = clamp(at, 0, all.length - 1), col = at < 0 ? 0 : at > row ? Infinity : ch ?? Infinity;
    return all.slice(0, row).reduce((sum, text) => sum + text.length + 1, 0) + clamp(col, 0, all[row].length);
  };
  // the place where `before` and `after` start to differ, and the length of their common end
  const differ = (before, after) => {
    let start = 0, end = 0;
    while (start < Math.min(before.length, after.length) && before[start] === after[start]) start++;
    while (end < Math.min(before.length, after.length) - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
    return {start, end};
  };
  // a column of the monospace text, a tab as far as the next stop of 4; charCoords gives columns as `left`, which only vim.js reads
  const column = (pos) => [...(lines()[pos.line] ?? "").slice(0, pos.ch)].reduce((col, char) => (char === "\t" ? col + 4 - (col % 4) : col + 1), 0);
  const atColumn = (row, col) => { let ch = 0, at = 0; for (const char of lines()[row] ?? "") { const next = char === "\t" ? at + 4 - (at % 4) : at + 1; if (next > col) break; at = next; ch += char.length; } return ch; };

  // shown: the text at the last change event; chosen: the selection that this module set, so its own selectionchange is no cursor activity;
  // marks: the bookmarks of vim.js (marks, the end of an insert), which move with each change
  // ranges: the ranges of a Visual Block, one for each line; the text field shows the primary one. keyRow: the cursor's line at the last key
  let on_ = false, shown = area.value, chosen = null, lastEditEnd = 0, ranges = null, keyRow = 0;
  // replaced: the characters that this run of Replace mode typed, the last on top, each with the text it took the place of; Backspace gives
  // that text back. typing: an edit of a key in Replace mode, which `replaced` records. restoring: the edit of that Backspace.
  // overlay: the query of the search matches that vim.js shows
  let replaced = [], typing = false, restoring = false, overlay = null;
  // undo blocks, as Vim's: the change of one command, from its first edit until Vim waits for a key outside Insert mode, with its Insert run.
  // A block is {before, after, steps, spare}: the texts around it and the number of its edits, which bounds the browser's steps that u takes.
  // spare: the steps of the blocks above that u left in the browser's history: a run that gave the old text back (ab, Backspace twice)
  // reaches its old text before its first edit, and the edits under that point go to the block below.
  // blocks: the blocks that u takes back, the last on top; redos: the blocks that u took back, for Ctrl+r. open: the block that grows now.
  // inKey: a key or a : command of vim.js runs; its edits go into one block. undoing: u or Ctrl+r runs the browser's history.
  let blocks = [], redos = [], open = null, inKey = 0, undoing = false;
  const marks = new Set();
  // handles: the line handles of :g, as offsets of line starts; a handle whose line start was deleted has no line (null), as upstream's cm_adapter.ts
  const handles = new Set();
  // exact: the change that this module is making, as vim.js meant it; a diff of the texts cannot tell which of two equal lines went
  let exact = null;
  // the lines that an indent command changes: a range that ends at the start of a line leaves that line out, as in CodeMirror
  const setIndent = (row, indent) => { const start = indexFromPos(new Pos(row, 0)); edit(start, start + /^[\t ]*/.exec(lines()[row])[0].length, indent); };
  // a search query of vim.js as a pattern that finds all its matches
  const everywhere = (query) => new RegExp(query.source, [...new Set(query.flags.replace(/[gy]/g, "") + "gm")].join(""));
  const selectedRows = () => { const from = cm.getCursor("start"), to = cm.getCursor("end"); return [from.line, to.ch || to.line === from.line ? to.line : to.line - 1]; };

  /** Put `insert` in the place of start..end through the editor's own path; the change event comes from the input event. */
  function edit(start, end, insert) {
    exact = {start, removed: end - start, added: insert.length};
    put(area.value.slice(0, start) + insert + area.value.slice(end));
    exact = null;
    select(start + insert.length, start + insert.length);
  }
  // code.setText focuses the text field for the browser's Undo; a prompt that makes the edit (y of :s///c) keeps the focus, so it stays open
  function put(text) {
    const typing = document.activeElement;
    code.setText(text, true);
    if (typing !== area && line.contains?.(typing)) typing.focus({preventScroll: true});
  }
  // the cursors after each of `spans` ([from, to, insert], from the first to the last) took its insert, as CodeMirror leaves them
  const cursorsAfter = (spans) => { let shift = 0; return spans.map(([from, to, insert]) => { const at = posFromIndex(from + shift + insert.length); shift += insert.length - (to - from); return {anchor: at, head: at}; }); };
  function select(anchor, head) {
    ranges = null;
    area.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? "backward" : "forward");
    chosen = [area.selectionStart, area.selectionEnd];
    if (cm.curOp) cm.curOp.cursorActivity = true; else signal(cm, "cursorActivity", cm);
  }
  /**
   * The open undo block ends: a change of the text goes on top of the blocks. A run that gave the old text back takes no place, and its
   * steps, which stay in the browser's history, go to the block below.
   */
  function seal() {
    if (open && open.before !== area.value) blocks.push({before: open.before, after: area.value, steps: open.steps});
    else if (open && blocks.length) blocks.at(-1).spare = (blocks.at(-1).spare ?? 0) + open.steps;
    open = null;
  }
  /** One key or one : command of vim.js: its edits are one undo block, which ends when it leaves Vim outside Insert mode (`end`). */
  function keyed(run, end = true) {
    inKey++;
    try { return run(); } finally { if (!--inKey && end && !cm.state.vim?.insertMode) seal(); }
  }
  /**
   * u and Ctrl+r: the browser's Undo and Redo, one undo block at a time. The browser goes step by step until the text is the one before
   * (after) the block, and never more steps than the block's edits, so a history that changed under the blocks (Format, the history bar,
   * the browser's own Undo) costs no more than the block. A text that is not the block's takes one step of the browser. vim.js wants the
   * cursor at the start of the change.
   */
  function history(command) {
    seal();
    const back = command === "undo", from = back ? blocks : redos, block = from.at(-1), start = area.value;
    const [have, want] = back ? ["after", "before"] : ["before", "after"], whole = block?.[have] === start;
    const most = whole ? block.steps + (block.spare ?? 0) : 1;
    let taken = 0;
    undoing = true;
    try {
      do {
        const before = area.value;
        document.execCommand(command);
        if (area.value === before) break; // the browser has no more steps
        taken++;
      } while (whole && area.value !== block[want] && taken < most);
    } finally { undoing = false; }
    if (whole) {
      from.pop();
      // the steps that this block left go to the next block in the same direction: the one below for u, the one above for Ctrl+r
      if (from.length) from.at(-1).spare = (from.at(-1).spare ?? 0) + most - taken;
      (back ? redos : blocks).push({...block, steps: Math.max(taken, 1), spare: 0});
    }
    if (area.value === start) return; // nothing to undo: the cursor stays
    const at = differ(start, area.value).start;
    select(at, at);
  }

  const cm = {
    state: {}, marks: {}, curOp: null, options: {}, _handlers: {}, $mid: 0, virtualSelection: null,
    on: (type, f) => on(cm, type, f), off: (type, f) => off(cm, type, f), signal: (type, ...args) => signal(cm, type, ...args),
    // ---- positions and text
    firstLine: () => 0, lastLine: () => lines().length - 1, lineCount: () => lines().length,
    getLine: (row) => lines()[row], getValue: () => area.value, indexFromPos, posFromIndex,
    clipPos: (pos) => posFromIndex(indexFromPos(pos)),
    getRange: (from, to) => area.value.slice(indexFromPos(from), indexFromPos(to)),
    getLastEditEnd: () => posFromIndex(lastEditEnd),
    getLineHandle(row) { const handle = {offset: indexFromPos(new Pos(row, 0))}; handles.add(handle); return handle; },
    getLineNumber: ({offset}) => { if (offset == null) return null; const pos = posFromIndex(offset); return pos.ch ? null : pos.line; },
    releaseLineHandles: () => handles.clear(),
    // ---- selection: the text field has one range; a Visual Block keeps its ranges here and shows the primary one
    getCursor(which = "head") {
      const {selectionStart: start, selectionEnd: end, selectionDirection: way} = area, back = way === "backward";
      return posFromIndex(which === "start" ? start : which === "end" ? end : (which === "anchor") === back ? end : start);
    },
    listSelections: () => ranges ?? [{anchor: cm.getCursor("anchor"), head: cm.getCursor("head")}],
    setSelection: (anchor, head = anchor) => select(indexFromPos(anchor), indexFromPos(head)),
    // the text field shows the primary range of a Visual Block; draw() marks the other lines over the text
    setSelections(list, primary = 0) {
      cm.setSelection(list[primary].anchor, list[primary].head);
      if (list.length > 1) ranges = list.map(({anchor, head}) => ({anchor: cm.clipPos(anchor), head: cm.clipPos(head)}));
    },
    setCursor: (row, ch) => cm.setSelection(typeof row === "number" ? new Pos(row, ch) : row),
    somethingSelected: () => cm.getSelections().some(Boolean),
    getSelection: () => cm.getSelections().join("\n"),
    getSelections: () => cm.listSelections().map(({anchor, head}) => area.value.slice(...[indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b))),
    isInMultiSelectMode: () => false, virtualSelectionMode: () => false, forEachSelection: (command) => command(),
    // ---- edits
    replaceRange: (text, from, to = from) => edit(indexFromPos(from), indexFromPos(to), text),
    replaceSelection: (text) => cm.replaceSelections(cm.listSelections().map(() => text)),
    // all ranges in one edit, from the last to the first, so the offsets of the others stay; the cursor goes to the end of the first,
    // and a Visual Block keeps a cursor on each line, which c counts for its Insert mode
    replaceSelections(texts) {
      const spans = cm.listSelections().map(({anchor, head}, i) => [...[indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b), texts[i] ?? ""]).sort((a, b) => a[0] - b[0]);
      let text = area.value;
      for (const [from, to, insert] of [...spans].reverse()) text = text.slice(0, from) + insert + text.slice(to);
      if (spans.length === 1) exact = {start: spans[0][0], removed: spans[0][1] - spans[0][0], added: spans[0][2].length};
      put(text);
      exact = null;
      const at = spans[0][0] + spans[0][2].length;
      select(at, at);
      if (spans.length > 1) ranges = cursorsAfter(spans);
    },
    indentLine(row, more) {
      const start = indexFromPos(new Pos(row, 0)), text = lines()[row];
      if (more) edit(start, start, "\t");
      else { const lead = /^(\t| {1,4})/.exec(text)?.[0].length ?? 0; if (lead) edit(start, start + lead, ""); }
    },
    indentMore() { const [from, to] = selectedRows(); for (let row = from; row <= to; row++) cm.indentLine(row, true); },
    indentLess() { const [from, to] = selectedRows(); for (let row = from; row <= to; row++) cm.indentLine(row, false); },
    execCommand(name) {
      const {line: row} = cm.getCursor(), [from, to] = selectedRows();
      if (name === "goLineLeft") cm.setCursor(row, 0);
      else if (name === "goLineRight") cm.setCursor(row, Math.max(0, lines()[row].length - 1));
      // =: each line takes the indent that Enter gives after the line above, and a `}` that starts a line one level less
      else if (name === "indentAuto") for (let at = from; at <= to; at++) setIndent(at, at ? newLine(lines()[at - 1]).slice(1).slice(/^\s*\}/.test(lines()[at]) ? 1 : 0) : "");
      // gc: a KDL line comment `// ` after the indent on each line that has text; off when all of them have one
      else if (name === "toggleLineComment") {
        const rows = [...Array(to - from + 1).keys()].map((i) => from + i).filter((at) => lines()[at].trim()), off = rows.every((at) => /^\s*\/\//.test(lines()[at]));
        for (const at of rows) { const lead = /^\s*/.exec(lines()[at])[0].length, start = indexFromPos(new Pos(at, lead)); edit(start, start + (off ? /^\/\/ ?/.exec(lines()[at].slice(lead))[0].length : 0), off ? "" : "// "); }
      } else throw new Error(`vim mode: the editor has no command ${name}`);
    },
    toggleOverwrite(value) { cm.state.overwrite = value; replaced = []; },
    getTokenTypeAt: () => "", // shortcut: no token types; vim.js asks only whether a quote starts a string, for i" on a closing quote
    // ---- operations: changes and cursor moves come to vim.js together at the end, as in CodeMirror
    operation(fn) {
      const op = (cm.curOp ??= {$d: 0});
      op.$d++;
      try { return fn(); } finally {
        // the handlers run while the operation is still open, as in CodeMirror: vim.js marks its own operations there (isVimOp)
        // the change handlers are the ones at the first change, as upstream: a handler that vim.js adds later (Insert mode after o) does not get it
        while (op.$d === 1 && (op.change || op.cursorActivity)) {
          const {change, changeHandlers, cursorActivity} = op;
          Object.assign(op, {change: null, lastChange: null, changeHandlers: null, cursorActivity: false});
          if (change) for (const f of changeHandlers) f(cm, change);
          if (cursorActivity) { signal(cm, "cursorActivity", cm); code.reveal(); }
        }
        if (!--op.$d) { cm.curOp = null; draw(); }
      }
    },
    // ---- bookmarks
    // insertLeft: text typed at the bookmark goes to its left, so the bookmark moves after it (assoc 1); a bookmark in deleted text is gone
    setBookmark(pos, options) {
      const mark = {offset: indexFromPos(pos), assoc: options?.insertLeft ? 1 : -1, find: () => (mark.offset == null ? null : posFromIndex(mark.offset)), clear: () => marks.delete(mark)};
      marks.add(mark);
      return mark;
    },
    // ---- search
    getSearchCursor(query, pos) {
      const pattern = everywhere(query);
      let last = null, start = indexFromPos(pos.ch === undefined ? {line: pos.line, ch: Infinity} : pos);
      const matchAt = (from) => { pattern.lastIndex = from; const found = pattern.exec(area.value); return found && {from: found.index, to: found.index + found[0].length, match: found}; };
      const cursor = {
        find(back) {
          if (back) {
            const before = last ? (last.from === last.to ? last.to - 1 : last.from) : start;
            let found = null;
            for (let next = matchAt(0); next && next.from < before; next = matchAt(next.to > next.from ? next.to : next.to + 1)) found = next;
            last = found;
          } else {
            const from = last ? (last.from === last.to ? last.to + 1 : last.to) : start;
            last = from > area.value.length ? null : matchAt(from);
          }
          return last && last.match;
        },
        findNext: () => cursor.find(false), findPrevious: () => cursor.find(true),
        from: () => last && posFromIndex(last.from), to: () => last && posFromIndex(last.to),
        replace(text) { if (!last) return; edit(last.from, last.to, text); last = {...last, to: last.from + text.length}; },
        get match() { return last && last.match; },
      };
      return cursor;
    },
    // the highlight of search matches: vim.js gives an overlay with its query, and draw() marks the matches over the text
    addOverlay(mode) { overlay = mode?.query ?? null; draw(); },
    removeOverlay() { overlay = null; draw(); },
    // ---- brackets, for % and the bracket text objects
    scanForBracket(pos, dir, style, config) {
      const brackets = config?.bracketRegex ?? /[(){}[\]]/, text = area.value, pairs = {"(": ")", "[": "]", "{": "}", ")": "(", "]": "[", "}": "{"};
      const stack = [];
      for (let at = indexFromPos(pos) + (dir > 0 ? 0 : -1); at >= 0 && at < text.length; at += dir) {
        const char = text[at];
        if (!brackets.test(char)) continue;
        if ((dir > 0) === ")]}".includes(char)) { if (stack.length && stack.at(-1) === pairs[char]) stack.pop(); else if (!stack.length) return {pos: posFromIndex(at), ch: char}; else return null; } else stack.push(char);
      }
      return null;
    },
    findMatchingBracket(pos) {
      const at = indexFromPos(pos), char = area.value[at], open = "([{".includes(char);
      if (!char || !"()[]{}".includes(char)) return {to: undefined};
      const found = cm.scanForBracket(posFromIndex(open ? at + 1 : at), open ? 1 : -1, null, {bracketRegex: open ? new RegExp(`[${"\\" + char}${"\\" + {"(": ")", "[": "]", "{": "}"}[char]}]`) : new RegExp(`[${"\\" + char}${"\\" + {")": "(", "]": "[", "}": "{"}[char]}]`)});
      return {to: found?.pos};
    },
    // ---- view: lines of LINE px; the text field scrolls
    defaultTextHeight: () => LINE,
    getScrollInfo: () => ({left: area.scrollLeft, top: area.scrollTop, height: area.scrollHeight, width: area.scrollWidth, clientHeight: area.clientHeight, clientWidth: area.clientWidth}),
    scrollTo(x, y) { if (x != null) area.scrollLeft = x; if (y != null) area.scrollTop = y; },
    scrollIntoView: () => code.reveal(),
    charCoords: (pos) => ({left: column(pos), top: pos.line * LINE, bottom: (pos.line + 1) * LINE}),
    coordsChar: ({left, top}) => { const row = clamp(Math.floor(top / LINE), 0, lines().length - 1); return new Pos(row, atColumn(row, left)); },
    findPosV(start, amount, unit, goal) {
      const row = start.line + (unit === "page" ? Math.round(amount * Math.max(1, Math.floor(area.clientHeight / LINE))) : amount), last = lines().length - 1;
      const pos = new Pos(clamp(row, 0, last), 0);
      pos.ch = atColumn(pos.line, goal ?? column(start));
      if (row < 0 || row > last) pos.hitSide = true;
      return pos;
    },
    moveH(increment) { const at = indexFromPos(cm.getCursor()) + increment; select(at, at); },
    // ---- the rest of the editor
    getInputField: () => area, getWrapperElement: () => area.parentNode, focus: () => area.focus({preventScroll: true}), blur: () => area.blur(),
    getMode: () => ({name: "kdl"}), refresh() {}, setOption(name, value) { cm.options[name] = value; },
    getOption(name) {
      return {firstLineNumber: 1, tabSize: 4, indentWithTabs: true, indentUnit: 4, readOnly: false, textwidth: cm.options.textwidth}[name] ?? cm.options[name];
    },
    openDialog(template, callback, options = {}) {
      closeNote?.();
      line.replaceChildren(template);
      line.hidden = false;
      const input = line.querySelector("input");
      // a dialog without a field is a message that stays until it is closed: "recording @a"
      if (!input) return () => { if (line.firstChild === template) { line.replaceChildren(); line.hidden = true; } };
      show();
      let closed = false;
      // a dialog that closes after its callback opened the next one (the confirmation of :s///c, an error) leaves that one
      const close = (value) => {
        if (typeof value === "string") { input.value = value; return; }
        if (closed) return;
        closed = true;
        // the keys of a prompt (y of :s///c) make one undo block, which ends with the prompt
        if (!cm.state.vim?.insertMode) seal();
        if (line.firstChild === template) { line.replaceChildren(); line.hidden = true; }
        if (!line.querySelector("input")) area.focus({preventScroll: true});
        options.onClose?.(line);
        show();
      };
      if (options.value) input.value = options.value;
      if (options.onKeyUp) input.addEventListener("keyup", (event) => options.onKeyUp(event, input.value, close));
      // a : command and a key of its prompt (y of :s///c) are keys of vim.js: their edits are one undo block
      input.addEventListener("keydown", (event) => {
        if (keyed(() => options.onKeyDown?.(event, input.value, close), false)) return;
        if (event.key === "Enter") keyed(() => callback?.(input.value));
        if (event.key === "Escape" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); close(); }
      });
      input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) close(); }));
      // the prompt's prefix before the field is not its label: ":" is a command, "/" and "?" a search, any other prompt (y/n of :s///c) names itself
      const prefix = input.parentElement.textContent.trim();
      input.setAttribute("aria-label", prefix === ":" ? "Vim command" : prefix === "/" || prefix === "?" ? "Vim search" : prefix);
      input.focus();
      return close;
    },
    openNotification(template, {duration = 5000} = {}) {
      closeNote?.();
      line.replaceChildren(template);
      line.hidden = false;
      const timer = duration && setTimeout(() => closeNote?.(), duration);
      closeNote = () => { clearTimeout(timer); closeNote = null; if (line.firstChild === template) { line.replaceChildren(); line.hidden = true; } };
      return closeNote;
    },
  };
  let closeNote = null;

  const CM = {
    Pos, StringStream, on, off, signal, isMac: /Mac/.test(navigator.platform),
    isWordChar: (char) => /[\w\p{Alphabetic}\p{Number}_]/u.test(char),
    e_stop: (event) => { event?.stopPropagation?.(); event?.preventDefault?.(); },
    e_preventDefault: (event) => event.preventDefault(), addClass() {}, rmClass() {},
    commands: {
      undo: () => history("undo"), redo: () => history("redo"), save: () => save(),
      // o: a new line with the editor's own indent, as Enter makes it. O: vim.js puts the cursor at the end of the line above,
      // and the new line takes the indent of the line that O was typed on, as Vim's autoindent does
      newlineAndIndent() {
        const at = area.selectionStart, text = area.value, row = posFromIndex(at).line;
        edit(at, area.selectionEnd, row < keyRow ? "\n" + /^[\t ]*/.exec(lines()[keyRow])[0] : newLine(text.slice(text.lastIndexOf("\n", at - 1) + 1, at)));
      },
    },
    // the keys that vim.js replays for `.` after Backspace or Delete in Insert mode
    lookupKey(key, map, handle) {
      const at = area.selectionStart;
      if (key === "Backspace" && cm.state.overwrite) handle(replaceBack);
      else if (key === "Backspace" && at > 0) handle(() => edit(at - sizeBefore(at), at, ""));
      else if (key === "Delete") handle(() => edit(at, at + sizeAfter(at), ""));
    },
  };
  const vimApi = initVim(CM);

  /** The text field changed (typing, an edit of vim.js, Undo, Format, the file on disk): vim.js and the bookmarks follow. */
  function changed(event) {
    const before = shown, after = area.value;
    // typing, Undo, and Format come without `exact`: their place is where the two texts start to differ
    const {start, added, removed} = exact && before.length - exact.removed + exact.added === after.length ? exact
      : ((at) => ({start: at.start, added: after.length - at.end - at.start, removed: before.length - at.end - at.start}))(differ(before, after));
    shown = after;
    if (!on_ || (!added && !removed)) return;
    // the undo blocks: the browser's own Undo key ends the open block; any other change grows it, and a change outside a key of vim.js
    // and outside Insert mode (Format, the history bar, the file on disk) is a block of its own
    if (undoing) { /* u and Ctrl+r keep the blocks */ } else if (/^history/.test(event?.inputType ?? "")) seal();
    else {
      open ??= {before, steps: 0};
      open.steps++;
      redos = [];
      if (!inKey && !cm.state.vim?.insertMode) seal();
    }
    ranges = null;
    lastEditEnd = start + added;
    // Replace mode remembers each character that its keys type (a character, Enter, Tab, a `.` that repeats R) with the text it took the place of;
    // another change (Undo, Format, the file on disk) moves the text under the old entries, so they go
    const playing = vimApi.getVimGlobalState_().macroModeState.isPlaying;
    if (restoring) { /* the entry left `replaced` already */ } else if (!cm.state.overwrite || !cm.state.vim?.insertMode || !(typing || playing) || !added) replaced = [];
    else {
      const olds = [...before.slice(start, start + removed)], typed = [...after.slice(start, start + added)];
      let at = start;
      for (const [i, char] of typed.entries()) { replaced.push({start: at, end: at + char.length, old: i === typed.length - 1 ? olds.slice(i).join("") : olds[i] ?? ""}); at += char.length; }
    }
    // a bookmark as CodeMirror 6 maps it (mapPos with TrackDel): gone inside deleted text, at the start of a replaced range, after it at its end
    for (const mark of marks) {
      const at = mark.offset;
      if (at == null || at < start) continue;
      mark.offset = at > start + removed ? at + added - removed : at > start && at < start + removed ? null : at === start + removed && (removed || mark.assoc > 0) ? start + added : start;
    }
    for (const handle of handles) if (handle.offset != null && handle.offset >= start) handle.offset = handle.offset < start + removed ? null : handle.offset + added - removed;
    // the old text that Backspace of Replace mode gives back is a delete for vim.js (CodeMirror's origin of Backspace): `.` repeats the key, not that text
    const change = {from: posFromIndex(start), to: posFromIndex(start + added), text: after.slice(start, start + added).split("\n"), removed: before.slice(start, start + removed).split("\n"), origin: restoring ? "+delete" : undefined};
    cm.operation(() => {
      const op = cm.curOp;
      op.changeHandlers ??= [...(cm._handlers.change ?? [])];
      if (op.lastChange) op.lastChange = op.lastChange.next = change; else op.change = op.lastChange = change;
    });
  }
  /**
   * A change in Insert mode after c, I, or A of a Visual Block: it goes in at each line of the block, one edit for each, from the first line down.
   * `change(from, to, i)` gives [start, end, text] for the range from..to of line i of the block, in offsets of the text before the change.
   */
  function inBlock(change) {
    const spans = ranges.map(({anchor, head}) => [indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]).map(([from, to], i) => change(from, to, i));
    cm.operation(() => {
      let shift = 0;
      for (const [start, end, text] of spans) {
        if (start !== end || text) edit(start + shift, end + shift, text);
        shift += text.length - (end - start);
      }
      // vim.js counts the lines of the block when the changes come, and records the text of the first change only
      ranges = cursorsAfter(spans);
      const at = indexFromPos(ranges[0].head);
      area.setSelectionRange(at, at);
      chosen = [at, at];
    });
    // vim.js skips the next changes up to the number of lines; a line that did not change (Backspace at its start) would leave the count
    // above 1, and vim.js would skip the first change of the next Insert run
    vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.ignoreCount = 0;
  }
  /** Backspace in Replace mode, as in Vim: a character that this run typed gets its old text back; before those, the cursor moves left in its line. */
  // One operation, so vim.js sees one cursor move with the change; a cursor move without a change would end its record of the Insert run for `.`
  function replaceBack() {
    const at = area.selectionStart, last = replaced.at(-1);
    cm.operation(() => {
      if (last?.end === at) {
        replaced.pop();
        restoring = true;
        try { edit(last.start, last.end, last.old); } finally { restoring = false; }
        select(last.start, last.start);
      } else if (at > 0 && area.value[at - 1] !== "\n") {
        vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.expectCursorActivityForChange = true; // the move is part of the Backspace that vim.js recorded
        select(at - sizeBefore(at), at - sizeBefore(at));
      }
    });
  }
  /** The marks over the text: the lines of a Visual Block that the text field does not show, a cursor on each other line of a block in Insert mode, the matches of the search. */
  function draw() {
    const out = [], [start, end] = [area.selectionStart, area.selectionEnd], text = area.value, rows = text.split("\n");
    // the offset where each line starts, once for each draw: a search can give many matches
    const starts = [0];
    for (const row of rows) starts.push(starts.at(-1) + row.length + 1);
    const rowOf = (at) => { let low = 0, high = rows.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= at) low = mid; else high = mid - 1; } return low; };
    // shortcut: a column counts each character as one; a wide character (an emoji, CJK) shifts the marks after it on its line, measure the text if such lines matter
    const col = (row, ch) => [...rows[row].slice(0, ch)].reduce((sum, char) => (char === "\t" ? sum + 4 - (sum % 4) : sum + 1), 0);
    // a range from..to (offsets) as one mark for each of its lines
    const mark = (from, to, kind) => {
      for (let row = rowOf(from), last = rowOf(to); row <= last; row++) {
        const a = row === rowOf(from) ? from - starts[row] : 0, b = row === last ? to - starts[row] : rows[row].length, left = col(row, a);
        if (b > a || from === to) out.push({line: row, col: left, width: col(row, b) - left, kind});
      }
    };
    for (const {anchor, head} of (on_ && ranges) || []) {
      const [a, b] = [indexFromPos(anchor), indexFromPos(head)].sort((x, y) => x - y);
      if ((a !== start || b !== end) && (a !== b || cm.state.vim.insertMode)) mark(a, b, a === b ? "caret" : "sel");
    }
    if (on_ && overlay) for (const found of text.matchAll(everywhere(overlay))) {
      if (out.length > 2000) break; // a short pattern in a long text: the first matches are enough to see
      if (found[0]) mark(found.index, found.index + found[0].length, "match");
    }
    code.decorate(out);
  }
  /** A click or a selection by the mouse: vim.js takes it, and a selection starts Visual mode. */
  function moved() {
    if (!on_ || document.activeElement !== area || (chosen && chosen[0] === area.selectionStart && chosen[1] === area.selectionEnd)) return;
    chosen = ranges = null;
    replaced = [];
    if (!cm.curOp) signal(cm, "cursorActivity", cm);
    draw();
  }
  // Normal mode never types: a character that comes without a key of vim.js (an Option letter, a dead key) does not go in
  // (vim.js can enter Insert mode without a key, after a paste: the guard reads its state, not the last mode shown)
  // It listens in the capture phase and stops the event when it takes it, so the editor's own handlers (the dedent of a typed `}`) do not change the text
  function guard(event) {
    const type = event.inputType, take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (!cm.state.vim.insertMode) { if (/^insert(Text|CompositionText)$/.test(type)) take(); return; }
    // Replace mode: a typed character takes the place of the one under the cursor; a line end stays. Backspace gives the old one back
    const at = area.selectionStart, next = area.value[at];
    if (cm.state.overwrite && type === "insertText" && at === area.selectionEnd) {
      take();
      typing = true;
      try { edit(at, next && next !== "\n" ? at + sizeAfter(at) : at, event.data); } finally { typing = false; }
    } else if (cm.state.overwrite && type === "deleteContentBackward" && at === area.selectionEnd) {
      take();
      replaceBack();
    // a Visual Block: typing, a paste, Backspace, and Delete go to each line; a paste with one line for each line of the block gives each its own
    // Backspace and Delete stop at the ends of each line, as the block keeps one cursor in each line
    } else if (ranges?.length > 1) {
      if (type === "insertText" || type === "insertFromPaste") {
        // the text field keeps LF only: a pasted CRLF would make the offsets of the next lines wrong
        const text = (event.data ?? event.dataTransfer?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n"), rows = text.split("\n");
        take();
        inBlock((from, to, i) => [from, to, rows.length === ranges.length ? rows[i] : text]);
      } else if (type === "deleteContentBackward") {
        take();
        inBlock((from, to) => [from === to && posFromIndex(from).ch ? from - sizeBefore(from) : from, to, ""]);
      } else if (type === "deleteContentForward") {
        take();
        inBlock((from, to) => [from, from === to && to < area.value.length && area.value[to] !== "\n" ? to + sizeAfter(to) : to, ""]);
      }
    }
  }

  function onKey(event) {
    if (event.isComposing || event.altKey || event.metaKey) return; // the browser's and the editor's keys: ⌘S, Alt+Shift+F
    const vim = cm.state.vim;
    if (vim.insertMode) {
      // Enter and Tab of a Visual Block go in on each line, Enter with the indent that it gives on that line; the editor's own handler would change one line
      if (ranges?.length > 1 && !code.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return inBlock((from, to) => [from, to, event.key === "Tab" ? "\t" : newLine(area.value.slice(area.value.lastIndexOf("\n", from - 1) + 1, from))]);
      }
      // Enter and Tab of Replace mode put in a line break or a tab, as Vim does, and Backspace takes them back
      if (cm.state.overwrite && !code.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const at = area.selectionStart;
        typing = true;
        try { edit(at, area.selectionEnd, event.key === "Tab" ? "\t" : newLine(area.value.slice(area.value.lastIndexOf("\n", at - 1) + 1, at))); } finally { typing = false; }
        return;
      }
      // a cursor key starts a new undo block, as in Vim: the text typed after it is a change of its own
      if (/^(Arrow|Home$|End$|Page)/.test(event.key) && !code.suggesting) seal();
      // the text field types; Escape closes the list of suggestions or a template's fields first
      if (event.key !== "Escape" || code.suggesting) return;
    } else if (event.key === "Tab") return event.stopImmediatePropagation(); // Tab in Normal mode leaves the text field
    const key = vimApi.vimKeyFromEvent(event, vim);
    if (!key) return;
    keyRow = cm.getCursor().line;
    const handled = keyed(() => cm.operation(() => vimApi.handleKey(cm, key, "user")));
    // a key that vim.js does not know is the editor's (Ctrl+S, Ctrl+Enter, F8); a character is never typed outside Insert mode
    if (handled || (!cm.state.vim.insertMode && event.key.length === 1 && !event.ctrlKey)) event.preventDefault();
    show();
  }

  /** A click in Insert mode starts a new undo block, as a cursor key does. */
  function clicked() { if (cm.state.vim?.insertMode) seal(); }

  /** The mode name and the text field's mark for the caret; vim.js says the mode in its vim-mode-change event. */
  function show() {
    const vim = cm.state.vim;
    if (!vim) return;
    const mode = line.querySelector("input") ? "command-line" : (vim.insertMode ? (cm.state.overwrite ? "replace" : "insert") : vim.visualMode ? (vim.visualBlock ? "visual-block" : vim.visualLine ? "visual-line" : "visual") : "normal");
    area.dataset.vim = status.dataset.mode = mode;
    const recording = vimApi.getVimGlobalState_().macroModeState;
    status.textContent = NAMES[mode] + (recording.isRecording ? ` · recording @${recording.latestRegister}` : "");
  }

  return {
    /** Turn Vim mode on in Normal mode at the cursor, or off: the text and the cursor stay. A second call with the same value does nothing. */
    toggle(next) {
      if (next === on_) return;
      on_ = next;
      if (on_) {
        shown = area.value;
        area.addEventListener("keydown", onKey, true);
        area.addEventListener("input", changed);
        area.addEventListener("beforeinput", guard, true);
        area.addEventListener("mousedown", clicked);
        document.addEventListener("selectionchange", moved);
        blocks = [];
        redos = [];
        open = null;
        cm.on("vim-mode-change", show);
        vimApi.enterVimMode(cm);
        const at = area.selectionStart;
        select(at, at);
        show();
      } else {
        // the cursor stays where Vim shows it: in Visual mode that is the head of the selection
        const vim = cm.state.vim, at = vim.visualMode ? indexFromPos(vim.sel.head) : area.selectionStart;
        // Insert and Visual mode end first, so vim.js removes its own listeners of those modes
        cm.operation(() => { if (vim.insertMode) vimApi.exitInsertMode(cm, true); else if (vim.visualMode) vimApi.exitVisualMode(cm, false); });
        vimApi.leaveVimMode(cm);
        cm.off("vim-mode-change", show);
        area.removeEventListener("keydown", onKey, true);
        area.removeEventListener("input", changed);
        area.removeEventListener("beforeinput", guard, true);
        area.removeEventListener("mousedown", clicked);
        document.removeEventListener("selectionchange", moved);
        marks.clear();
        handles.clear();
        // vim.js starts again with no search state and no selections: the marks of the old ones would come back on the next key
        overlay = ranges = null;
        replaced = [];
        code.decorate([]);
        area.setSelectionRange(at, at);
        delete area.dataset.vim;
        line.hidden = true;
      }
      bar.hidden = !on_;
    },
  };
}
