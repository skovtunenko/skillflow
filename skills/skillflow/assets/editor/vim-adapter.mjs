// Vim mode of the text field, with the engine of @replit/codemirror-vim-core. vim.js drives an editor of CodeMirror 5; this module gives it
// a small stand-in of that editor over the text field. Only what vim.js needs for the agreed keys is here. The text field stays the text:
// each operation of vim.js goes in through code.setText as one edit, as typing does, and the browser's Undo is the one undo history.
// Insert mode is the text field's own typing; vim.js reads that typing from the change events, so `.` and macros repeat it.
// The browser records each typed character as a step of its Undo; u and Ctrl+r take back and put back the undo block of one Vim command.
import {initVim} from "../../scripts/_vendor/codemirror-vim-core/vim.js";
import {newLine} from "./complete.mjs";

const CODE_PANE_LINE_HEIGHT_PX = 20;
const ENOUGH_MARKS_TO_SEE = 2000;
const NAMES = {normal: "NORMAL", insert: "INSERT", replace: "REPLACE", visual: "VISUAL", "visual-line": "VISUAL LINE", "visual-block": "VISUAL BLOCK", "command-line": "COMMAND"};

class Pos { constructor(line, ch, sticky) { Object.assign(this, {line, ch, sticky}); } }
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
  let draft = null;
  const doc = {
    get value() { return (draft ?? area).value; }, get selectionStart() { return (draft ?? area).selectionStart; }, get selectionEnd() { return (draft ?? area).selectionEnd; },
    get selectionDirection() { return (draft ?? area).selectionDirection; },
    setSelectionRange(start, end, way = "none") {
      if (!draft) return area.setSelectionRange(start, end, way);
      const most = draft.value.length;
      Object.assign(draft, {selectionStart: Math.min(start, most), selectionEnd: Math.min(end, most), selectionDirection: way});
    },
  };
  const lines = () => doc.value.split("\n");
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const charLengthAfter = (at) => (doc.value.codePointAt(at) > 0xffff ? 2 : 1);
  const charLengthBefore = (at) => (at > 1 && /[\uDC00-\uDFFF]/.test(doc.value[at - 1]) && /[\uD800-\uDBFF]/.test(doc.value[at - 2]) ? 2 : 1);
  const posFromIndex = (offset) => { const before = doc.value.slice(0, clamp(offset, 0, doc.value.length)).split("\n"); return new Pos(before.length - 1, before.at(-1).length); };
  // a line before the first is the start of the text, a line after the last its end, as in CodeMirror: dd on the last line deletes up to there
  const indexFromPos = ({line: at, ch}) => {
    const all = lines(), row = clamp(at, 0, all.length - 1), col = at < 0 ? 0 : at > row ? Infinity : ch ?? Infinity;
    return all.slice(0, row).reduce((sum, text) => sum + text.length + 1, 0) + clamp(col, 0, all[row].length);
  };
  const commonPrefixAndSuffix = (before, after) => {
    let prefix = 0, suffix = 0;
    while (prefix < Math.min(before.length, after.length) && before[prefix] === after[prefix]) prefix++;
    while (suffix < Math.min(before.length, after.length) - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
    return {prefix, suffix};
  };
  // a column of the monospace text, a tab as far as the next stop of 4; charCoords gives columns as `left`, which only vim.js reads
  const column = (pos) => [...(lines()[pos.line] ?? "").slice(0, pos.ch)].reduce((col, char) => (char === "\t" ? col + 4 - (col % 4) : col + 1), 0);
  const atColumn = (row, col) => { let ch = 0, at = 0; for (const char of lines()[row] ?? "") { const next = char === "\t" ? at + 4 - (at % 4) : at + 1; if (next > col) break; at = next; ch += char.length; } return ch; };

  // shown: the text at the last change event; chosen: the selection that this module set, so its own selectionchange is no cursor activity;
  let on_ = false, shown = doc.value, chosen = null, lastEditEnd = 0, blockRanges = null, rowAtLastKey = 0;
  let replaced = [], typingInReplaceMode = false, restoringReplaced = false, searchQuery = null;
  // undo blocks, as Vim's: the change of one command, from its first edit until Vim waits for a key outside Insert mode, with its Insert run.
  // A block is {before, after, steps, spare}: the texts around it and the number of its edits, which bounds the browser's steps that u takes.
  // spare: the steps of the blocks above that u left in the browser's history: a run that gave the old text back (ab, Backspace twice)
  // reaches its old text before its first edit, and the edits under that point go to the block below.
  let undoBlocks = [], redoBlocks = [], openUndoBlock = null, vimCommandsRunning = 0, runningBrowserHistory = false;
  const bookmarks = new Set();
  // handles: the line handles of :g, as offsets of line starts; a handle whose line start was deleted has no line (null), as upstream's cm_adapter.ts
  const handles = new Set();
  // exact: the change that this module is making, as vim.js meant it; a diff of the texts cannot tell which of two equal lines went
  let exact = null;
  let puttingOwnText = false;
  // the lines that an indent command changes: a range that ends at the start of a line leaves that line out, as in CodeMirror
  const setIndent = (row, indent) => { const start = indexFromPos(new Pos(row, 0)); edit(start, start + /^[\t ]*/.exec(lines()[row])[0].length, indent); };
  const patternForAllMatches = (query) => new RegExp(query.source, [...new Set(query.flags.replace(/[gy]/g, "") + "gm")].join(""));
  const selectedRows = () => { const from = cm.getCursor("start"), to = cm.getCursor("end"); return [from.line, to.ch || to.line === from.line ? to.line : to.line - 1]; };

  /** Put `insert` in the place of start..end through the editor's own path; the change event comes from the input event. */
  function edit(start, end, insert) {
    exact = {start, removed: end - start, added: insert.length};
    put(doc.value.slice(0, start) + insert + doc.value.slice(end));
    exact = null;
    select(start + insert.length, start + insert.length);
  }
  function put(newText) {
    if (!cm.curOp) return type(newText);
    draft ??= {selectionStart: area.selectionStart, selectionEnd: area.selectionEnd, selectionDirection: area.selectionDirection};
    draft.value = newText;
    onTextChanged();
  }
  // code.setText focuses the text field for the browser's Undo; a prompt that makes the edit (y of :s///c) keeps the focus, so it stays open
  function type(text) {
    const typing = document.activeElement;
    puttingOwnText = true;
    try { code.setText(text, true); } finally { puttingOwnText = false; }
    if (typing !== area && line.contains?.(typing)) typing.focus({preventScroll: true});
  }
  function commitDraft() {
    if (!draft) return;
    const {value, selectionStart, selectionEnd, selectionDirection} = draft;
    draft = null;
    if (value !== area.value) type(value);
    area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    chosen = [area.selectionStart, area.selectionEnd];
  }
  // the cursors after each of `spans` ([from, to, insert], from the first to the last) took its insert, as CodeMirror leaves them
  const cursorsAfter = (spans) => { let shift = 0; return spans.map(([from, to, insert]) => { const at = posFromIndex(from + shift + insert.length); shift += insert.length - (to - from); return {anchor: at, head: at}; }); };
  function select(anchor, head) {
    blockRanges = null;
    doc.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? "backward" : "forward");
    chosen = [doc.selectionStart, doc.selectionEnd];
    if (cm.curOp) cm.curOp.cursorActivity = true; else signal(cm, "cursorActivity", cm);
  }
  function endUndoBlock() {
    if (openUndoBlock && openUndoBlock.before !== doc.value) undoBlocks.push({before: openUndoBlock.before, after: doc.value, steps: openUndoBlock.steps});
    else if (openUndoBlock && undoBlocks.length) undoBlocks.at(-1).spare = (undoBlocks.at(-1).spare ?? 0) + openUndoBlock.steps;
    openUndoBlock = null;
  }
  function asOneUndoBlock(run, endsBlock = true) {
    vimCommandsRunning++;
    try { return run(); } finally { if (!--vimCommandsRunning && endsBlock && !cm.state.vim?.insertMode) endUndoBlock(); }
  }
  /**
   * u and Ctrl+r: the browser's Undo and Redo, one undo block at a time. The browser goes step by step until the text is the one before
   * (after) the block, and never more steps than the block's edits, so a history that changed under the blocks (Format, the history bar,
   * the browser's own Undo) costs no more than the block. A text that is not the block's takes one step of the browser. vim.js wants the
   * cursor at the start of the change.
   */
  function history(command) {
    commitDraft(); // the browser's history works on the text field
    endUndoBlock();
    const back = command === "undo", from = back ? undoBlocks : redoBlocks, block = from.at(-1), start = doc.value;
    const [have, want] = back ? ["after", "before"] : ["before", "after"], whole = block?.[have] === start;
    const most = whole ? block.steps + (block.spare ?? 0) : 1;
    let taken = 0;
    runningBrowserHistory = true;
    try {
      do {
        const before = doc.value;
        document.execCommand(command);
        const browserHasNoMoreSteps = doc.value === before;
        if (browserHasNoMoreSteps) break;
        taken++;
      } while (whole && doc.value !== block[want] && taken < most);
    } finally { runningBrowserHistory = false; }
    if (whole) {
      from.pop();
      if (from.length) from.at(-1).spare = (from.at(-1).spare ?? 0) + most - taken;
      (back ? redoBlocks : undoBlocks).push({...block, steps: Math.max(taken, 1), spare: 0});
    }
    const nothingToUndo = doc.value === start;
    if (nothingToUndo) return;
    const at = commonPrefixAndSuffix(start, doc.value).prefix;
    select(at, at);
  }

  const cm = {
    state: {}, marks: {}, curOp: null, options: {}, _handlers: {}, $mid: 0, virtualSelection: null,
    on: (type, f) => on(cm, type, f), off: (type, f) => off(cm, type, f), signal: (type, ...args) => signal(cm, type, ...args),
    firstLine: () => 0, lastLine: () => lines().length - 1, lineCount: () => lines().length,
    getLine: (row) => lines()[row], getValue: () => doc.value, indexFromPos, posFromIndex,
    clipPos: (pos) => posFromIndex(indexFromPos(pos)),
    getRange: (from, to) => doc.value.slice(indexFromPos(from), indexFromPos(to)),
    getLastEditEnd: () => posFromIndex(lastEditEnd),
    getLineHandle(row) { const handle = {offset: indexFromPos(new Pos(row, 0))}; handles.add(handle); return handle; },
    getLineNumber: ({offset}) => { if (offset == null) return null; const pos = posFromIndex(offset); return pos.ch ? null : pos.line; },
    releaseLineHandles: () => handles.clear(),
    getCursor(which = "head") {
      const {selectionStart: start, selectionEnd: end, selectionDirection: way} = doc, back = way === "backward";
      return posFromIndex(which === "start" ? start : which === "end" ? end : (which === "anchor") === back ? end : start);
    },
    listSelections: () => blockRanges ?? [{anchor: cm.getCursor("anchor"), head: cm.getCursor("head")}],
    setSelection: (anchor, head = anchor) => select(indexFromPos(anchor), indexFromPos(head)),
    // the text field shows the primary range of a Visual Block; draw() marks the other lines over the text
    setSelections(list, primary = 0) {
      cm.setSelection(list[primary].anchor, list[primary].head);
      if (list.length > 1) blockRanges = list.map(({anchor, head}) => ({anchor: cm.clipPos(anchor), head: cm.clipPos(head)}));
    },
    setCursor: (row, ch) => cm.setSelection(typeof row === "number" ? new Pos(row, ch) : row),
    somethingSelected: () => cm.getSelections().some(Boolean),
    getSelection: () => cm.getSelections().join("\n"),
    getSelections: () => cm.listSelections().map(({anchor, head}) => doc.value.slice(...[indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b))),
    isInMultiSelectMode: () => false, virtualSelectionMode: () => false, forEachSelection: (command) => command(),
    replaceRange: (text, from, to = from) => edit(indexFromPos(from), indexFromPos(to), text),
    replaceSelection: (text) => cm.replaceSelections(cm.listSelections().map(() => text)),
    // all ranges in one edit, from the last to the first, so the offsets of the others stay; the cursor goes to the end of the first,
    // and a Visual Block keeps a cursor on each line, which c counts for its Insert mode
    replaceSelections(texts) {
      const spans = cm.listSelections().map(({anchor, head}, i) => [...[indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b), texts[i] ?? ""]).sort((a, b) => a[0] - b[0]);
      let text = doc.value;
      for (const [from, to, insert] of [...spans].reverse()) text = text.slice(0, from) + insert + text.slice(to);
      if (spans.length === 1) exact = {start: spans[0][0], removed: spans[0][1] - spans[0][0], added: spans[0][2].length};
      put(text);
      exact = null;
      const at = spans[0][0] + spans[0][2].length;
      select(at, at);
      if (spans.length > 1) blockRanges = cursorsAfter(spans);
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
      else if (name === "indentAuto") for (let at = from; at <= to; at++) setIndent(at, at ? newLine(lines()[at - 1]).slice(1).slice(/^\s*\}/.test(lines()[at]) ? 1 : 0) : "");
      else if (name === "toggleLineComment") {
        const rowsWithText = [...Array(to - from + 1).keys()].map((i) => from + i).filter((at) => lines()[at].trim()), uncomment = rowsWithText.every((at) => /^\s*\/\//.test(lines()[at]));
        for (const at of rowsWithText) { const lead = /^\s*/.exec(lines()[at])[0].length, start = indexFromPos(new Pos(at, lead)); edit(start, start + (uncomment ? /^\/\/ ?/.exec(lines()[at].slice(lead))[0].length : 0), uncomment ? "" : "// "); }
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
        while (op.$d === 1 && (draft || op.change || op.cursorActivity)) {
          commitDraft();
          const {change, changeHandlers, cursorActivity} = op;
          Object.assign(op, {change: null, lastChange: null, changeHandlers: null, cursorActivity: false});
          if (change) for (const f of changeHandlers) f(cm, change);
          if (cursorActivity) { signal(cm, "cursorActivity", cm); code.reveal(); }
        }
        if (!--op.$d) { cm.curOp = null; draw(); }
      }
    },
    // insertLeft: text typed at the bookmark goes to its left, so the bookmark moves after it (assoc 1); a bookmark in deleted text is gone
    setBookmark(pos, options) {
      const mark = {offset: indexFromPos(pos), assoc: options?.insertLeft ? 1 : -1, find: () => (mark.offset == null ? null : posFromIndex(mark.offset)), clear: () => bookmarks.delete(mark)};
      bookmarks.add(mark);
      return mark;
    },
    getSearchCursor(query, pos) {
      const pattern = patternForAllMatches(query);
      let last = null, start = indexFromPos(pos.ch === undefined ? {line: pos.line, ch: Infinity} : pos);
      const matchAt = (from) => { pattern.lastIndex = from; const found = pattern.exec(doc.value); return found && {from: found.index, to: found.index + found[0].length, match: found}; };
      const cursor = {
        find(back) {
          if (back) {
            const before = last ? (last.from === last.to ? last.to - 1 : last.from) : start;
            let found = null;
            for (let next = matchAt(0); next && next.from < before; next = matchAt(next.to > next.from ? next.to : next.to + 1)) found = next;
            last = found;
          } else {
            const from = last ? (last.from === last.to ? last.to + 1 : last.to) : start;
            last = from > doc.value.length ? null : matchAt(from);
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
    addOverlay(searchOverlay) { searchQuery = searchOverlay?.query ?? null; draw(); },
    removeOverlay() { searchQuery = null; draw(); },
    scanForBracket(pos, dir, style, config) {
      const brackets = config?.bracketRegex ?? /[(){}[\]]/, text = doc.value, pairs = {"(": ")", "[": "]", "{": "}", ")": "(", "]": "[", "}": "{"};
      const stack = [];
      for (let at = indexFromPos(pos) + (dir > 0 ? 0 : -1); at >= 0 && at < text.length; at += dir) {
        const char = text[at];
        if (!brackets.test(char)) continue;
        if ((dir > 0) === ")]}".includes(char)) { if (stack.length && stack.at(-1) === pairs[char]) stack.pop(); else if (!stack.length) return {pos: posFromIndex(at), ch: char}; else return null; } else stack.push(char);
      }
      return null;
    },
    findMatchingBracket(pos) {
      const at = indexFromPos(pos), char = doc.value[at], open = "([{".includes(char);
      if (!char || !"()[]{}".includes(char)) return {to: undefined};
      const found = cm.scanForBracket(posFromIndex(open ? at + 1 : at), open ? 1 : -1, null, {bracketRegex: open ? new RegExp(`[${"\\" + char}${"\\" + {"(": ")", "[": "]", "{": "}"}[char]}]`) : new RegExp(`[${"\\" + char}${"\\" + {")": "(", "]": "[", "}": "{"}[char]}]`)});
      return {to: found?.pos};
    },
    defaultTextHeight: () => CODE_PANE_LINE_HEIGHT_PX,
    getScrollInfo: () => ({left: area.scrollLeft, top: area.scrollTop, height: area.scrollHeight, width: area.scrollWidth, clientHeight: area.clientHeight, clientWidth: area.clientWidth}),
    scrollTo(x, y) { if (x != null) area.scrollLeft = x; if (y != null) area.scrollTop = y; },
    scrollIntoView: () => { if (!draft) code.reveal(); }, // the end of the operation brings the cursor into view
    charCoords: (pos) => ({left: column(pos), top: pos.line * CODE_PANE_LINE_HEIGHT_PX, bottom: (pos.line + 1) * CODE_PANE_LINE_HEIGHT_PX}),
    coordsChar: ({left, top}) => { const row = clamp(Math.floor(top / CODE_PANE_LINE_HEIGHT_PX), 0, lines().length - 1); return new Pos(row, atColumn(row, left)); },
    findPosV(start, amount, unit, goal) {
      const row = start.line + (unit === "page" ? Math.round(amount * Math.max(1, Math.floor(area.clientHeight / CODE_PANE_LINE_HEIGHT_PX))) : amount), last = lines().length - 1;
      const pos = new Pos(clamp(row, 0, last), 0);
      pos.ch = atColumn(pos.line, goal ?? column(start));
      if (row < 0 || row > last) pos.hitSide = true;
      return pos;
    },
    moveH(increment) { const at = indexFromPos(cm.getCursor()) + increment; select(at, at); },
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
      showMode();
      let closed = false;
      const close = (value) => {
        if (typeof value === "string") { input.value = value; return; }
        if (closed) return;
        closed = true;
        // the keys of a prompt (y of :s///c) make one undo block, which ends with the prompt
        if (!cm.state.vim?.insertMode) endUndoBlock();
        if (line.firstChild === template) { line.replaceChildren(); line.hidden = true; }
        if (!line.querySelector("input")) area.focus({preventScroll: true});
        options.onClose?.(line);
        showMode();
      };
      if (options.value) input.value = options.value;
      if (options.onKeyUp) input.addEventListener("keyup", (event) => options.onKeyUp(event, input.value, close));
      input.addEventListener("keydown", (event) => {
        if (asOneUndoBlock(() => options.onKeyDown?.(event, input.value, close), false)) return;
        if (event.key === "Enter") asOneUndoBlock(() => callback?.(input.value));
        if (event.key === "Escape" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); close(); }
      });
      input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) close(); }));
      const promptText = input.parentElement.textContent.trim();
      const nameForScreenReader = promptText === ":" ? "Vim command" : promptText === "/" || promptText === "?" ? "Vim search" : promptText;
      input.setAttribute("aria-label", nameForScreenReader);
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
      newlineAndIndent() {
        const at = doc.selectionStart, text = doc.value, row = posFromIndex(at).line;
        const vimWentToLineAbove = row < rowAtLastKey;
        edit(at, doc.selectionEnd, vimWentToLineAbove ? "\n" + /^[\t ]*/.exec(lines()[rowAtLastKey])[0] : newLine(text.slice(text.lastIndexOf("\n", at - 1) + 1, at)));
      },
    },
    // the keys that vim.js replays for `.` after Backspace or Delete in Insert mode
    lookupKey(key, map, handle) {
      const at = doc.selectionStart;
      if (key === "Backspace" && cm.state.overwrite) handle(replaceBack);
      else if (key === "Backspace" && at > 0) handle(() => edit(at - charLengthBefore(at), at, ""));
      else if (key === "Delete") handle(() => edit(at, at + charLengthAfter(at), ""));
    },
  };
  const vimApi = initVim(CM);

  function whereTextsDiffer(before, after) { const {prefix, suffix} = commonPrefixAndSuffix(before, after); return {start: prefix, added: after.length - suffix - prefix, removed: before.length - suffix - prefix}; }
  function onTextChanged(event) {
    const before = shown, after = doc.value;
    const isOwnEdit = exact && before.length - exact.removed + exact.added === after.length;
    const found = isOwnEdit ? exact : whereTextsDiffer(before, after), {added, removed} = found;
    const typed = doc.selectionEnd - added;
    const start = !isOwnEdit && added && !removed && typed >= 0 && typed < found.start && before.slice(0, typed) + after.slice(typed, typed + added) + before.slice(typed) === after ? typed : found.start;
    shown = after;
    if (!on_ || (!added && !removed)) return;
    // the undo blocks: the browser's own Undo key ends the open block; any other change grows it, and a change outside a key of vim.js
    // and outside Insert mode (Format, the history bar, the file on disk) is a block of its own
    if (runningBrowserHistory) { /* u and Ctrl+r keep the blocks */ } else if (/^history/.test(event?.inputType ?? "")) endUndoBlock();
    else {
      openUndoBlock ??= {before, steps: 0};
      if (!draft?.countedAsOneBrowserStep) openUndoBlock.steps++;
      if (draft) draft.countedAsOneBrowserStep = true;
      redoBlocks = [];
      if (!vimCommandsRunning && !cm.state.vim?.insertMode) endUndoBlock();
    }
    blockRanges = null;
    lastEditEnd = start + added;
    // Replace mode remembers each character that its keys type (a character, Enter, Tab, a `.` that repeats R) with the text it took the place of;
    // another change (Undo, Format, the file on disk) moves the text under the old entries, so they go
    const playing = vimApi.getVimGlobalState_().macroModeState.isPlaying;
    if (restoringReplaced) { /* the entry left `replaced` already */ } else if (!cm.state.overwrite || !cm.state.vim?.insertMode || !(typingInReplaceMode || playing) || !added) replaced = [];
    else {
      const olds = [...before.slice(start, start + removed)], typed = [...after.slice(start, start + added)];
      let at = start;
      for (const [i, char] of typed.entries()) { replaced.push({start: at, end: at + char.length, old: i === typed.length - 1 ? olds.slice(i).join("") : olds[i] ?? ""}); at += char.length; }
    }
    // a bookmark as CodeMirror 6 maps it (mapPos with TrackDel): gone inside deleted text, at the start of a replaced range, after it at its end
    for (const mark of bookmarks) {
      const at = mark.offset;
      if (at == null || at < start) continue;
      mark.offset = at > start + removed ? at + added - removed : at > start && at < start + removed ? null : at === start + removed && (removed || mark.assoc > 0) ? start + added : start;
    }
    for (const handle of handles) if (handle.offset != null && handle.offset >= start) handle.offset = handle.offset < start + removed ? null : handle.offset + added - removed;
    // the old text that Backspace of Replace mode gives back is a delete for vim.js (CodeMirror's origin of Backspace): `.` repeats the key, not that text
    const change = {from: posFromIndex(start), to: posFromIndex(start + added), text: after.slice(start, start + added).split("\n"), removed: before.slice(start, start + removed).split("\n"), origin: restoringReplaced ? "+delete" : code.loading && !puttingOwnText ? "setValue" : undefined};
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
    const spans = blockRanges.map(({anchor, head}) => [indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]).map(([from, to], i) => change(from, to, i));
    cm.operation(() => {
      let shift = 0;
      for (const [start, end, text] of spans) {
        if (start !== end || text) edit(start + shift, end + shift, text);
        shift += text.length - (end - start);
      }
      // vim.js counts the lines of the block when the changes come, and records the text of the first change only
      blockRanges = cursorsAfter(spans);
      const at = indexFromPos(blockRanges[0].head);
      doc.setSelectionRange(at, at);
      chosen = [at, at];
    });
    // vim.js skips the next changes up to the number of lines; a line that did not change (Backspace at its start) would leave the count
    // above 1, and vim.js would skip the first change of the next Insert run
    vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.ignoreCount = 0;
  }
  /** Backspace in Replace mode, as in Vim: a character that this run typed gets its old text back; before those, the cursor moves left in its line. */
  // One operation, so vim.js sees one cursor move with the change; a cursor move without a change would end its record of the Insert run for `.`
  function replaceBack() {
    const at = doc.selectionStart, last = replaced.at(-1);
    cm.operation(() => {
      if (last?.end === at) {
        replaced.pop();
        restoringReplaced = true;
        try { edit(last.start, last.end, last.old); } finally { restoringReplaced = false; }
        select(last.start, last.start);
      } else if (at > 0 && doc.value[at - 1] !== "\n") {
        vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.expectCursorActivityForChange = true; // the move is part of the Backspace that vim.js recorded
        select(at - charLengthBefore(at), at - charLengthBefore(at));
      }
    });
  }
  function draw() {
    const out = [], [start, end] = [doc.selectionStart, doc.selectionEnd], text = doc.value, rows = text.split("\n");
    // the offset where each line starts, once for each draw: a search can give many matches
    const starts = [0];
    for (const row of rows) starts.push(starts.at(-1) + row.length + 1);
    const rowOf = (at) => { let low = 0, high = rows.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (starts[mid] <= at) low = mid; else high = mid - 1; } return low; };
    // shortcut: a column counts each character as one; a wide character (an emoji, CJK) shifts the marks after it on its line, measure the text if such lines matter
    const col = (row, ch) => [...rows[row].slice(0, ch)].reduce((sum, char) => (char === "\t" ? sum + 4 - (sum % 4) : sum + 1), 0);
    const markRange = (from, to, kind) => {
      for (let row = rowOf(from), last = rowOf(to); row <= last; row++) {
        const a = row === rowOf(from) ? from - starts[row] : 0, b = row === last ? to - starts[row] : rows[row].length, left = col(row, a);
        if (b > a || from === to) out.push({line: row, col: left, width: col(row, b) - left, kind});
      }
    };
    for (const {anchor, head} of (on_ && blockRanges) || []) {
      const [a, b] = [indexFromPos(anchor), indexFromPos(head)].sort((x, y) => x - y);
      if ((a !== start || b !== end) && (a !== b || cm.state.vim.insertMode)) markRange(a, b, a === b ? "caret" : "sel");
    }
    if (on_ && searchQuery) for (const found of text.matchAll(patternForAllMatches(searchQuery))) {
      if (out.length > ENOUGH_MARKS_TO_SEE) break;
      if (found[0]) markRange(found.index, found.index + found[0].length, "match");
    }
    code.decorate(out);
  }
  function moved() {
    if (!on_ || document.activeElement !== area || (chosen && chosen[0] === doc.selectionStart && chosen[1] === doc.selectionEnd)) return;
    chosen = blockRanges = null;
    replaced = [];
    if (!cm.curOp) signal(cm, "cursorActivity", cm);
    draw();
  }
  // (vim.js can enter Insert mode without a key, after a paste: the guard reads its state, not the last mode shown)
  function guard(event) {
    const type = event.inputType, take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
    if (!cm.state.vim.insertMode) { if (/^insert(Text|CompositionText)$/.test(type)) take(); return; }
    const at = doc.selectionStart, charUnderCursor = doc.value[at];
    if (cm.state.overwrite && type === "insertText" && at === doc.selectionEnd) {
      take();
      typingInReplaceMode = true;
      try { edit(at, charUnderCursor && charUnderCursor !== "\n" ? at + charLengthAfter(at) : at, event.data); } finally { typingInReplaceMode = false; }
    } else if (cm.state.overwrite && type === "deleteContentBackward" && at === doc.selectionEnd) {
      take();
      replaceBack();
    // a Visual Block: typing, a paste, Backspace, and Delete go to each line; a paste with one line for each line of the block gives each its own
    // Backspace and Delete stop at the ends of each line, as the block keeps one cursor in each line
    } else if (blockRanges?.length > 1) {
      if (type === "insertText" || type === "insertFromPaste") {
        // the text field keeps LF only: a pasted CRLF would make the offsets of the next lines wrong
        const text = (event.data ?? event.dataTransfer?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n"), rows = text.split("\n");
        take();
        inBlock((from, to, i) => [from, to, rows.length === blockRanges.length ? rows[i] : text]);
      } else if (type === "deleteContentBackward") {
        take();
        inBlock((from, to) => [from === to && posFromIndex(from).ch ? from - charLengthBefore(from) : from, to, ""]);
      } else if (type === "deleteContentForward") {
        take();
        inBlock((from, to) => [from, from === to && to < doc.value.length && doc.value[to] !== "\n" ? to + charLengthAfter(to) : to, ""]);
      }
    }
  }

  function onKey(event) {
    const keyOfBrowserOrEditor = event.isComposing || event.altKey || event.metaKey;
    if (keyOfBrowserOrEditor) return;
    const vim = cm.state.vim;
    const ctrlCCopiesNothing = CM.isMac || doc.selectionStart === doc.selectionEnd;
    const latinKeyAtPlace = (event.key?.charCodeAt(0) > 127 ? {BracketLeft: "[", KeyC: "c"}[event.code] : event.key)?.toLowerCase();
    const leavesInsertMode = vim.insertMode && event.ctrlKey && !event.shiftKey && (latinKeyAtPlace === "[" || (latinKeyAtPlace === "c" && ctrlCCopiesNothing));
    if (vim.insertMode) {
      if (blockRanges?.length > 1 && !code.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return inBlock((from, to) => [from, to, event.key === "Tab" ? "\t" : newLine(doc.value.slice(doc.value.lastIndexOf("\n", from - 1) + 1, from))]);
      }
      if (cm.state.overwrite && !code.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const at = doc.selectionStart;
        typingInReplaceMode = true;
        try { edit(at, doc.selectionEnd, event.key === "Tab" ? "\t" : newLine(doc.value.slice(doc.value.lastIndexOf("\n", at - 1) + 1, at))); } finally { typingInReplaceMode = false; }
        return;
      }
      // a cursor key starts a new undo block, as in Vim: the text typed after it is a change of its own
      if (/^(Arrow|Home$|End$|Page)/.test(event.key) && !code.suggesting) endUndoBlock();
      // Escape closes the list of suggestions or a template's fields first, and so do the two other keys, as an Escape of the text field
      if (leavesInsertMode && code.suggesting) { event.preventDefault(); area.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true})); return; }
      if (!leavesInsertMode && (event.key !== "Escape" || code.suggesting)) return;
    } else if (event.key === "Tab") return event.stopImmediatePropagation(); // Tab in Normal mode leaves the text field
    const key = leavesInsertMode ? "<Esc>" : vimApi.vimKeyFromEvent(event, vim);
    if (!key) return;
    rowAtLastKey = cm.getCursor().line;
    const vimKnowsKey = asOneUndoBlock(() => cm.operation(() => vimApi.handleKey(cm, key, "user")));
    const wouldTypeOutsideInsertMode = !cm.state.vim.insertMode && event.key.length === 1 && !event.ctrlKey;
    if (vimKnowsKey || wouldTypeOutsideInsertMode) event.preventDefault();
    showMode();
  }

  function startNewUndoBlockOnClick() { if (cm.state.vim?.insertMode) endUndoBlock(); }

  /** The mode name and the text field's mark for the caret; vim.js says the mode in its vim-mode-change event. */
  function showMode() {
    const vim = cm.state.vim;
    if (!vim) return;
    const mode = line.querySelector("input") ? "command-line" : (vim.insertMode ? (cm.state.overwrite ? "replace" : "insert") : vim.visualMode ? (vim.visualBlock ? "visual-block" : vim.visualLine ? "visual-line" : "visual") : "normal");
    area.dataset.vim = status.dataset.mode = mode;
    const recording = vimApi.getVimGlobalState_().macroModeState;
    status.textContent = NAMES[mode] + (recording.isRecording ? ` · recording @${recording.latestRegister}` : "");
  }

  return {
    toggle(next) {
      if (next === on_) return;
      on_ = next;
      if (on_) {
        shown = doc.value;
        area.addEventListener("keydown", onKey, true);
        area.addEventListener("input", onTextChanged);
        area.addEventListener("beforeinput", guard, true);
        area.addEventListener("mousedown", startNewUndoBlockOnClick);
        document.addEventListener("selectionchange", moved);
        undoBlocks = [];
        redoBlocks = [];
        openUndoBlock = null;
        cm.on("vim-mode-change", showMode);
        vimApi.enterVimMode(cm);
        const at = doc.selectionStart;
        select(at, at);
        showMode();
      } else {
        const vim = cm.state.vim, whereVimShowsCursor = vim.visualMode ? indexFromPos(vim.sel.head) : doc.selectionStart;
        // Insert and Visual mode end first, so vim.js removes its own listeners of those modes
        cm.operation(() => { if (vim.insertMode) vimApi.exitInsertMode(cm, true); else if (vim.visualMode) vimApi.exitVisualMode(cm, false); });
        vimApi.leaveVimMode(cm);
        cm.off("vim-mode-change", showMode);
        area.removeEventListener("keydown", onKey, true);
        area.removeEventListener("input", onTextChanged);
        area.removeEventListener("beforeinput", guard, true);
        area.removeEventListener("mousedown", startNewUndoBlockOnClick);
        document.removeEventListener("selectionchange", moved);
        bookmarks.clear();
        handles.clear();
        // vim.js starts again with no search state and no selections: the marks of the old ones would come back on the next key
        searchQuery = blockRanges = null;
        replaced = [];
        code.decorate([]);
        doc.setSelectionRange(whereVimShowsCursor, whereVimShowsCursor);
        delete area.dataset.vim;
        line.hidden = true;
      }
      bar.hidden = !on_;
    },
  };
}
