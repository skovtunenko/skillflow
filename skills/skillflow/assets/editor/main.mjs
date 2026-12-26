// The editor of an edit page. The page is the viewer's page; the editor is its host: it sits in the Source view in Edit mode,
// checks the text while the person types with SkillFlow's own validator, gives the viewer each valid text to draw,
// and keeps the text in step with the flow file.
// A rendered page starts it on Edit, as its sandbox (boot.server false): no skill folder, no server, and the page itself never changes.
import * as fs from "node:fs";
import {InvalidKdlError} from "../../scripts/_vendor/bgotink-kdl/index.js";
import {FormatError, formatFlow} from "../../scripts/fmt.mjs";
import {helpFlows, page, pageModel} from "../../scripts/render.mjs";
import {check, CHILDREN, draftGaps, EXECUTORS, parseFlow, plural, PROPS, SKILL_HINT, status} from "../../scripts/validate.mjs";
import {boot} from "./boot.mjs";
import {blockNavigation} from "./blocks.mjs";
import {codePane} from "./code-pane.mjs";
import {finder} from "./finder.mjs";
import {changeList, changes} from "./graph-diff.mjs";
import {escapeHtml, htmlLines} from "./highlight.mjs";
import {atLast, goTo, noEdits, record} from "./history.mjs";
import {prefsPair, readPrefs} from "./layout.mjs";
import {outline} from "./outline.mjs";
import {byLine, problemAt, problemList, stepProblem} from "./problems.mjs";
import {flowHash, LINK_LIMIT, readFlowHash} from "./flow-link.mjs";
import {canLink, download, linkFile, serverStore} from "./store.mjs";
import {changedLines, isDirty, opened, outside, toDisk, toEditor} from "./sync.mjs";
import {vimMode} from "./vim-adapter.mjs";

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const clock = (date) => date.toLocaleTimeString();

// The editor's elements never move in the page: a move of the text field ends the browser's Undo history, and each new text draws the viewer again.
// They are in one box of the body. The box lies over the place that the viewer gives (the Source view in Edit mode) and follows its size;
// with no place, or a place that is not shown, the box is not shown.
const park = Object.assign(document.createElement("div"), {id: "sf-park"});
park.append($("sf-editor-ui").content.cloneNode(true));
document.body.append(park);
document.body.append($("conflict"), $("block-list"), $("sfe-more"), $("changes"), $("finder"));
const editor = $("sfe");
const inView = () => { fit(); return editor.checkVisibility({visibilityProperty: true}); };

const state = {sync: opened(boot.files[boot.flow]), store: boot.server ? serverStore : null, serverStopped: false, changedOutside: false, conflict: null, savedAt: null, saving: false, saveError: null,
  problems: [], shownIndex: -1, lastValid: null, lastCheck: null, fileCheck: null, changes: [], viewer: null, note: null, timer: null, pendingSource: "typed", history: noEdits(), scrubbing: false, renders: 0};

// the page that the server sent holds the model of an empty flow: the viewer draws it until the text is valid. A rendered page holds the model of its text
const empty = JSON.parse($("flow-model").textContent);
const sandbox = !boot.server, pageText = toEditor(boot.files[boot.flow]);
let fromLink = null, linkError = null;
if (sandbox) try { fromLink = await readFlowHash(location.hash); } catch (error) { linkError = error; }
if (fromLink !== null) { fromLink = toEditor(fromLink); state.sync = opened(fromLink); }
const helpViewFlows = helpFlows();

const storeIfAllowed = (key, value) => { try { localStorage.setItem(key, value); } catch { /* storage is off: the choice lasts for this page */ } };
const stored = () => { try { return localStorage.getItem("skillflow-editor"); } catch { return null; } };
let slot = null;
function fit() {
  const box = slot?.isConnected ? slot.getBoundingClientRect() : {width: 0};
  park.classList.toggle("on", box.width > 0);
  if (!box.width) return;
  let {top, height} = box;
  // A phone can pan the visual viewport without resizing the layout viewport.
  // Borrow space from the graph only while the keyboard covers the editor.
  const view = window.visualViewport;
  const keyboard = view && view.scale === 1 && innerHeight - view.height > 100;
  const dialog = $("block-list");
  const typing = keyboard && (editor.contains(document.activeElement) || dialog.matches(":popover-open"));
  editor.classList.toggle("typing", Boolean(typing));
  dialog.style.setProperty("--covered", keyboard ? `${Math.max(0, innerHeight - view.height - view.offsetTop)}px` : "0px");
  dialog.style.setProperty("--visible", keyboard ? `${view.height}px` : "100dvh");
  if (typing) {
    const bottom = view.offsetTop + view.height;
    top = Math.max(view.offsetTop, Math.min(top, bottom - 280));
    height = Math.min(bottom - top, Math.max(height, 280));
  }
  Object.assign(park.style, {left: `${box.left}px`, top: `${top}px`, width: `${box.width}px`, height: `${height}px`});
}
const fitted = new ResizeObserver(fit);
window.addEventListener("resize", fit);
window.visualViewport?.addEventListener("scroll", fit);
window.visualViewport?.addEventListener("resize", () => {
  fit();
  if (document.activeElement === code.area) code.reveal();
});
editor.addEventListener("focusin", fit);
editor.addEventListener("focusout", () => queueMicrotask(fit));
/** The viewer's place for the editor; null: none. A viewer that draws a new text takes its place away and the next one gives its own at once. */
function mount(place) {
  fitted.disconnect();
  slot = place;
  if (!place) return queueMicrotask(() => { if (!slot) fit(); }); // the box stays in view between two viewers: the text field keeps its focus
  place.setAttribute("aria-owns", editor.id); // for a screen reader the editor is inside the Source view
  fitted.observe(place);
  fit();
}

const CHOICES_FORGOTTEN_AFTER_A_YEAR_UNUSED_S = 31536000;
const host = {
  start: readPrefs(document.cookie || stored(), matchMedia("(max-width: 760px)").matches),
  over: fromLink !== null && {view: "graph", split: "", srcMode: "edit"},
  toolbar: $("sfe-bar"),
  mount,
  park: () => mount(null),
  booted(ui) { state.viewer = ui; },
  find: () => search.open(), findKey: MAC ? "⌘K" : "Ctrl K",
  onCard: (line) => code.jumpTo(line, false),
  topLine: (line) => code.topLine(line),
  readNote(place) { state.note = place; showReadModeNote(); },
  /** The page of the last valid text, as `render` writes it: Export review page saves this one, without the editor. A rendered page saves itself. */
  ...(sandbox ? {reset} : {page: () => page(state.lastValid?.model ?? {...empty, edit: undefined, copy: undefined})}),
  errors: () => errorCount(),
  remember(prefs) {
    if (prefs.view === "help") return;
    // a cookie belongs to the host, not the port, so the next editor server finds it; a rendered page from disk has only localStorage
    document.cookie = `${prefsPair(prefs)}; max-age=${CHOICES_FORGOTTEN_AFTER_A_YEAR_UNUSED_S}; path=/; samesite=strict`;
    storeIfAllowed("skillflow-editor", prefsPair(prefs));
  },
};
// the first viewer: it gives the editor its highlighter and its toast before the first check
window.skillflow.boot(structuredClone(empty), host);
const toast = (text, bad = false, action) => state.viewer.toast(text, bad, action);

const storedSwitch = (key, fallback) => { try { return (localStorage.getItem(key) ?? fallback) === "on"; } catch { return fallback === "on"; } };
const storeSwitch = (key, on) => storeIfAllowed(key, on ? "on" : "off");
const grammar = {children: CHILDREN, props: PROPS, by: EXECUTORS, files: []};
function listFiles(paths) {
  const own = paths.filter((file) => boot.skill && file.startsWith(boot.skill + "/") && file !== boot.flow).map((file) => file.slice(boot.skill.length + 1));
  grammar.files = own.sort((a, b) => b.startsWith("scripts/") - a.startsWith("scripts/") || a.localeCompare(b));
}
listFiles(Object.keys(boot.files));

// a node has the mark and the colour of its card (assets/viewer/layout.js)
function nodeIcon({kind, by}) {
  const [glyph, tone] = {phase: ["phase", "track"], when: ["decide", "track"], end: ["end", "track"], catch: ["loop", "fail"], context: ["info", "track"], invariant: ["lock", "track"],
    input: ["input", "input"], output: ["output", "output"]}[kind] ?? (EXECUTORS.includes(by) ? [by, by] : ["step", "track"]);
  return state.viewer.glyph(glyph, `c-${tone}`);
}

const navigation = blockNavigation($("src"), () => code.reveal());
const TYPING_PAUSE_MS = 150;
const code = codePane(state.viewer.tokenize, {
  grammar, opensWhileTyping: () => $("auto").checked, iconHtml: nodeIcon, onFix: takeFix,
  onInput(event) {
    navigation.pending();
    showSync();
    const isBrowserUndoOrRedo = /^history/.test(event.inputType ?? "");
    state.pendingSource = isBrowserUndoOrRedo ? "undo" : "typed";
    clearTimeout(state.timer);
    state.timer = setTimeout(() => run(state.pendingSource), TYPING_PAUSE_MS);
  },
  onCursorLine(line) { navigation.show(); state.viewer.ring(line); showProblem(problemAt(state.problems, state.shownIndex, line)); },
});

const EDITOR_SKILL_HINT = "this editor has no skill folder: save, then start it for the folder with SKILL.md (skillflowctl edit <skill>), or write skill=\"<path>\" on the first line and start it again";
function checkText(text) {
  fs.writeFileSync(boot.flow, text);
  const options = {skillChecks: !sandbox};
  let result = check(boot.flow, boot.skill, false, options);
  if (result.report.errors.length && result.report.gaps === result.report.errors.length) result = check(boot.flow, boot.skill, true, options);
  if (result.report.errors.length) return {report: result.report, doc: null, model: null};
  const doc = parseFlow(text);
  // the places of ref= labels: the skill folder's, else the ones that render found for the page
  return {report: result.report, doc, model: pageModel(doc, text, boot.title, boot.name, helpViewFlows, result.anchors ?? empty.anchors, draftGaps(result.report))};
}
function run(how = "set") {
  clearTimeout(state.timer);
  state.timer = null;
  const text = code.area.value, started = performance.now();
  let report, model = null, checked = started;
  try {
    const result = checkText(text);
    ({report, model} = result);
    checked = performance.now();
    if (model) navigation.index(result.doc); else navigation.reset();
  } catch (error) {
    navigation.reset();
    console.warn("skillflow editor:", error);
    report = {errors: [[null, `the check stopped: ${error.message}`, "this is a defect in SkillFlow, not in the flow; the last valid graph stays"]], todos: [], warnings: [], draft: false};
  }
  const problems = problemList(report), ok = !report.errors.length;
  // the page takes no command-line flag and reads no other folder: the way to the skill's files is a new editor
  for (const problem of problems) if (problem.hint === SKILL_HINT) problem.hint = EDITOR_SKILL_HINT;
  Object.assign(state, {problems, lastCheck: {text, model}});
  code.mark(byLine(problems));
  $("problems").innerHTML = problems.length ? problems.map(({kind, at, message, hint, fix}, index) =>
    `<li class="p-${kind}"><button type="button" data-index="${index}"><b>${kind}</b> <code>${at ? "L" + escapeHtml(at) : "–"}</code> ${escapeHtml(message)}${hint ? ` <span class="hint">${escapeHtml(hint)}</span>` : ""}</button>${fix ? `<button type="button" class="btn" data-fix="${index}">Change to ${escapeHtml(fix.text)}</button>` : ""}</li>`).join("")
    : '<li><span class="p-ok">No problems. The validator accepts this flow.</span></li>';
  $("p-prev").disabled = $("p-next").disabled = !problems.length;
  showProblem(problemAt(problems, -1, code.cursorLine()));
  root.dataset.status = !ok ? "fail" : report.todos.length ? "draft" : "ok";
  $("st-main").textContent = status(report, boot.name);
  $("st-main").dataset.tip = `The result of the last check, which took ${(checked - started).toFixed(1)} ms`;
  const replaced = state.scrubbing ? 0 : toHistory(text, ok, how);
  if (model) draw(model, text);
  if (replaced) toast(`This edit replaced ${plural(replaced, "later edit")}`);
  showStale(report.errors.length);
  showSync();
}

function draw(model, text) {
  const before = state.lastValid?.model, started = performance.now();
  state.lastValid = {model, text};
  // the viewer writes into its model: it gets a copy, and the editor's own stays as render.mjs built it. An edit page is one copy for its comments.
  // In the sandbox, the comments wait while the text is not the page's: a saved page holds the page's text
  window.skillflow.boot({...structuredClone(model), edit: true, copy: empty.copy, paused: sandbox && text !== pageText}, host);
  const {added, changed} = before ? changes(before, model) : {added: [], changed: []};
  const card = (id) => document.querySelector(`.canvas .node[data-id="${id}"]`);
  for (const id of added) card(id)?.classList.add("sfx-new");
  for (const id of changed) card(id)?.classList.add("sfx-chg");
  state.viewer.ring(code.cursorLine());
  state.renders += 1;
  const forBrowserTests = {renders: state.renders, added: added.length, changed: changed.length, drawMs: (performance.now() - started).toFixed(0)};
  Object.assign(root.dataset, forBrowserTests);
}

function nextProblemButton(id, className, text) {
  const button = Object.assign(document.createElement("button"), {type: "button", id, className, textContent: text});
  button.dataset.tip = "Go to the next problem in the text";
  button.addEventListener("click", () => { state.viewer.edit(); foldProblems(false, false); goProblem(1); });
  return button;
}

function showReadModeNote() {
  if (!state.note) return;
  const errors = errorCount();
  const edit = Object.assign(document.createElement("button"), {type: "button", textContent: "unsaved changes"});
  edit.dataset.tip = "The text has changes that are not in the file. Go to the editor; Ctrl+S or ⌘S saves from here too";
  edit.addEventListener("click", () => state.viewer.edit());
  state.note.replaceChildren(...(errors ? [nextProblemButton("", "bad", `The last valid text · ${plural(errors, "error")} in the editor`)] : root.hasAttribute("data-dirty") ? [edit] : []));
}

// a declaration, not a const: a page that opens in Read mode asks for the count while the first viewer boots, before this line runs
function errorCount() { return state.problems.filter((problem) => problem.kind === "error").length; }

function showStale(errors) {
  $("sf-live")?.remove();
  $("sf-stale")?.remove();
  if (!errors) return;
  state.viewer.head.append(nextProblemButton("sf-live", "badge-err", plural(errors, "error")));
  const notice = Object.assign(document.createElement("div"), {id: "sf-stale", className: "gstale"});
  notice.setAttribute("role", "status");
  notice.append(nextProblemButton("", "", state.lastValid ? `The graph of the last valid text · ${plural(errors, "error")} in the text` : `No graph yet · ${plural(errors, "error")} in the text`));
  state.viewer.stage.append(notice);
}

function showProblem(index) {
  const count = state.problems.length;
  state.shownIndex = index;
  $("problems").querySelectorAll("[data-index]").forEach((button, at) => {
    button.tabIndex = at === Math.max(index, 0) ? 0 : -1;
    if (at === index) { button.setAttribute("aria-current", "true"); button.scrollIntoView({block: "nearest"}); } else button.removeAttribute("aria-current");
  });
  $("pcount").textContent = index >= 0 ? `${index + 1} of ${count}` : count ? plural(count, "problem") : "clean";
}

function openProblem(index, focus) {
  const problem = state.problems[index];
  if (problem.line) code.jumpTo(problem.line, focus);
  showProblem(index);
  return problem;
}

function goProblem(step) {
  const index = stepProblem(state.problems, state.shownIndex, code.cursorLine(), step);
  if (index < 0) return toast("No problems");
  const hidden = !inView(), {kind, at, message} = openProblem(index, !hidden);
  const text = `${kind} ${index + 1} of ${state.problems.length}${at ? `, line ${at}` : ""}: ${message}`;
  const problemListHidden = hidden || $("pbox").classList.contains("shut");
  if (problemListHidden) toast(text, kind === "error"); else $("p-say").textContent = text;
}
$("p-prev").addEventListener("click", () => goProblem(-1));
$("p-next").addEventListener("click", () => goProblem(1));
$("problems").addEventListener("click", (event) => { const {index, fix} = event.target.closest("button")?.dataset ?? {}; if (fix) takeFix(state.problems[fix]); else if (index) openProblem(Number(index), true); });
$("problems").addEventListener("keydown", (event) => {
  const buttons = [...$("problems").querySelectorAll("[data-index]")], at = buttons.indexOf(document.activeElement);
  const to = {ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1}[event.key];
  if (at < 0 || to === undefined) return;
  event.preventDefault();
  if (!buttons[to]) return;
  openProblem(to, false);
  buttons[to].focus();
});
function takeFix({fix, line}) {
  const fixPlacesAreOutdated = code.area.value !== state.lastCheck.text;
  if (fixPlacesAreOutdated) return run(state.pendingSource);
  code.replace(fix.from, fix.to, fix.text);
  run();
  $("p-say").textContent = `Line ${line}: changed to ${fix.text}. ${plural(state.problems.length, "problem")} left`;
}
function foldProblems(shut, storeChoice = true) {
  $("pbox").classList.toggle("shut", shut);
  $("p-toggle").setAttribute("aria-expanded", String(!shut));
  if (storeChoice) storeIfAllowed("skillflow-problems", shut ? "shut" : "open");
}
$("p-toggle").addEventListener("click", () => foldProblems(!$("pbox").classList.contains("shut")));

function toHistory(text, ok, how) {
  const {history, replaced} = record(state.history, text, ok, new Date(), how);
  state.history = history;
  drawHistory();
  return replaced;
}
function drawHistory() {
  const scrub = $("scrub"), {edits, at} = state.history, shown = edits[at];
  scrub.max = String(Math.max(0, edits.length - 1));
  scrub.value = String(Math.max(0, at));
  $("ticks").innerHTML = edits.map((edit, index) => `<i class="${edit.ok ? "t-ok" : "t-bad"}${index === at ? " t-on" : ""}"></i>`).join("");
  $("tlabel").textContent = shown ? `edit ${at + 1}/${edits.length} · ${clock(shown.time)}` : "";
  scrub.setAttribute("aria-valuetext", $("tlabel").textContent);
  scrub.dataset.tip = shown ? `${$("tlabel").textContent}. Drag to go to another edit of this visit. A new edit there replaces the later ones. Red marks are texts with errors` : "";
  $("h-back").disabled = at <= 0;
  $("h-fwd").disabled = at >= edits.length - 1;
}
function toEdit(index) {
  const next = goTo(state.history, index);
  if (!next) return drawHistory();
  state.history = next;
  state.scrubbing = true;
  try { replaceText(next.edits[index].text); run(); } finally { state.scrubbing = false; }
  drawHistory();
}
/** Put a whole new text in as typing does, so the browser's Undo and Redo stay right. The control that has the focus keeps it. */
function replaceText(text) {
  const held = document.activeElement;
  code.setText(text, true);
  if (held && held !== code.area) held.focus({preventScroll: true});
}
const checkPendingTyping = () => { if (state.timer) run(state.pendingSource); };
$("scrub").addEventListener("input", () => { const asked = Number($("scrub").value); checkPendingTyping(); toEdit(asked); });
$("h-back").addEventListener("click", () => { checkPendingTyping(); toEdit(state.history.at - 1); });
$("h-fwd").addEventListener("click", () => { checkPendingTyping(); toEdit(state.history.at + 1); });

function showSync() {
  const dirty = isDirty(state.sync, code.area.value);
  root.toggleAttribute("data-dirty", dirty);
  root.toggleAttribute("data-outside", state.changedOutside);
  document.title = `${dirty ? "● " : ""}${state.store?.name ?? boot.name} · ${boot.title} · SkillFlow`;
  root.toggleAttribute("data-save-error", Boolean(state.saveError));
  root.toggleAttribute("data-stopped", state.serverStopped);
  showChanges(dirty);
  $("unlinked").hidden = !dirty || !!state.store || state.serverStopped;
  $("st-file").textContent = fileStatus(dirty);
  showReadModeNote();
}
function fileStatus(dirty) {
  if (state.saving) return "saving…";
  if (state.saveError) return `not saved: ${state.saveError}`;
  // no server: the conflict is with a file the page cannot reach, so Save goes elsewhere
  if (state.serverStopped) return `no connection to the editor server${state.changedOutside ? " · the file changed on disk" : ""} · Save ${canLink() ? "picks a file" : "downloads the text"}`;
  if (state.changedOutside) return "changed on disk · Save to compare";
  if (!state.store) return dirty ? "not saved" : "no file linked";
  return dirty ? "unsaved changes" : state.savedAt ? `saved ${clock(state.savedAt)}` : "no changes";
}

function showChanges(dirty) {
  const checkIsCurrent = state.lastCheck?.text === code.area.value;
  if (dirty && checkIsCurrent) {
    const base = toEditor(state.sync.base ?? "");
    if (state.fileCheck?.text !== base) state.fileCheck = {text: base, model: modelOfOtherText(base)};
    state.changes = changeList(state.fileCheck, state.lastCheck);
    $("chg").firstElementChild.textContent = plural(state.changes.length, "change");
  }
  // the lines of the text come from the file's \r\n too: a file that differs in its line ends alone has no change to list
  $("chg").hidden = !dirty || !state.changes.length;
  if ($("changes").matches(":popover-open")) { if ($("chg").hidden) $("changes").hidePopover(); else listChanges(); }
}
function modelOfOtherText(text) {
  try { return checkText(text).model; } catch { return null; } finally { fs.writeFileSync(boot.flow, code.area.value); }
}
function listChanges() {
  const mark = {added: "Added", changed: "Changed", removed: "Removed"}, errors = state.problems.filter(({kind}) => kind === "error"), lines = [...new Set(errors.map(({line}) => line).filter(Boolean))];
  $("chg-title").textContent = state.store || !sandbox ? `Save writes these changes to ${state.store?.name ?? boot.name}` : "Changes to the text of the page";
  $("chg-list").innerHTML = state.changes.map(({what, name, kind, line}, index) =>
    `<li><button type="button" data-change="${index}"><i class="w-${what}">${mark[what]}</i><b>${escapeHtml(name)}</b><span>${kind === "text" ? what === "removed" ? `at line ${line}` : "" : `${kind} · line ${line}`}</span></button></li>`).join("");
  $("chg-note").hidden = !errors.length;
  $("chg-note").textContent = `The file will also hold ${plural(errors.length, "error")}${lines.length ? `, on line${lines.length > 1 ? "s" : ""} ${lines.slice(0, 5).join(", ")}${lines.length > 5 ? "…" : ""}` : ""}.`;
}
$("changes").addEventListener("beforetoggle", (event) => { if (event.newState === "open") { listChanges(); underButton($("changes"), $("chg")); } });
$("chg-list").addEventListener("click", (event) => {
  const change = state.changes[event.target.closest("button")?.dataset.change];
  if (!change) return;
  $("changes").hidePopover();
  code.jumpTo(Math.min(change.line, code.area.value.split("\n").length));
});
/** Put a popover under its button, inside the window: over the button when the room under it is small. A phone shows it at the bottom (editor.css). */
function underButton(popover, button) {
  const box = button.getBoundingClientRect(), under = innerHeight - box.bottom - 14, over = box.top - 14, up = under < 320 && over > under;
  popover.style.top = up ? "auto" : `${box.bottom + 6}px`;
  popover.style.bottom = up ? `${innerHeight - box.top + 6}px` : "auto";
  popover.style.maxHeight = `${Math.min(480, up ? over : under)}px`;
  popover.style.right = `${Math.max(8, root.clientWidth - box.right)}px`;
}
$("sfe-more").addEventListener("beforetoggle", (event) => { if (event.newState === "open") underButton($("sfe-more"), $("more")); });
for (const [menu, button] of [["sfe-more", "more"], ["block-list", "block-path"]]) $(menu).addEventListener("beforetoggle", (event) => $(button).classList.toggle("open", event.newState === "open"));
// a file action closes the menu; a switch leaves it open, to set another one
$("sfe-more").addEventListener("click", (event) => { if (event.target.closest(".sfe-file button")) $("sfe-more").hidePopover(); });

let saving = Promise.resolve();
function save() {
  if (!state.store) return canLink() ? link() : downloadFlow();
  return (saving = saving.then(saveNow, saveNow));
}
async function saveNow() {
  const text = toDisk(code.area.value, state.sync.ending);
  if (text === state.sync.base) return toast("No changes to save");
  Object.assign(state, {saving: true, saveError: null});
  showSync();
  // the place this save writes: a lost connection or a newly linked file changes state.store while the save is on its way
  const store = state.store;
  let result;
  try { result = await store.save(state.sync.base, text); } catch (error) {
    // the reason stays in the status until the next save; the message stays until it is dismissed
    state.saveError = error.message;
    return toast(`Not saved: ${error.message}. The text is still here.`, true, ["Save again", save]);
  } finally { state.saving = false; showSync(); }
  const anotherFileLinkedMeanwhile = state.store && state.store !== store;
  if (anotherFileLinkedMeanwhile) return;
  // the file already holds this text: a second press of Save while the first was on its way
  if (result.saved || result.disk === text) {
    Object.assign(state, {sync: opened(text), changedOutside: false, savedAt: new Date()});
    toast(`Saved ${store.name ?? boot.name}`);
    showSync();
  } else if (result.disk === null) {
    // the file was removed after the page loaded it: nothing on disk to overwrite, so the save writes it again
    state.sync = {...state.sync, base: null};
    if (state.store) await saveNow();
  } else askWhich(result.disk);
}

function askWhich(disk, justLinked = false) {
  const mine = code.area.value, theirs = toEditor(disk), [onlyTheirs, onlyMine] = changedLines(theirs, mine);
  const fill = (id, text, marked) => { $(id).innerHTML = htmlLines(text, state.viewer.tokenize).map((html, index) => `<div class="l${marked.has(index + 1) ? " chg" : ""}"><i>${index + 1}</i>${html}</div>`).join(""); };
  state.conflict = disk;
  const name = state.store?.name ?? boot.name;
  $("cf-title").textContent = justLinked ? `${name} already holds another text` : `${name} changed on disk`;
  $("cf-why").textContent = justLinked ? "The file you picked is not empty, and its text differs from the editor's." : "Another program changed the file after this page loaded it.";
  fill("cf-disk", theirs, onlyTheirs);
  fill("cf-mine", mine, onlyMine);
  $("conflict").showModal();
  const TWO_LINES_ABOVE_PX = 48;
  const first = Math.min(...onlyTheirs, ...onlyMine);
  for (const box of [$("cf-disk"), $("cf-mine")]) if (box.children[first - 1]) box.scrollTop += box.children[first - 1].getBoundingClientRect().top - box.getBoundingClientRect().top - TWO_LINES_ABOVE_PX;
}
function decide(choice) {
  const disk = state.conflict;
  state.conflict = null;
  if (choice === "later") { state.changedOutside = true; return showSync(); }
  Object.assign(state, {sync: opened(disk), changedOutside: false});
  if (choice === "mine") return save();
  code.setText(toEditor(disk), true);
  state.history = atLast(state.history);
  run();
  toast("Loaded the version on disk. Undo brings your text back.");
}
// the choice is taken from the button press itself, and the dialog is closed first so the text field can take the focus:
// the dialog's own close event comes later, in a tab that is not in view much later
$("conflict").addEventListener("submit", (event) => { event.preventDefault(); $("conflict").close(); decide(event.submitter.value); });
// Escape closes the dialog with no choice made
$("conflict").addEventListener("cancel", () => decide("later"));

function fromOutside(disk) {
  const {sync, action} = outside(state.sync, code.area.value, disk);
  Object.assign(state, {sync, changedOutside: action === "conflict"});
  if (action === "load") { replaceText(toEditor(disk)); state.history = atLast(state.history); run(); toast(`${boot.name} changed on disk: the new text is loaded`); }
  else if (action === "removed") toast(`${boot.name} was removed from disk. Save writes it again.`, true);
  showSync();
}

async function link() {
  let linked;
  try { linked = await linkFile(boot.name); } catch (error) { return error.name === "AbortError" ? null : toast(`Not linked: ${error.message}`, true); }
  const text = toDisk(code.area.value, state.sync.ending), {disk} = linked;
  const nothingToLose = !disk.trim() || disk === state.sync.base || disk === text;
  Object.assign(state, {store: linked.store, sync: nothingToLose ? {...state.sync, base: disk} : state.sync, serverStopped: false, changedOutside: false, saveError: null});
  const name = linked.store.name, target = $("save-target");
  const chars = Array.from(name), distinguishingEndWithExtension = chars.slice(-8).join("");
  target.firstElementChild.textContent = chars.slice(0, -8).join("");
  target.lastElementChild.textContent = distinguishingEndWithExtension;
  target.hidden = false;
  target.setAttribute("aria-label", `Show full file name: ${name}`);
  $("full-target").textContent = name;
  $("link").querySelector(".lbl").textContent = "Change file";
  $("link").setAttribute("aria-label", `Change file: ${name}`);
  $("link").dataset.tip = `Change file — currently linked to ${name}`;
  $("save").dataset.tip = `Save flow to ${name} (Ctrl+S or ⌘S)`;
  code.area.setAttribute("aria-label", `Text of ${name}`);
  showSync();
  fileChanges?.close();
  if (!nothingToLose) return askWhich(disk, true);
  await save();
  showSync();
}

function offline(serverStopped) {
  // a failure of the old way to the file says nothing about the next Save
  Object.assign(state, {store: null, serverStopped, saveError: null});
  $("link").hidden = !canLink();
  $("dl-flow").hidden = false;
  showSync();
}

function reset() {
  if (code.area.value === pageText) return toast("The text is the page's text");
  replaceText(pageText);
  run();
  toast("The text of the page is back. The history bar goes back to your edits.");
}

async function copyLink() {
  const link = location.href.split("#")[0] + await flowHash(code.area.value);
  if (link.length > LINK_LIMIT) return toast(`The link would have ${link.length} characters, more than ${LINK_LIMIT}: some browsers and chats cut it. Download the flow instead.`, true, ["Download flow", downloadFlow]);
  try { history.replaceState(null, "", link); } catch { /* no address in this host */ }
  try { await navigator.clipboard.writeText(link); } catch { return toast("The clipboard is blocked here. The link is in the address bar: copy it from there.", true); }
  toast(`Copied a link to this text (${link.length} characters). It opens the editor on the text; nothing goes to a server.`);
}

function downloadFlow() {
  download(boot.name, toDisk(code.area.value, state.sync.ending), "text/plain");
  toast(`The browser downloads ${boot.name}. It is a copy: the editor is not linked to it, so the text still counts as unsaved.`);
}

function format() {
  try {
    const formatted = formatFlow(code.area.value);
    if (formatted === code.area.value) return toast("Already formatted");
    code.setText(formatted, true);
    run();
    toast("Formatted");
  } catch (error) {
    toast(error instanceof FormatError ? `fmt: line ${error.line ?? "?"}: ${error.message}` : error instanceof InvalidKdlError ? "fmt: the flow does not parse; fix the errors first" : `fmt: ${error.message}`, true);
  }
}
$("fmt").addEventListener("click", format);
const keepTextFocus = (event) => event.preventDefault();
$("ask").addEventListener("mousedown", keepTextFocus);
$("ask").addEventListener("click", () => code.suggest());
$("auto").checked = storedSwitch("skillflow-suggest", "on");
$("auto").addEventListener("change", (event) => storeSwitch("skillflow-suggest", event.target.checked));
function showSpaces(on, save = true) {
  $("ws").setAttribute("aria-checked", String(on));
  code.showSpaces(on);
  if (save) storeSwitch("skillflow-spaces", on);
}
$("ws").addEventListener("click", () => showSpaces($("ws").getAttribute("aria-checked") !== "true"));
showSpaces(storedSwitch("skillflow-spaces", "off"), false);
$("save").addEventListener("click", save);
$("link").addEventListener("click", link);
$("dl-flow").addEventListener("click", downloadFlow);
$("reset").addEventListener("click", reset);
$("share").addEventListener("click", copyLink);
const vim = vimMode(code, {save, status: $("vim-st"), line: $("vim-cmd"), bar: $("vim-line")});
$("vim").checked = storedSwitch("skillflow-vim", "off");
vim.toggle($("vim").checked);
$("vim").addEventListener("change", (event) => { storeSwitch("skillflow-vim", event.target.checked); vim.toggle(event.target.checked); code.area.focus({preventScroll: true}); });

const symbol = (name) => state.viewer.glyph(name, "c-track");
function commands() {
  const press = (id) => () => $(id).click(), shown = (id) => !$(id).hidden, label = (id) => $(id).querySelector(".lbl").textContent;
  return [{name: "Save flow", icon: "save", key: MAC ? "⌘S" : "Ctrl S", run: save},
    {name: "Format", icon: "prose", key: MAC ? "⌥⇧F" : "Alt Shift F", run: format},
    {name: "Suggest what fits at the cursor", icon: "expand", key: MAC ? "⌥↓" : "Alt ↓", run() { toText(); code.area.focus({preventScroll: true}); code.suggest(); }},
    {name: "Next problem", icon: "fail", key: "F8", run: () => goProblem(1)},
    {name: `Turn Vim keys ${$("vim").checked ? "off" : "on"}`, icon: "keys", run() { $("vim").click(); toast(`Vim keys are ${$("vim").checked ? "on" : "off"} in the text`); }},
    {name: `${$("ws").getAttribute("aria-checked") === "true" ? "Hide" : "Show"} spaces and tabs`, icon: "eye", run: press("ws")},
    ...["link", "dl-flow", "reset", "share"].filter(shown).map((id) => ({name: label(id), icon: {link: "source", "dl-flow": "down", reset: "loop", share: "copy"}[id], run: press(id)})),
  ].map((command) => ({...command, icon: symbol(command.icon)}));
}
// the text must be in view before it takes the focus
function toText() { state.viewer.edit(); fit(); }
const search = finder({
  blocks: () => outline(code.area.value, state.viewer.tokenize), commands, iconHtml: nodeIcon,
  go({kind, name, line}) {
    const {view, split} = state.viewer.view();
    // from the graph alone the card opens; a text with errors can hold a block that the graph does not have yet
    if (view === "graph" && !split && state.viewer.card(kind, name)) return;
    toText();
    code.jumpTo(line);
  },
});
$("find-close").addEventListener("click", () => $("finder").close());
// before Vim mode, whose Ctrl+K takes no part in the editor: the search opens from the text too. On a Mac, Ctrl+K stays the system's own key of a text field
document.addEventListener("keydown", (event) => {
  if (event.key.toLowerCase() !== "k" || event.altKey || event.shiftKey || !(MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
  if (document.querySelector("#sf-keys:popover-open")) return;
  event.preventDefault();
  event.stopPropagation();
  search.open();
}, true);

document.addEventListener("keydown", (event) => {
  const command = event.metaKey || event.ctrlKey;
  // F8 as in other editors; Alt+. and Alt+, for a keyboard whose F8 is a media key
  const step = command ? 0 : event.key === "F8" && !event.altKey ? (event.shiftKey ? -1 : 1) : event.altKey && !event.shiftKey ? {Period: 1, Comma: -1}[event.code] ?? 0 : 0;
  const action = command && event.key.toLowerCase() === "s" ? save : command && event.key === "Enter" ? run : event.altKey && event.shiftKey && event.code === "KeyF" ? format : step ? () => goProblem(step) : null;
  if (!action) return;
  event.preventDefault();
  action();
});
window.addEventListener("beforeunload", (event) => { if (isDirty(state.sync, code.area.value)) event.preventDefault(); });

let fileChanges = null;
code.area.setAttribute("aria-label", `Text of ${boot.name}`);
foldProblems((() => { try { return localStorage.getItem("skillflow-problems") === "shut"; } catch { return false; } })(), false);
code.setText(fromLink ?? pageText);
code.area.setSelectionRange(0, 0);
run();
if (sandbox) {
  $("reset").hidden = $("share").hidden = false;
  $("save").dataset.tip = "Write the text to a flow file that you pick (Ctrl+S or ⌘S). The page itself does not change";
  if (fromLink === null) state.viewer.edit();
}
if (inView()) code.area.focus({preventScroll: true});
if (fromLink !== null) toast("This is the flow of the link. Edit in the Source view changes it; Reset puts the page's flow back.", "info");
else if (linkError) toast(`The link holds no flow text (${linkError.message}). The editor shows the page's flow.`, true);
if (boot.server) {
  fileChanges = new EventSource("events");
  fileChanges.addEventListener("flow", (event) => fromOutside(JSON.parse(event.data).text));
  // a file of the skill changed: the `file=` and `ref=` checks read the new files. Each connection starts with the files as
  // they are (scripts/edit.mjs); the same files as the page has draw nothing again.
  let skillFiles = JSON.stringify({files: Object.fromEntries(Object.entries(boot.files).filter(([path]) => path.startsWith(`${boot.skill}/`) && path !== boot.flow))});
  fileChanges.addEventListener("files", (event) => {
    if (event.data === skillFiles) return;
    skillFiles = event.data;
    const {files} = JSON.parse(event.data); fs.replaceFolder(boot.skill, files); listFiles(Object.keys(files)); run();
  });
  // The browser tries again by itself after a lost connection (a sleep, a network change). Until it answers, Save goes to a file the person
  // picks or to a download. A server that stopped for good never answers: a new one has another port and token.
  fileChanges.onerror = () => {
    if (state.store !== serverStore) return; // the next tries fail too, or the person linked a file
    offline(true);
    toast("No connection to the editor server. The text is still here. The editor connects again by itself; until then Save picks a file or downloads the text.", true);
  };
  // the stream starts with the file as it is now (scripts/edit.mjs): a change while the connection was lost comes as a change from outside
  fileChanges.onopen = () => {
    if (!state.serverStopped) return; // the first connection, or the person linked a file meanwhile
    Object.assign(state, {store: serverStore, serverStopped: false});
    $("link").hidden = $("dl-flow").hidden = true;
    showSync();
    toast("Connected to the editor server again: Save writes the flow file");
  };
} else offline(false);
