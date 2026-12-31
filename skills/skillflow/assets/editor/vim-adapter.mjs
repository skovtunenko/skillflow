// Vim mode of the text field, with the engine of @replit/codemirror-vim-core. vim.js drives an editor of CodeMirror 5; this module gives it
// a small stand-in of that editor over the text field. Only what vim.js needs for the agreed keys is here. The text field stays the text:
// each operation of vim.js goes in through textPane.setText as one edit, as typing does, and the browser's Undo is the one undo history.
// Insert mode is the text field's own typing; vim.js reads that typing from the change events, so `.` and macros repeat it.
// The browser records each typed character as a step of its Undo; u and Ctrl+r take back and put back the undo block of one Vim command.
import {initVim} from "../../scripts/_vendor/codemirror-vim-core/vim.js";
import {newLine} from "./complete.mjs";
import {measuredWidths} from "./suggest.mjs";

const CODE_PANE_LINE_HEIGHT_PX = 20;
const ENOUGH_MARKS_TO_SEE = 2000;
const TAB_SIZE = 4;
const COMMENTS_AND_STRINGS = /\/\/.*|\/\*(?:\/\*[\s\S]*?\*\/|(?!\*\/)[\s\S])*(?:\*\/|$)|(?<hashes>#+)("""|")[\s\S]*?(?:\2\k<hashes>|$)|"""[\s\S]*?(?:"""|$)|"(?:\\(?:\s+(?!\s)|\S)|[^"\\\n])*"/g;
const NAMES = {normal: "NORMAL", insert: "INSERT", replace: "REPLACE", visual: "VISUAL", "visual-line": "VISUAL LINE", "visual-block": "VISUAL BLOCK", "command-line": "COMMAND"};

class Pos { constructor(line, ch, sticky) { Object.assign(this, {line, ch, sticky}); } }
const on = (target, type, f) => { if (target.addEventListener) target.addEventListener(type, f); else (target._handlers[type] ??= []).push(f); };
const off = (target, type, f) => { if (target.removeEventListener) target.removeEventListener(type, f); else target._handlers[type] = (target._handlers[type] ?? []).filter((g) => g !== f); };
const signal = (target, type, ...args) => { for (const f of [...(target._handlers?.[type] ?? [])]) f(...args); };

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

export function vimMode(textPane, {save, status: modeName, line: commandLine, bar: statusLine}) {
  const area = textPane.area;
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
  const columnAfter = (col, char) => (char === "\t" ? col + TAB_SIZE - (col % TAB_SIZE) : col + 1);
  const columnsOf = (text) => [...text].reduce(columnAfter, 0);
  const column = (pos) => columnsOf((lines()[pos.line] ?? "").slice(0, pos.ch));
  const atColumn = (row, col) => { let ch = 0, at = 0; for (const char of lines()[row] ?? "") { const next = columnAfter(at, char); if (next > col) break; at = next; ch += char.length; } return ch; };
  const opensOneLineString = (offset) => {
    for (const {index, 0: found, groups} of doc.value.matchAll(COMMENTS_AND_STRINGS)) {
      if (index > offset) return false;
      if (index + (groups.hashes?.length ?? 0) === offset) return /^#*"(?!"")/.test(found);
    }
    return false;
  };

  let on_ = false, textAtLastChange = doc.value, ownSelection = null, lastEditEnd = 0, blockRanges = null, rowAtLastKey = 0;
  let replaced = [], typingInReplaceMode = false, restoringReplaced = false, searchQuery = null;
  let undoBlocks = [], redoBlocks = [], openUndoBlock = null, vimCommandsRunning = 0, runningBrowserHistory = false;
  const bookmarks = new Set();
  const lineHandles = new Set();
  let intendedChange = null;
  let puttingOwnText = false;
  const setIndent = (row, indent) => { const start = indexFromPos(new Pos(row, 0)); edit(start, start + /^[\t ]*/.exec(lines()[row])[0].length, indent); };
  const patternForAllMatches = (query) => new RegExp(query.source, [...new Set(query.flags.replace(/[gy]/g, "") + "gm")].join(""));
  const selectedRows = () => { const from = cm.getCursor("start"), to = cm.getCursor("end"); return [from.line, to.ch || to.line === from.line ? to.line : to.line - 1]; };

  function edit(start, end, insert) {
    intendedChange = {start, removed: end - start, added: insert.length};
    put(doc.value.slice(0, start) + insert + doc.value.slice(end));
    intendedChange = null;
    select(start + insert.length, start + insert.length);
  }
  function put(newText) {
    if (!cm.curOp) return type(newText);
    draft ??= {selectionStart: area.selectionStart, selectionEnd: area.selectionEnd, selectionDirection: area.selectionDirection};
    draft.value = newText;
    onTextChanged();
  }
  function type(text) {
    const typing = document.activeElement;
    puttingOwnText = true;
    try { textPane.setText(text, true); } finally { puttingOwnText = false; }
    if (typing !== area && commandLine.contains?.(typing)) typing.focus({preventScroll: true});
  }
  function commitDraft() {
    if (!draft) return;
    const {value, selectionStart, selectionEnd, selectionDirection} = draft;
    draft = null;
    if (value !== area.value) type(value);
    area.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
    ownSelection = [area.selectionStart, area.selectionEnd];
  }
  const cursorsAfterInserts = (spans) => { let shift = 0; return spans.map(([from, to, insert]) => { const at = posFromIndex(from + shift + insert.length); shift += insert.length - (to - from); return {anchor: at, head: at}; }); };
  function select(anchor, head) {
    blockRanges = null;
    doc.setSelectionRange(Math.min(anchor, head), Math.max(anchor, head), head < anchor ? "backward" : "forward");
    ownSelection = [doc.selectionStart, doc.selectionEnd];
    if (cm.curOp) cm.curOp.cursorActivity = true; else signal(cm, "cursorActivity", cm);
  }
  function endUndoBlock() {
    if (openUndoBlock && openUndoBlock.before !== doc.value) undoBlocks.push({before: openUndoBlock.before, after: doc.value, edits: openUndoBlock.edits});
    else if (openUndoBlock && undoBlocks.length) undoBlocks.at(-1).stepsLeftAbove = (undoBlocks.at(-1).stepsLeftAbove ?? 0) + openUndoBlock.edits;
    openUndoBlock = null;
  }
  function asOneUndoBlock(run, endsBlock = true) {
    vimCommandsRunning++;
    try { return run(); } finally { if (!--vimCommandsRunning && endsBlock && !cm.state.vim?.insertMode) endUndoBlock(); }
  }
  function history(command) {
    commitDraft();
    endUndoBlock();
    const back = command === "undo", from = back ? undoBlocks : redoBlocks, block = from.at(-1), start = doc.value;
    const [have, want] = back ? ["after", "before"] : ["before", "after"], whole = block?.[have] === start;
    const mostBrowserSteps = whole ? block.edits + (block.stepsLeftAbove ?? 0) : 1;
    let taken = 0;
    runningBrowserHistory = true;
    try {
      do {
        const before = doc.value;
        document.execCommand(command);
        const browserHasNoMoreSteps = doc.value === before;
        if (browserHasNoMoreSteps) break;
        taken++;
      } while (whole && doc.value !== block[want] && taken < mostBrowserSteps);
    } finally { runningBrowserHistory = false; }
    if (whole) {
      from.pop();
      if (from.length) from.at(-1).stepsLeftAbove = (from.at(-1).stepsLeftAbove ?? 0) + mostBrowserSteps - taken;
      (back ? redoBlocks : undoBlocks).push({...block, edits: Math.max(taken, 1), stepsLeftAbove: 0});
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
    getLineHandle(row) { const handle = {lineStart: indexFromPos(new Pos(row, 0))}; lineHandles.add(handle); return handle; },
    getLineNumber: ({lineStart}) => { if (lineStart == null) return null; const pos = posFromIndex(lineStart); return pos.ch ? null : pos.line; },
    releaseLineHandles: () => lineHandles.clear(),
    getCursor(which = "head") {
      const {selectionStart: start, selectionEnd: end, selectionDirection: way} = doc, back = way === "backward";
      return posFromIndex(which === "start" ? start : which === "end" ? end : (which === "anchor") === back ? end : start);
    },
    listSelections: () => blockRanges ?? [{anchor: cm.getCursor("anchor"), head: cm.getCursor("head")}],
    setSelection: (anchor, head = anchor) => select(indexFromPos(anchor), indexFromPos(head)),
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
    replaceSelections(texts) {
      const spans = cm.listSelections().map(({anchor, head}, i) => [...[indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b), texts[i] ?? ""]).sort((a, b) => a[0] - b[0]);
      let text = doc.value;
      for (const [from, to, insert] of [...spans].reverse()) text = text.slice(0, from) + insert + text.slice(to);
      if (spans.length === 1) intendedChange = {start: spans[0][0], removed: spans[0][1] - spans[0][0], added: spans[0][2].length};
      put(text);
      intendedChange = null;
      const at = spans[0][0] + spans[0][2].length;
      select(at, at);
      if (spans.length > 1) blockRanges = cursorsAfterInserts(spans);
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
    getTokenTypeAt: (pos) => (opensOneLineString(indexFromPos(pos) - 1) ? "string" : ""),
    operation(fn) {
      const op = (cm.curOp ??= {$d: 0});
      op.$d++;
      try { return fn(); } finally {
        while (op.$d === 1 && (draft || op.change || op.cursorActivity)) {
          commitDraft();
          const {change, handlersAtFirstChange, cursorActivity} = op;
          Object.assign(op, {change: null, lastChange: null, handlersAtFirstChange: null, cursorActivity: false});
          if (change) for (const f of handlersAtFirstChange) f(cm, change);
          if (cursorActivity) { signal(cm, "cursorActivity", cm); textPane.reveal(); }
        }
        if (!--op.$d) { cm.curOp = null; draw(); }
      }
    },
    setBookmark(pos, options) {
      const mark = {offset: indexFromPos(pos), movesPastInsert: Boolean(options?.insertLeft), find: () => (mark.offset == null ? null : posFromIndex(mark.offset)), clear: () => bookmarks.delete(mark)};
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
    scrollIntoView: () => { const endOfOperationReveals = Boolean(draft); if (!endOfOperationReveals) textPane.reveal(); },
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
      return {firstLineNumber: 1, tabSize: TAB_SIZE, indentWithTabs: true, indentUnit: 4, readOnly: false, textwidth: cm.options.textwidth}[name] ?? cm.options[name];
    },
    openDialog(template, callback, options = {}) {
      closeNote?.();
      commandLine.replaceChildren(template);
      commandLine.hidden = false;
      const input = commandLine.querySelector("input");
      const isMessage = !input;
      if (isMessage) return () => { if (commandLine.firstChild === template) { commandLine.replaceChildren(); commandLine.hidden = true; } };
      showModeAndItsCaret();
      let closed = false;
      const close = (value) => {
        if (typeof value === "string") { input.value = value; return; }
        if (closed) return;
        closed = true;
        if (!cm.state.vim?.insertMode) endUndoBlock();
        if (commandLine.firstChild === template) { commandLine.replaceChildren(); commandLine.hidden = true; }
        if (!commandLine.querySelector("input")) area.focus({preventScroll: true});
        options.onClose?.(commandLine);
        showModeAndItsCaret();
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
      commandLine.replaceChildren(template);
      commandLine.hidden = false;
      const timer = duration && setTimeout(() => closeNote?.(), duration);
      closeNote = () => { clearTimeout(timer); closeNote = null; if (commandLine.firstChild === template) { commandLine.replaceChildren(); commandLine.hidden = true; } };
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
    lookupKey(key, map, handle) {
      const at = doc.selectionStart;
      if (key === "Backspace" && cm.state.overwrite) handle(backspaceInReplaceMode);
      else if (key === "Backspace" && at > 0) handle(() => edit(at - charLengthBefore(at), at, ""));
      else if (key === "Delete") handle(() => edit(at, at + charLengthAfter(at), ""));
    },
  };
  const vimApi = initVim(CM);

  function whereTextsDiffer(before, after) { const {prefix, suffix} = commonPrefixAndSuffix(before, after); return {start: prefix, added: after.length - suffix - prefix, removed: before.length - suffix - prefix}; }
  function onTextChanged(event) {
    const before = textAtLastChange, after = doc.value;
    const isOwnEdit = intendedChange && before.length - intendedChange.removed + intendedChange.added === after.length;
    const found = isOwnEdit ? intendedChange : whereTextsDiffer(before, after), {added, removed} = found;
    const typed = doc.selectionEnd - added;
    const start = !isOwnEdit && added && !removed && typed >= 0 && typed < found.start && before.slice(0, typed) + after.slice(typed, typed + added) + before.slice(typed) === after ? typed : found.start;
    textAtLastChange = after;
    if (!on_ || (!added && !removed)) return;
    const isUndoKeyOfBrowser = /^history/.test(event?.inputType ?? "") && !runningBrowserHistory;
    if (isUndoKeyOfBrowser) endUndoBlock();
    else if (!runningBrowserHistory) {
      openUndoBlock ??= {before, edits: 0};
      if (!draft?.countedAsOneBrowserStep) openUndoBlock.edits++;
      if (draft) draft.countedAsOneBrowserStep = true;
      redoBlocks = [];
      const isChangeFromOutsideVim = !vimCommandsRunning && !cm.state.vim?.insertMode;
      if (isChangeFromOutsideVim) endUndoBlock();
    }
    blockRanges = null;
    lastEditEnd = start + added;
    const playing = vimApi.getVimGlobalState_().macroModeState.isPlaying;
    const typedInReplaceMode = cm.state.overwrite && cm.state.vim?.insertMode && (typingInReplaceMode || playing) && added;
    if (!typedInReplaceMode && !restoringReplaced) replaced = [];
    if (typedInReplaceMode && !restoringReplaced) {
      const olds = [...before.slice(start, start + removed)], typed = [...after.slice(start, start + added)];
      let at = start;
      for (const [i, char] of typed.entries()) { replaced.push({start: at, end: at + char.length, old: i === typed.length - 1 ? olds.slice(i).join("") : olds[i] ?? ""}); at += char.length; }
    }
    for (const mark of bookmarks) {
      const at = mark.offset;
      if (at == null || at < start) continue;
      mark.offset = at > start + removed ? at + added - removed : at > start && at < start + removed ? null : at === start + removed && (removed || mark.movesPastInsert) ? start + added : start;
    }
    for (const handle of lineHandles) if (handle.lineStart != null && handle.lineStart >= start) handle.lineStart = handle.lineStart < start + removed ? null : handle.lineStart + added - removed;
    const change = {from: posFromIndex(start), to: posFromIndex(start + added), text: after.slice(start, start + added).split("\n"), removed: before.slice(start, start + removed).split("\n"), origin: restoringReplaced ? "+delete" : textPane.loading && !puttingOwnText ? "setValue" : undefined};
    cm.operation(() => {
      const op = cm.curOp;
      op.handlersAtFirstChange ??= [...(cm._handlers.change ?? [])];
      if (op.lastChange) op.lastChange = op.lastChange.next = change; else op.change = op.lastChange = change;
    });
  }
  function editEachLineOfBlock(changeOfLine) {
    const spans = blockRanges.map(({anchor, head}) => [indexFromPos(anchor), indexFromPos(head)].sort((a, b) => a - b)).sort((a, b) => a[0] - b[0]).map(([from, to], i) => changeOfLine(from, to, i));
    cm.operation(() => {
      let shift = 0;
      for (const [start, end, text] of spans) {
        if (start !== end || text) edit(start + shift, end + shift, text);
        shift += text.length - (end - start);
      }
      blockRanges = cursorsAfterInserts(spans);
      const at = indexFromPos(blockRanges[0].head);
      doc.setSelectionRange(at, at);
      ownSelection = [at, at];
    });
    vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.ignoreCount = 0;
  }
  function backspaceInReplaceMode() {
    const at = doc.selectionStart, last = replaced.at(-1);
    cm.operation(() => {
      if (last?.end === at) {
        replaced.pop();
        restoringReplaced = true;
        try { edit(last.start, last.end, last.old); } finally { restoringReplaced = false; }
        select(last.start, last.start);
      } else if (at > 0 && doc.value[at - 1] !== "\n") {
        vimApi.getVimGlobalState_().macroModeState.lastInsertModeChanges.expectCursorActivityForChange = true;
        select(at - charLengthBefore(at), at - charLengthBefore(at));
      }
    });
  }
  const everyCharacterIsOneChWide = (text) => /^[\t -~]*$/.test(text);
  const widthsInCh = new Map();
  const drawnColumn = (text) => (everyCharacterIsOneChWide(text) ? columnsOf(text) : widthsInCh.get(text));
  function measureInOneLayout(texts) {
    const unknown = [...new Set(texts)].filter((text) => !everyCharacterIsOneChWide(text) && !widthsInCh.has(text));
    if (!unknown.length) return;
    const [ch, ...widths] = measuredWidths(["0", ...unknown], area.parentNode);
    for (const [i, text] of unknown.entries()) widthsInCh.set(text, widths[i] / ch);
  }
  function draw() {
    const out = [], [start, end] = [doc.selectionStart, doc.selectionEnd], text = doc.value, rows = text.split("\n");
    const lineStarts = [0];
    for (const row of rows) lineStarts.push(lineStarts.at(-1) + row.length + 1);
    const rowOf = (at) => { let low = 0, high = rows.length - 1; while (low < high) { const mid = (low + high + 1) >> 1; if (lineStarts[mid] <= at) low = mid; else high = mid - 1; } return low; };
    const markRange = (from, to, kind) => {
      for (let row = rowOf(from), last = rowOf(to); row <= last; row++) {
        const a = row === rowOf(from) ? from - lineStarts[row] : 0, b = row === last ? to - lineStarts[row] : rows[row].length;
        if (b > a || from === to) out.push({line: row, before: rows[row].slice(0, a), upToEnd: rows[row].slice(0, b), kind});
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
    measureInOneLayout(out.flatMap(({before, upToEnd}) => [before, upToEnd]));
    textPane.decorate(out.map(({line, before, upToEnd, kind}) => ({line, col: drawnColumn(before), width: drawnColumn(upToEnd) - drawnColumn(before), kind})));
  }
  function moved() {
    const isOwnSelection = ownSelection && ownSelection[0] === doc.selectionStart && ownSelection[1] === doc.selectionEnd;
    if (!on_ || document.activeElement !== area || isOwnSelection) return;
    ownSelection = blockRanges = null;
    replaced = [];
    if (!cm.curOp) signal(cm, "cursorActivity", cm);
    draw();
  }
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
      backspaceInReplaceMode();
    } else if (blockRanges?.length > 1) {
      if (type === "insertText" || type === "insertFromPaste") {
        const text = (event.data ?? event.dataTransfer?.getData("text/plain") ?? "").replace(/\r\n?/g, "\n"), rows = text.split("\n");
        take();
        editEachLineOfBlock((from, to, i) => [from, to, rows.length === blockRanges.length ? rows[i] : text]);
      } else if (type === "deleteContentBackward") {
        take();
        editEachLineOfBlock((from, to) => [from === to && posFromIndex(from).ch ? from - charLengthBefore(from) : from, to, ""]);
      } else if (type === "deleteContentForward") {
        take();
        editEachLineOfBlock((from, to) => [from, from === to && to < doc.value.length && doc.value[to] !== "\n" ? to + charLengthAfter(to) : to, ""]);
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
      if (blockRanges?.length > 1 && !textPane.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return editEachLineOfBlock((from, to) => [from, to, event.key === "Tab" ? "\t" : newLine(doc.value.slice(doc.value.lastIndexOf("\n", from - 1) + 1, from))]);
      }
      if (cm.state.overwrite && !textPane.suggesting && !event.shiftKey && !event.ctrlKey && (event.key === "Enter" || event.key === "Tab")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const at = doc.selectionStart;
        typingInReplaceMode = true;
        try { edit(at, doc.selectionEnd, event.key === "Tab" ? "\t" : newLine(doc.value.slice(doc.value.lastIndexOf("\n", at - 1) + 1, at))); } finally { typingInReplaceMode = false; }
        return;
      }
      if (/^(Arrow|Home$|End$|Page)/.test(event.key) && !textPane.suggesting) endUndoBlock();
      if (leavesInsertMode && textPane.suggesting) { event.preventDefault(); area.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true})); return; }
      if (!leavesInsertMode && (event.key !== "Escape" || textPane.suggesting)) return;
    } else if (event.key === "Tab") return event.stopImmediatePropagation();
    const key = leavesInsertMode ? "<Esc>" : vimApi.vimKeyFromEvent(event, vim);
    if (!key) return;
    rowAtLastKey = cm.getCursor().line;
    const vimKnowsKey = asOneUndoBlock(() => cm.operation(() => vimApi.handleKey(cm, key, "user")));
    const wouldTypeOutsideInsertMode = !cm.state.vim.insertMode && event.key.length === 1 && !event.ctrlKey;
    if (vimKnowsKey || wouldTypeOutsideInsertMode) event.preventDefault();
    showModeAndItsCaret();
  }

  function startNewUndoBlockOnClick() { if (cm.state.vim?.insertMode) endUndoBlock(); }

  function showModeAndItsCaret() {
    const vim = cm.state.vim;
    if (!vim) return;
    const mode = commandLine.querySelector("input") ? "command-line" : (vim.insertMode ? (cm.state.overwrite ? "replace" : "insert") : vim.visualMode ? (vim.visualBlock ? "visual-block" : vim.visualLine ? "visual-line" : "visual") : "normal");
    area.dataset.vim = modeName.dataset.mode = mode;
    const recording = vimApi.getVimGlobalState_().macroModeState;
    modeName.textContent = NAMES[mode] + (recording.isRecording ? ` · recording @${recording.latestRegister}` : "");
  }

  return {
    toggle(next) {
      if (next === on_) return;
      on_ = next;
      if (on_) {
        textAtLastChange = doc.value;
        area.addEventListener("keydown", onKey, true);
        area.addEventListener("input", onTextChanged);
        area.addEventListener("beforeinput", guard, true);
        area.addEventListener("mousedown", startNewUndoBlockOnClick);
        document.addEventListener("selectionchange", moved);
        undoBlocks = [];
        redoBlocks = [];
        openUndoBlock = null;
        cm.on("vim-mode-change", showModeAndItsCaret);
        vimApi.enterVimMode(cm);
        const at = doc.selectionStart;
        select(at, at);
        showModeAndItsCaret();
      } else {
        const vim = cm.state.vim, whereVimShowsCursor = vim.visualMode ? indexFromPos(vim.sel.head) : doc.selectionStart;
        cm.operation(() => { if (vim.insertMode) vimApi.exitInsertMode(cm, true); else if (vim.visualMode) vimApi.exitVisualMode(cm, false); });
        vimApi.leaveVimMode(cm);
        cm.off("vim-mode-change", showModeAndItsCaret);
        area.removeEventListener("keydown", onKey, true);
        area.removeEventListener("input", onTextChanged);
        area.removeEventListener("beforeinput", guard, true);
        area.removeEventListener("mousedown", startNewUndoBlockOnClick);
        document.removeEventListener("selectionchange", moved);
        bookmarks.clear();
        lineHandles.clear();
        searchQuery = blockRanges = null;
        replaced = [];
        textPane.decorate([]);
        doc.setSelectionRange(whereVimShowsCursor, whereVimShowsCursor);
        delete area.dataset.vim;
        commandLine.hidden = true;
      }
      statusLine.hidden = !on_;
    },
  };
}
