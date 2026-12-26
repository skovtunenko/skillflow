// The text side: a transparent textarea over a highlighted copy of its text, with line numbers, a mark at each problem line,
// the mark of each node as on its card, each error at the end of its own line, and a ruler that shows where the problem lines are
// in the whole text. It keeps the indent on Enter and on `}`, shows spaces and tabs
// on request, and has the list of what fits at the cursor (suggest.mjs).
import {closesBlock, newLine, openQuote} from "./complete.mjs";
import {escapeHtml, htmlLines, plain} from "./highlight.mjs";
import {outline} from "./outline.mjs";
import {suggester} from "./suggest.mjs";
import {differingLines} from "./sync.mjs";

const FMT_INDENT = "\t";
const LINE = 20; // the editor's line height in px; --lh in editor.css is the same

const marked = (text) => escapeHtml(text).replace(/[ \t]/g, (char) => `<span class="${char === " " ? "wsp" : "wtab"}">${char}</span>`);

export function codePane(tokenize, {onInput, onCursorLine, onFix, iconHtml, grammar, opensWhileTyping}) {
  const area = document.getElementById("src"), layer = document.getElementById("hl"), gutter = document.getElementById("gutter"), ruler = document.getElementById("ruler"), says = document.getElementById("says");
  const state = {problems: new Map(), line: 0, leaving: false, marks: false, loading: false, changedSinceCheck: false, decorHtml: ""};
  const aid = suggester(area, document.getElementById("pop"), document.getElementById("pop-say"), {tokenize, grammar, opensWhileTyping});
  const insert = (text) => document.execCommand("insertText", false, text);
  function load(text) {
    let heard = false;
    const still = (event) => { if (event.target === area) { heard = true; event.stopImmediatePropagation(); } };
    state.loading = true;
    window.addEventListener("input", still, true);
    try { insert(text); } finally { window.removeEventListener("input", still, true); }
    if (heard) area.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText"}));
    state.loading = false;
  }
  const movingEndOfSelection = () => (area.selectionDirection === "backward" ? area.selectionStart : area.selectionEnd);
  const cursorLine = () => area.value.slice(0, area.selectionStart).split("\n").length;
  const follow = () => {
    layer.scrollTop = gutter.scrollTop = area.scrollTop; layer.scrollLeft = area.scrollLeft;
    const partInView = ruler.firstElementChild, all = area.scrollHeight || 1;
    if (partInView) Object.assign(partInView.style, {top: `${(area.scrollTop / all) * 100}%`, height: `${Math.min(1, area.clientHeight / all) * 100}%`});
    placeSays();
  };

  // each line with an error says the first one at its end, with its fix; the list of problems says the same to a screen reader and the keyboard
  function placeSays() {
    if (!says.childElementCount) return;
    const box = area.getBoundingClientRect(), wide = area.clientWidth, starts = lineStartOffsets(), at = movingEndOfSelection();
    const top = (say) => 10 + (say.dataset.line - 1) * LINE - area.scrollTop, all = [...says.children];
    for (const say of all) say.hidden = true;
    const seen = all.filter((say) => top(say) > -LINE && top(say) < area.clientHeight);
    // at the far right the reader is at the end of a long line: nothing covers it there
    const atEnd = area.scrollLeft > 0 && area.scrollLeft + wide >= area.scrollWidth - 1;
    for (const say of seen) { say.hidden = false; say.classList.remove("bare"); }
    const places = seen.map((say) => {
      const line = layer.children[say.dataset.line - 1], start = starts[say.dataset.line - 1], text = say.firstChild, button = say.querySelector("button");
      if (!line) return null;
      const length = line.textContent.length, rect = (from, to) => rangeIn(line, from, to)?.getBoundingClientRect() ?? {left: box.left, right: box.left};
      const rightEdgeInView = (from, to) => { const {left, right} = rect(Math.max(0, from), Math.min(length, to)); return left - box.left < wide ? Math.min(wide, right - box.left) : 0; };
      const wrongWordEdge = say.fix && !state.changedSinceCheck ? rightEdgeInView(say.fix.from - start, say.fix.to - start) : 0, cursorEdge = at > start && at - start <= length ? rightEdgeInView(at - start - 1, at - start) : 0;
      return {end: rect(0, length).right - box.left + 24, full: button && text.scrollWidth > text.clientWidth ? Infinity : say.offsetWidth, bare: button ? button.offsetWidth : 0, keepVisibleTo: Math.max(0, wrongWordEdge, cursorEdge)};
    });
    seen.forEach((say, index) => {
      const place = places[index];
      if (!place) return void (say.hidden = true);
      // no room after the text: it covers the end of the line; a message that would be cut gives way to its fix. The list of problems has both
      const pinned = place.end > wide - place.full - 6, fits = (width) => width > 0 && !atEnd && place.keepVisibleTo + 8 <= wide - width - 6;
      say.classList.toggle("bare", pinned && !fits(place.full));
      say.hidden = pinned && !fits(place.full) && !fits(place.bare);
      say.style.top = `${top(say)}px`;
      say.style.left = pinned ? "auto" : `${place.end}px`;
      say.style.right = pinned ? `${area.offsetWidth - area.clientWidth + 6}px` : "auto";
    });
  }
  function lineStartOffsets() { let at = 0; return area.value.split("\n").map((text) => { const start = at; at += text.length + 1; return start; }); }
  function rangeIn(line, from, to) {
    if (from < 0 || to <= from) return null;
    const range = document.createRange(), texts = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let at = 0, begun = false;
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const end = at + node.length;
      if (!begun && from < end) { range.setStart(node, from - at); begun = true; }
      if (begun && to <= end) { range.setEnd(node, to - at); return range; }
      at = end;
    }
    return null;
  }
  // the wrong word that a fix knows is underlined alone; a browser without highlights keeps the line under the whole text
  const underline = globalThis.CSS?.highlights && new Highlight();
  if (underline) CSS.highlights.set("sfe-wrong", underline);
  function drawWords() {
    if (!underline) return;
    underline.clear();
    if (state.changedSinceCheck) return;
    const starts = lineStartOffsets(), lines = area.value.split("\n");
    // a node can go on after its first line, and a quoted word can have more than one: each line of the word has its part
    for (const [, {items}] of state.problems) for (const {kind, fix} of items) if (kind === "error" && fix) {
      for (let index = Math.max(0, starts.findLastIndex((start) => start <= fix.from)); starts[index] < fix.to; index++) {
        const range = layer.children[index] && rangeIn(layer.children[index], Math.max(0, fix.from - starts[index]), Math.min(lines[index].length, fix.to - starts[index]));
        if (range) underline.add(range);
      }
    }
  }
  function forgetProblemPlaces() {
    state.changedSinceCheck = true;
    says.replaceChildren();
  }
  function drawSays() {
    says.replaceChildren(...[...state.problems].filter(([line, {kind}]) => line > 0 && kind === "error").map(([line, {items}]) => {
      const errors = items.filter(({kind}) => kind === "error"), fixable = errors.find(({fix}) => fix), say = document.createElement("div"), text = document.createElement("span");
      say.className = "say"; say.dataset.line = line; say.fix = fixable?.fix;
      text.textContent = plain(errors[0].message) + (errors.length > 1 ? ` +${errors.length - 1}` : "");
      say.append(text);
      if (fixable) say.append(Object.assign(document.createElement("button"), {type: "button", tabIndex: -1, textContent: `Change to ${fixable.fix.text}`, onclick: () => onFix(fixable)}));
      return say;
    }));
    placeSays();
  }
  const keepTextFocus = (event) => event.preventDefault();
  says.addEventListener("mousedown", keepTextFocus);
  new ResizeObserver(placeSays).observe(area);
  const tipOf = (line, problem) => escapeHtml(`Line ${line}\n` + problem.items.map((item) => `${item.kind}: ${item.message}`).join("\n"));

  function paint() {
    const tokens = tokenize(area.value), lines = htmlLines(area.value, () => tokens, state.marks ? marked : escapeHtml), current = cursorLine();
    const firstNodeOfLine = new Map(outline(area.value, () => tokens).reverse().map((node) => [node.line, node]));
    layer.innerHTML = lines.map((html, index) => {
      const problem = state.problems.get(index + 1);
      const wordsUnderlinedAlone = underline && problem?.kind === "error" && problem.items.every(({kind, fix}) => kind !== "error" || fix);
      return `<div class="l${problem ? " sq-" + problem.kind : ""}${wordsUnderlinedAlone ? " sq-word" : ""}${index + 1 === current ? " cur" : ""}">${html || " "}</div>`;
    }).join("") + `<div class="l"> </div><div id="flash"></div><div id="decor">${state.decorHtml}</div>`;
    gutter.innerHTML = lines.map((_, index) => {
      const problem = state.problems.get(index + 1);
      const title = problem ? ` data-tip="${tipOf(index + 1, problem)}"` : "";
      return `<div class="gl${index + 1 === current ? " cur" : ""}"${title}>${problem ? `<i class="mk mk-${problem.kind}" data-line="${index + 1}"></i>` : ""}${index + 1}<b>${firstNodeOfLine.has(index + 1) ? iconHtml(firstNodeOfLine.get(index + 1)) : ""}</b></div>`;
    }).join("") + '<div class="gl"> </div>';
    ruler.innerHTML = '<b class="rshade"></b>' + [...state.problems].filter(([line]) => line > 0 && line <= lines.length)
      .map(([line, problem]) => `<i class="rk-${problem.kind}${line === current ? " on" : ""}" data-line="${line}" data-tip="${tipOf(line, problem)}" style="top:${(((line - 0.5) / lines.length) * 100).toFixed(2)}%"></i>`).join("");
    drawWords();
    follow();
  }

  const reveal = (line) => {
    const top = (line - 1) * LINE;
    if (top < area.scrollTop || top > area.scrollTop + area.clientHeight - 3 * LINE) area.scrollTop = Math.max(0, top - area.clientHeight / 3);
  };
  function jumpTo(line, focus = true) {
    const lines = area.value.split("\n"), start = lines.slice(0, line - 1).reduce((sum, text) => sum + text.length + 1, 0), top = (line - 1) * LINE;
    area.setSelectionRange(start, start + (lines[line - 1] ?? "").length);
    reveal(line);
    if (focus) area.focus({preventScroll: true});
    state.line = line;
    paint();
    const flash = document.getElementById("flash");
    flash.style.top = `${10 + top}px`;
    flash.classList.add("go");
    onCursorLine(line);
  }

  area.addEventListener("scroll", () => { follow(); aid.scrolled(); });
  area.addEventListener("input", (event) => {
    // the browser's Undo of a new text (Format, a step of the history) selects the lines it brings back, and the next key would replace them:
    // the cursor goes to the end of those lines, or to the first line in view when they are the whole text
    if (/^history/.test(event.inputType ?? "") && area.selectionStart !== area.selectionEnd) {
      const top = area.scrollTop, whole = area.selectionStart === 0 && area.selectionEnd === area.value.length;
      const at = whole ? area.value.split("\n").slice(0, Math.round(top / LINE)).join("\n").length : area.selectionEnd;
      area.setSelectionRange(at, at);
      area.scrollTop = top;
    }
    forgetProblemPlaces();
    paint(); onInput(event); if (!state.loading) aid.input(event);
  });
  // `}` on a line of its own takes one level back; beforeinput also sees a phone keyboard, which sends no key name
  area.addEventListener("beforeinput", (event) => {
    const start = area.selectionStart;
    if (event.data !== "}" || start !== area.selectionEnd || !closesBlock(area.value.slice(0, start))) return;
    event.preventDefault();
    area.setSelectionRange(start - 1, start);
    insert("}");
  });
  area.addEventListener("keydown", (event) => {
    const leaving = state.leaving && event.key === "Tab";
    state.leaving = event.key === "Escape" && !aid.open && !aid.filling;
    // an IME's Enter ends its composition: no key of the editor runs then; a key that Vim mode took is not typing
    if (event.isComposing || event.defaultPrevented || leaving || aid.key(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    const before = area.value.slice(0, area.selectionStart);
    let text = event.key === "Enter" ? newLine(before.slice(before.lastIndexOf("\n") + 1)) : event.key === "Tab" ? FMT_INDENT : null;
    if (text === null) return;
    event.preventDefault();
    const quote = event.key === "Enter" && area.selectionStart === area.selectionEnd && openQuote(before, tokenize);
    if (quote) {
      const line = area.value.indexOf("\n", area.selectionStart), end = line < 0 ? area.value.length : line, rest = area.value.slice(area.selectionStart, end).trim();
      if (!rest) text = quote + text;
      else if (rest === quote) area.setSelectionRange(end, end);
    }
    insert(text);
  });
  document.addEventListener("selectionchange", () => {
    if (document.activeElement === area) { aid.moved(); placeSays(); }
    if (document.activeElement !== area || cursorLine() === state.line) return;
    state.line = cursorLine();
    paint();
    onCursorLine(state.line);
  });
  for (const marks of [gutter, ruler]) marks.addEventListener("click", (event) => {
    const mark = event.target.closest("[data-line]");
    if (mark) return jumpTo(Number(mark.dataset.line));
    if (marks === ruler) area.scrollTop = ((event.clientY - ruler.getBoundingClientRect().top) / ruler.clientHeight) * area.scrollHeight - area.clientHeight / 2;
  });

  return {
    area, paint, jumpTo, cursorLine,
    reveal: () => reveal(area.value.slice(0, movingEndOfSelection()).split("\n").length),
    get loading() { return state.loading; },
    /** True while the list is open or a template's fields are to fill: Escape is theirs. */
    get suggesting() { return aid.open || aid.filling; },
    topLine(line) { if (line) area.scrollTop = (line - 1) * LINE; return Math.round(area.scrollTop / LINE) + 1; },
    suggest: () => aid.ask(),
    showSpaces(on) { state.marks = on; paint(); },
    /**
     * Draw marks over the text, without a new highlight: [{line, col, width, kind}], with 0-based lines and columns of the monospace text.
     * kind: "sel" (a selected range), "caret" (a second cursor), or "match" (a match of a search).
     */
    decorate(marks) {
      state.decorHtml = marks.map(({line, col, width, kind}) => `<i class="d-${kind}" style="top:${line * LINE}px;left:${col}ch;width:${width}ch"></i>`).join("");
      const decor = layer.querySelector("#decor");
      if (decor) decor.innerHTML = state.decorHtml;
    },
    mark(problems) { state.problems = problems; state.changedSinceCheck = false; paint(); drawSays(); },
    replace(from, to, text) { area.focus({preventScroll: true}); area.setSelectionRange(from, to); load(text); },
    setText(text, undoable = false) {
      if (area.value !== text) {
        // a new text puts the cursor at the end: keep the reader's place
        const at = Math.min(area.selectionStart, text.length), top = area.scrollTop;
        if (undoable) {
          const {start, end} = differingLines(area.value, text);
          area.focus({preventScroll: true});
          area.setSelectionRange(start, area.value.length - end);
          load(text.slice(start, text.length - end));
        }
        if (area.value !== text) area.value = text;
        forgetProblemPlaces();
        area.setSelectionRange(at, at);
        area.scrollTop = top;
      }
      paint();
    },
  };
}
