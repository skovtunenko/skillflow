// The list of what fits at the cursor of the text field: when it opens, its keys, the insert, and the fields of an inserted template.
// With "As you type" on, no key is needed to open it:
// - a typed word or `key=` opens the list with the first item selected, so Enter or Tab inserts it;
// - an empty place (a new line, a space after a node's arguments) opens it with nothing selected, so Enter and Tab still edit the text
//   and only the Down arrow goes into the list.
// Alt+Down, Ctrl+Space, the Suggest button, and Tab right after a word always open it with the first item selected.
// Inside a string or a comment the list never opens.
// The fields of an inserted template are marked in the text: the one to fill now, and the others. Tab and Shift+Tab go round them;
// Enter ends a one-line field, and Shift+Enter any field: the cursor goes to the next field, or after the last one to the end of its line.
import {candidates, context, expand, rank} from "./complete.mjs";
import {escapeHtml} from "./highlight.mjs";

export const LINE_PX = 20;
const PADDING_TOP_PX = 10, PADDING_LEFT_PX = 14;

export function measuredWidths(texts, container) {
  const probes = texts.map((text) => Object.assign(document.createElement("span"), {textContent: text}));
  for (const probe of probes) probe.style.cssText = "position:absolute;visibility:hidden;white-space:pre";
  container.append(...probes);
  const widths = probes.map((probe) => probe.getBoundingClientRect().width);
  for (const probe of probes) probe.remove();
  return widths;
}

export function suggester(area, pop, liveRegion, {tokenize, grammar, opensWhileTyping}) {
  const state = {cursorPlace: null, list: [], active: 0, fields: [], currentField: null, lengthAtLastEdit: 0, cursorAtLastLook: -1, inserting: false};
  const marks = Object.assign(document.createElement("div"), {id: "flds"});
  marks.setAttribute("aria-hidden", "true");
  pop.parentNode.append(marks);

  const widths = new Map();
  function drawnWidth(text) {
    if (!widths.has(text)) widths.set(text, measuredWidths([text], pop.parentNode)[0]);
    return widths.get(text);
  }
  function pixelPlaceOf(pos) {
    const lines = area.value.slice(0, pos).split("\n");
    return {x: PADDING_LEFT_PX + drawnWidth(lines.at(-1)) - area.scrollLeft, y: PADDING_TOP_PX + (lines.length - 1) * LINE_PX - area.scrollTop};
  }

  function place() {
    const {x, y: top} = pixelPlaceOf(state.cursorPlace.from), y = top + LINE_PX, height = pop.offsetHeight, above = y - LINE_PX - height, overflowsBelow = y + height > area.clientHeight;
    pop.style.left = `${Math.max(4, Math.min(x, area.clientWidth - pop.offsetWidth - 4))}px`;
    pop.style.top = `${overflowsBelow && above > 0 ? above : y}px`;
  }

  function drawFields() {
    const {currentField, fields} = state, field = fieldAtCursor();
    if (!field) { marks.innerHTML = ""; return; }
    const frame = ([start, end], kind) => { const from = pixelPlaceOf(start), to = pixelPlaceOf(end); return `<i class="fld ${kind}" style="left:${from.x - 3}px;top:${from.y}px;width:${Math.max(to.x - from.x, 2) + 6}px"></i>`; };
    let html = fields.map((other) => (other === field ? frame(field, currentField.fresh ? "now in" : "now") : frame(other, "next"))).join("");
    const {x, y} = pixelPlaceOf(field[0]), last = currentField.index === fields.length - 1, enter = isBlockBody(field) ? "Shift+Enter" : "Enter", roomAboveLine = y >= 22;
    if (fields.length > 1) html += `<b class="fld-tip" style="left:${Math.max(0, x - 3)}px;top:${roomAboveLine ? y - 22 : y + LINE_PX + 2}px">${currentField.index + 1}/${fields.length} · ${last ? `${enter}: done` : `Tab or ${enter}: next`}</b>`;
    marks.innerHTML = html;
  }
  const scrolled = () => { if (state.list.length) place(); drawFields(); };
  const endFields = () => { state.fields = []; state.currentField = null; drawFields(); };
  function fieldAtCursor() {
    const field = state.currentField && state.fields[state.currentField.index];
    return field && area.selectionStart >= field[0] && area.selectionEnd <= field[1] ? field : null;
  }
  const isBlockBody = ([start]) => !area.value.slice(area.value.lastIndexOf("\n", start - 1) + 1, start).trim();
  function moveFields(event) {
    const {currentField, fields} = state, change = area.value.length - state.lengthAtLastEdit;
    state.lengthAtLastEdit = area.value.length;
    if (!currentField) return;
    if (/^history/.test(event?.inputType ?? "")) return endFields();
    if (!change) return;
    const field = fields[currentField.index];
    if (area.selectionStart < field[0] || area.selectionStart > field[1] + change) return endFields();
    field[1] += change;
    for (const after of fields.slice(currentField.index + 1)) { after[0] += change; after[1] += change; }
  }

  function draw() {
    const {list, active} = state;
    pop.hidden = !list.length;
    if (list.length && active >= 0) area.setAttribute("aria-activedescendant", `pop-${active}`); else area.removeAttribute("aria-activedescendant");
    pop.innerHTML = list.map((item, index) => `<li role="option" id="pop-${index}" aria-selected="${index === active}" data-index="${index}"><b>${escapeHtml(item.label)}</b><span>${escapeHtml(item.hint)}</span></li>`).join("")
      + `<li class="pop-tip" role="presentation">${active < 0 ? "↓ goes into the list · Enter and Tab edit the text · Esc closes" : "Enter or Tab inserts · Esc closes"}</li>`;
    const {currentField, fields} = state, enter = currentField && isBlockBody(fields[currentField.index]) ? "Shift+Enter" : "Enter";
    const newField = currentField?.fresh && fields.length > 1 ? `Field ${currentField.index + 1} of ${fields.length}, ${area.value.slice(...fields[currentField.index])}. ${currentField.index === fields.length - 1 ? `${enter}: done` : `Tab or ${enter}: next`}, Escape: end. ` : "";
    const count = `${list.length} suggestion${list.length === 1 ? "" : "s"}.`;
    liveRegion.textContent = newField + (!list.length ? "" : active < 0 ? `${count} The Down arrow goes into the list.` : `${count} ${list[active].label}, ${list[active].hint}`);
    drawFields();
    if (state.currentField) state.currentField.fresh = false;
    if (!list.length) return;
    place();
    if (active >= 0) pop.children[active].scrollIntoView({block: "nearest"});
  }

  function look(selectFirst = false, onlyClose = false) {
    widths.clear();
    state.cursorAtLastLook = area.selectionStart;
    state.cursorPlace = context(area.value, state.cursorAtLastLook, tokenize);
    const {cursorPlace: at} = state, ranked = rank(candidates(at, area.value, grammar, tokenize), at.word);
    const complete = ranked.length === 1 && ranked[0].insert === at.word;
    const lineBefore = area.value.slice(area.value.lastIndexOf("\n", state.cursorAtLastLook - 1) + 1, state.cursorAtLastLook), choosing = Boolean(at.word) || at.kind === "value";
    const idle = !at.word && (at.kind === "node" ? !lineBefore.trim() : (at.kind === "prop" || at.kind === "name") && /\s$/.test(lineBefore));
    state.list = ranked.length && !complete && !onlyClose && (selectFirst || (opensWhileTyping() && (choosing || idle))) ? ranked : [];
    const value = area.value.slice(state.cursorAtLastLook, area.selectionEnd);
    state.active = selectFirst || choosing ? Math.max(0, state.list.findIndex((item) => item.insert === value)) : -1;
    draw();
  }
  const close = () => { state.list = []; draw(); };

  function accept(item) {
    const text = area.value, from = state.cursorPlace.from, indent = /^[\t ]*/.exec(text.slice(text.lastIndexOf("\n", from - 1) + 1))[0], made = expand(item.insert, indent);
    state.inserting = true;
    area.setSelectionRange(from, area.selectionEnd);
    document.execCommand("insertText", false, made.text);
    state.inserting = false;
    if (made.stops.length) { state.fields = made.stops.map(([start, end]) => [from + start, from + end]); state.currentField = null; return goToField(1); }
    if (!fieldAtCursor() || !endCurrentField()) look();
  }
  function goToField(step) {
    const count = state.fields.length, index = state.currentField ? (state.currentField.index + step + count) % count : 0;
    state.currentField = {index, fresh: true};
    area.setSelectionRange(...state.fields[index]);
    look();
    return true;
  }
  function endCurrentField() {
    if (state.currentField.index < state.fields.length - 1) return goToField(1);
    const end = state.fields[state.currentField.index][1], line = area.value.indexOf("\n", end), at = line < 0 ? area.value.length : line;
    endFields();
    area.setSelectionRange(at, at);
    return false;
  }
  function tabComplete() {
    if (area.selectionStart !== area.selectionEnd || !context(area.value, area.selectionStart, tokenize).word) return false;
    look(true);
    const fits = state.list.length;
    if (fits === 1) accept(state.list[0]);
    return fits > 0;
  }

  const keepTextFocus = (event) => event.preventDefault();
  pop.addEventListener("pointerdown", (event) => {
    keepTextFocus(event);
    const option = event.target.closest("li[data-index]");
    if (option) accept(state.list[option.dataset.index]);
  });
  area.addEventListener("pointerdown", endFields);

  return {
    get open() { return state.list.length > 0; },
    get filling() { return Boolean(state.currentField); },
    input(event) { moveFields(event); if (!state.inserting) look(); },
    moved() { if (area.selectionStart !== state.cursorAtLastLook) look(false, true); },
    scrolled,
    resized() { widths.clear(); scrolled(); },
    ask() { area.focus(); look(true); },
    key(event) {
      const {list} = state;
      const ariaComboboxOpenKey = event.altKey && event.key === "ArrowDown", openKeyThatSomeSystemsTake = event.ctrlKey && event.code === "Space";
      if (ariaComboboxOpenKey || openKeyThatSomeSystemsTake) { event.preventDefault(); look(true); return true; }
      if (list.length) {
        if (event.key === "ArrowDown" || (event.key === "ArrowUp" && state.active >= 0)) {
          event.preventDefault();
          state.active = state.active < 0 ? 0 : (state.active + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length;
          draw();
          return true;
        }
        if ((event.key === "Enter" || event.key === "Tab") && state.active >= 0 && !event.shiftKey) { event.preventDefault(); accept(list[state.active]); return true; }
        if (event.key === "Escape") { event.preventDefault(); close(); endFields(); return true; }
      }
      const plain = !event.metaKey && !event.ctrlKey && !event.altKey, field = fieldAtCursor();
      if (field && plain && (event.key === "Tab" || (event.key === "Enter" && (event.shiftKey || !isBlockBody(field))))) {
        event.preventDefault();
        if (event.key === "Tab" && state.fields.length > 1) goToField(event.shiftKey ? -1 : 1); else endCurrentField();
        return true;
      }
      if (event.key === "Escape") endFields();
      if (event.key === "Tab" && plain && !event.shiftKey) { if (state.currentField) endFields(); if (tabComplete()) { event.preventDefault(); return true; } }
      return false;
    },
  };
}
