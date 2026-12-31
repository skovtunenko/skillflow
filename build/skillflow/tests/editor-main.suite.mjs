import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";
import {CLICK, DRAWN, EDITOR, EXAMPLE, fresh, inChrome, lineOf, PICK, render, saveAsAnotherEditor, SET, sleep, test, TEXT, tmp, TYPE, unavailable, url, VIM_ON} from "./browser.mjs";
import {skillUrl} from "./skill-path.mjs";
const {readPrefs} = await import(skillUrl("assets/editor/layout.mjs"));
const {startEditor} = await import(skillUrl("scripts/edit.mjs"));

const RENDERS = "Number(document.documentElement.dataset.renders)";
const STATUS = "document.getElementById('st-file').textContent";
const DIRTY = "document.documentElement.hasAttribute('data-dirty')";
const TOAST = "(document.querySelector('.toast.on span')?.textContent ?? null)";
const DIALOG_OPEN = "document.getElementById('conflict').open";
const FOCUS = "document.activeElement.id";
const LINE = "(() => { const a = document.getElementById('src'); return a.value.slice(0, a.selectionStart).split('\\n').length; })()";
const CARD_NAMES = "[...document.querySelectorAll('.canvas .nm')].map((name) => name.textContent)";
const INSERT_AT_THE_END = (text) => `(() => { const a = document.getElementById('src'); a.focus(); a.setSelectionRange(a.value.length, a.value.length); return document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`;
const UNDO_OF_THE_BROWSER = "(document.getElementById('src').focus(), document.execCommand('undo'))";
const PANEL_OF_CARD = (name) => `([...document.querySelectorAll('.canvas .node')].find((node) => node.querySelector('.nm')?.textContent === ${JSON.stringify(name)}).click(), document.querySelector('.panel').textContent)`;
const MODE = (mode) => `(document.querySelector('.srcmode [data-mode=${mode}]').click(), true)`;
const RECT = (selector) => `(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {left: box.left, top: box.top, width: box.width, height: box.height, bottom: box.bottom}; })()`;
const COLLECT_ERRORS = "window.__errors = []; addEventListener('error', (event) => window.__errors.push(event.message)); addEventListener('unhandledrejection', (event) => window.__errors.push(String(event.reason)));";
const FILES_THAT_THE_PERSON_PICKS = `(() => { window.__files = {}; window.__pick = null; window.__fail = null; window.__hold = false; window.__release = null;
  window.showSaveFilePicker = async () => { const name = window.__pick; window.__files[name] ??= ''; return {name, getFile: async () => ({text: async () => window.__files[name]}),
    createWritable: async () => { if (window.__fail) throw new Error(window.__fail);
      return {write: async (text) => { if (window.__hold) { window.__hold = false; await new Promise((done) => { window.__release = done; }); } window.__files[name] = text; }, close: async () => {}}; }}; }; return true; })()`;
const HOLD_EACH_SAVE = "window.__answer = null; window.fetch = () => new Promise((done) => { window.__answer = (status, body) => done(new Response(JSON.stringify(body), {status})); });";
const LINK_TO = (name) => `(window.__pick = ${JSON.stringify(name)}, document.getElementById('link').click(), true)`;
const FILE = (name) => `window.__files[${JSON.stringify(name)}]`;

async function sandbox(name, {flow = EXAMPLE, head = "", hash = "#edit", size = [1400, 900]} = {}) {
  const file = render(tmp, flow, name), html = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, html.replace("<head>", () => `<head><script>${COLLECT_ERRORS}${head}</script>`));
  const page = await (await fresh()).open(url(file) + hash, DRAWN);
  await page.size(...size);
  return page;
}
async function serve(name, text = EXAMPLE, withSkill = true) {
  const skill = path.join(tmp, name), flow = path.join(skill, "flow.kdl");
  fs.mkdirSync(path.join(skill, "scripts"), {recursive: true});
  fs.writeFileSync(path.join(skill, "SKILL.md"), "# demo\n");
  fs.writeFileSync(path.join(skill, "scripts", "collect.sh"), "");
  fs.writeFileSync(flow, text);
  return {skill, flow, ...(await startEditor(flow, withSkill ? skill : null))};
}
async function type(page, text) {
  const before = await page.eval(RENDERS);
  await page.eval(TYPE(text));
  await page.until(`${RENDERS} > ${before}`);
}

inChrome("the host of the viewer on an edit page", () => {
  test("editor: the text field is one element with one browser Undo through each redraw and view; its box lies over the Source view and hides with it", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-one-field");
    const AWAY_FROM_ITS_PLACE = "(() => { const a = document.getElementById('sf-park').getBoundingClientRect(), b = document.querySelector('.editbox').getBoundingClientRect(); return Math.max(...['left', 'top', 'width', 'height'].map((side) => Math.abs(a[side] - b[side]))); })()";
    const SEEN = "document.getElementById('sfe').checkVisibility({visibilityProperty: true})";
    const OWNED_BY_THE_SOURCE_VIEW = "document.getElementById(document.querySelector('.vsource .editbox').getAttribute('aria-owns'))?.contains(document.getElementById('src'))";
    await page.eval(PICK("Graph | Source"));
    await page.eval("(window.__field = document.getElementById('src'), window.__blurs = 0, window.__field.focus(), window.__field.addEventListener('blur', () => window.__blurs++), true)");
    const before = await page.eval(RENDERS);
    await page.eval(INSERT_AT_THE_END("// typed\n"));
    await page.until(`${RENDERS} > ${before}`);
    await page.until(`${AWAY_FROM_ITS_PLACE} < 1`);
    assert.deepEqual([await page.eval("window.__blurs"), await page.eval(FOCUS)], [0, "src"], "the text keeps the focus while the next viewer takes over");
    assert.equal(await page.eval(OWNED_BY_THE_SOURCE_VIEW), true, "a screen reader finds the text in the Source view of the new viewer");
    await page.eval("(document.querySelector('.vdivide').dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true, cancelable: true})), true)");
    await page.until(`${AWAY_FROM_ITS_PLACE} < 1`);
    await page.eval(MODE("read"));
    await page.until(`!${SEEN}`);
    await page.eval(MODE("edit"));
    await page.until(SEEN);
    await page.eval(PICK("Graph"));
    await page.until(`!${SEEN}`);
    await page.eval(PICK("Source"));
    await page.until(`${SEEN} && ${AWAY_FROM_ITS_PLACE} < 1`);
    assert.equal(await page.eval("window.__field === document.getElementById('src')"), true);
    await page.eval(UNDO_OF_THE_BROWSER);
    assert.equal(await page.eval(TEXT), EXAMPLE, "the browser still has the typing to take back");
  });

  test("editor: a step of the history bar keeps the focus on its button, and the browser's Undo takes the step back", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-history");
    await page.eval(PICK("Source"));
    const before = await page.eval(RENDERS);
    await page.eval(INSERT_AT_THE_END("// typed\n"));
    await page.until(`${RENDERS} > ${before}`);
    await page.eval("(document.getElementById('h-back').focus(), document.getElementById('scrub').focus(), document.getElementById('h-back').click(), true)");
    assert.deepEqual([await page.eval(TEXT), await page.eval(FOCUS)], [EXAMPLE, "scrub"]);
    await page.eval(UNDO_OF_THE_BROWSER);
    assert.equal(await page.eval(TEXT), EXAMPLE + "// typed\n");
  });

  test("editor: over a phone's keyboard the editor stays in the part of the page that is in view, also when the person pans it; for another field it keeps its place", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-pan", {size: [402, 874]});
    const KEYBOARD = (height, offsetTop, event) => `(Object.defineProperty(visualViewport, 'height', {configurable: true, value: ${height}}), Object.defineProperty(visualViewport, 'offsetTop', {configurable: true, value: ${offsetTop}}), visualViewport.dispatchEvent(new Event('${event}')), true)`;
    await page.eval(PICK("Graph / Source"));
    await page.eval("(document.getElementById('src').focus(), true)");
    const place = await page.eval(RECT(".editbox"));
    await page.eval(KEYBOARD(528, 0, "resize"));
    const covered = await page.eval(RECT("#sf-park"));
    assert.ok(place.bottom > 528 && covered.bottom <= 528 && covered.height >= 280, `it takes room from the graph: ${JSON.stringify([place, covered])}`);
    await page.eval(KEYBOARD(528, 300, "scroll"));
    const panned = await page.eval(RECT("#sf-park"));
    assert.ok(panned.top >= 300 && panned.bottom <= 828 && panned.top > covered.top, JSON.stringify(panned));
    await page.eval("(document.querySelector('.srcmode button').focus(), document.getElementById('vt-graph').focus(), true)");
    await page.eval(KEYBOARD(528, 0, "scroll"));
    assert.deepEqual(await page.eval(RECT("#sf-park")), place);
  });

  test("editor: a rendered page has one layout for reading and editing, kept over a reload; the split that Edit opens by itself is not kept", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const chrome = await fresh(), address = url(render(tmp, EXAMPLE, "em-one-layout")), page = await chrome.open(address + "#edit", DRAWN), LAYOUT = "(({split, order}) => [split ?? '', order ?? ''])(document.querySelector('main').dataset)";
    await page.size(1400, 900);
    assert.deepEqual([await page.eval(LAYOUT), await page.eval("localStorage.getItem('skillflow-layout')")], [["cols", "gs"], null]);
    await page.eval(PICK("Source / Graph"));
    await page.reload();
    await page.until(DRAWN);
    assert.deepEqual(await page.eval(LAYOUT), ["rows", "sg"], "in the editor");
    const reading = await chrome.open(address);
    assert.deepEqual([await reading.eval(LAYOUT), await reading.eval("document.getElementById('src') === null")], [["rows", "sg"], true], "in the page that only shows the flow");
  });

  test("editor: until its text is valid, a page draws the flow that it came with: none from the server, its own when it is rendered; an exported page has no editor, and its comments stay with one copy", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const bad = EXAMPLE.replace("by=llm", "by=robot"), {url: at, close} = await serve("em-first-model", bad);
    const SAVED = "(() => { const html = window.skillflow.saved(); const model = JSON.parse(/id=\"flow-model\">([\\s\\S]*?)<\\/script>/.exec(html)[1]); return [model.sourceText, 'edit' in model || html.includes('id=\"sf-editor\"')]; })()";
    try {
      const page = await (await fresh()).open(at, "document.documentElement.dataset.status === 'fail'");
      assert.deepEqual([await page.eval(CARD_NAMES), await page.eval(TEXT)], [[], bad]);
      assert.match((await page.eval(EDITOR)).banner, /^No graph yet · 1 error/);
      assert.deepEqual(await page.eval(SAVED), ["skillflow 1.0\n", false], "an export before the first valid text");
      const COPY_FOR_THE_COMMENTS = "window.skillflow.copyId()", copy = await page.eval(COPY_FOR_THE_COMMENTS);
      await page.eval(TYPE(EXAMPLE));
      await page.until(`${CARD_NAMES}.includes('publish')`);
      assert.ok(copy);
      assert.equal(await page.eval(COPY_FOR_THE_COMMENTS), copy, "a new text is the same copy for the comments");
      assert.deepEqual(await page.eval(SAVED), [EXAMPLE, false]);
    } finally { await close(); }
    const file = render(tmp, EXAMPLE, "em-first-model-rendered"), hash = "#kdl=" + zlib.deflateRawSync(bad).toString("base64url");
    const page = await (await fresh()).open(url(file) + hash, "document.documentElement.dataset.status === 'fail'");
    assert.deepEqual([(await page.eval(CARD_NAMES)).includes("publish"), await page.eval(TEXT)], [true, bad]);
  });

  test("editor: with the storage of the browser blocked, each switch still works for this page", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-no-storage", {head: "Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('blocked', 'SecurityError'); }});"});
    await page.eval(PICK("Source"));
    await page.eval(CLICK("p-toggle"));
    await page.eval(CLICK("ws"));
    await page.eval(CLICK("vim"));
    assert.deepEqual(await page.eval("[document.getElementById('problems').checkVisibility(), document.getElementById('ws').getAttribute('aria-checked'), document.getElementById('vim-st').textContent, window.__errors]"), [false, "true", "NORMAL", []]);
  });

  test("editor: the mark beside a line is the mark of its card; an executor and a failure have its colour too", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = `skillflow 1.0
context {
	input topic "a topic"
	output report "a report"
}
phase gather "Collect." {
	step read by=llm "Read." {
		catch "Try again." {
			step retry by=code "Once more."
		}
	}
	step ask-user by=human "Ask."
}
decide route "Which way?" by=code {
	when long {
		step plan by=llm "Plan."
		step write by=code "Write."
	}
	when short {
		step answer by=llm "Answer."
	}
}
gate approved "Is it right?"
step deliver by=code {
	output report
}
`;
    const page = await sandbox("em-marks", {flow});
    await page.eval(PICK("Graph | Source"));
    const MARK = "((svg) => [svg.querySelector('path').getAttribute('d'), getComputedStyle(svg).color])";
    const cards = await page.eval(`(async () => { const found = {}, mark = ${MARK};
      for (const depth of [...document.querySelectorAll('.depth .opt')].map((_, index) => index)) {
        document.querySelectorAll('.depth .opt')[depth].click();
        await new Promise((done) => setTimeout(done, 50));
        for (const tile of document.querySelectorAll('.canvas .tile')) { const card = tile.closest('.node'), name = tile.classList.contains('t-output') ? 'output' : tile.classList.contains('t-input') ? 'input' : card.querySelector('.nm').textContent;
          found[name] = mark(tile.querySelector('svg')); }
      } return found; })()`);
    const lines = await page.eval(`[...document.querySelectorAll('#gutter .gl')].map((line) => { const svg = line.querySelector('b svg'); return svg && ${MARK}(svg); })`);
    const pairs = {gather: "phase gather", read: "step read", catch: "catch", retry: "step retry", "ask-user": "step ask-user", route: "decide route", long: "when long", plan: "step plan", approved: "gate approved", input: "input topic", output: "output report"};
    const coloured = ["read", "retry", "ask-user", "route", "plan", "approved", "catch", "input", "output"];
    for (const [name, words] of Object.entries(pairs)) {
      assert.ok(cards[name], `a card of ${name} is drawn: ${Object.keys(cards)}`);
      const [mark, colour] = lines[lineOf(flow, words) - 1];
      assert.equal(mark, cards[name][0], `the mark of ${name}`);
      if (coloured.includes(name)) assert.equal(colour, cards[name][1], `the colour of ${name}`);
    }
  });

  test("editor: a menu opens under its button, over it in a low window, and at the bottom of a phone; a switch leaves it open, a file action closes it", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-menu");
    const OPEN = "document.getElementById('sfe-more').matches(':popover-open')", MENU = RECT("#sfe-more"), BUTTON = RECT("#more");
    await page.eval(PICK("Source"));
    await page.eval(CLICK("more"));
    let [menu, button] = [await page.eval(MENU), await page.eval(BUTTON)];
    assert.ok(Math.abs(menu.top - button.bottom - 6) < 1, "under the button");
    await page.eval(CLICK("ws"));
    await page.eval(CLICK("auto"));
    assert.equal(await page.eval(OPEN), true, "the next switch is one press away");
    await page.eval("(HTMLAnchorElement.prototype.click = () => {}, document.getElementById('dl-flow').click(), true)");
    assert.equal(await page.eval(OPEN), false);
    await page.size(1280, 590);
    await page.eval(PICK("Graph / Source"));
    await page.until(`${BUTTON}.top > 250`);
    await page.eval(CLICK("more"));
    [menu, button] = [await page.eval(MENU), await page.eval(BUTTON)];
    assert.ok(Math.abs(button.top - menu.bottom - 6) < 1 && menu.top >= 0, `over the button: ${JSON.stringify([menu, button])}`);
    await page.size(390, 844);
    await page.eval(PICK("Source"));
    await page.eval(CLICK("more"));
    menu = await page.eval(MENU);
    assert.deepEqual([Math.round(menu.left), Math.round(menu.width), Math.round(844 - menu.bottom)], [8, 374, 8]);
  });

  test("editor: the block path never cuts the name of the block, also when the way back takes room beside it", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-path");
    const NAMES = "document.getElementById('block-path').textContent", CUT = "((name) => name.scrollWidth > name.clientWidth)(document.querySelector('#block-path b'))";
    const NEXT_FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
    let shortened = 0;
    for (const width of [860, 900, 930, 960]) {
      await page.size(width, 900);
      await page.eval(PICK("Source"));
      await page.eval(SET(EXAMPLE + "\n", EXAMPLE.indexOf("report that")));
      await page.until(`${NAMES}.endsWith('catch')`);
      await page.eval(NEXT_FRAMES);
      const whole = await page.eval(NAMES);
      await page.eval(CLICK("block-path"));
      await page.eval("(document.querySelector('#block-list div button:last-child').click(), true)");
      await page.eval(NEXT_FRAMES);
      assert.equal(await page.eval(CUT), false, `${width} px, with the way back`);
      if (await page.eval(NAMES) !== whole) shortened++;
      await page.eval(CLICK("block-back"));
      await page.eval(NEXT_FRAMES);
      assert.equal(await page.eval(NAMES), whole, `${width} px, back again`);
    }
    assert.ok(shortened > 0, "the way back took the room of a name at one of these widths");
  });

  test("editor: the search leaves the focus in the text that it opens, and goes to the text for a block that the graph does not have yet", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-search");
    const FIND = (words) => `(() => { document.querySelector('.findbtn').focus(); document.querySelector('.findbtn').click(); const field = document.getElementById('find'); field.value = ${JSON.stringify(words)}; field.dispatchEvent(new Event('input'));
      field.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})); return document.activeElement.id; })()`;
    await page.eval(PICK("Source"));
    assert.deepEqual([await page.eval(FIND("publish")), await page.eval(LINE)], ["src", lineOf(EXAMPLE, "step publish")], "the button of the search had the focus before");
    await page.eval(PICK("Graph"));
    await page.until("!document.getElementById('sfe').checkVisibility({visibilityProperty: true})");
    assert.equal(await page.eval(FIND("suggest")), "src", "the text is in view before it takes the focus");
    await page.eval(PICK("Graph"));
    const unfinished = EXAMPLE + "step brand-new by=robot\n";
    await page.eval(TYPE(unfinished));
    await page.until("document.documentElement.dataset.status === 'fail'");
    await page.eval(FIND("publish"));
    assert.deepEqual([(await page.eval(EDITOR)).view.split(" ")[0], await page.eval("document.querySelector('.canvas .node.sel .nm').textContent")], ["graph", "publish"], "a block with a card opens its card");
    await page.eval(FIND("brand-new"));
    assert.deepEqual([(await page.eval(EDITOR)).view.split(" ")[0], await page.eval(LINE), await page.eval(FOCUS)], ["layout", lineOf(unfinished, "brand-new"), "src"]);
  });

  test("editor: Ctrl+K opens the search from Vim's Normal mode and keeps the text; on a Mac it stays the key of the text field", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const CTRL = 2, SEARCH_OPEN = "document.getElementById('finder').open", KEY_LEFT_TO_THE_FIELD = "window.__left";
    const watch = "(window.__left = null, document.getElementById('src').addEventListener('keydown', (event) => { if (event.key === 'k') window.__left = !event.defaultPrevented; }, {once: true, capture: true}), true)";
    for (const [platform, opens] of [["Linux x86_64", true], ["MacIntel", false]]) {
      const page = await sandbox(`em-keys-${opens}`, {head: `Object.defineProperty(navigator, 'platform', {value: '${platform}'});`});
      await page.eval(PICK("Source"));
      await page.eval(watch);
      if (opens) assert.equal(await page.eval(VIM_ON), "NORMAL");
      else await page.eval("(document.getElementById('src').focus(), true)");
      await page.press("k", CTRL);
      assert.deepEqual([await page.eval(SEARCH_OPEN), await page.eval(KEY_LEFT_TO_THE_FIELD)], [opens, opens ? null : true], platform);
      if (opens) assert.equal(await page.eval(TEXT), EXAMPLE);
    }
  });

  test("editor: a browser that cannot write to a picked file offers no link, and Save downloads the text", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-no-picker", {head: "delete window.showSaveFilePicker; HTMLAnchorElement.prototype.click = function () { window.__downloaded = this.download; };"});
    assert.deepEqual(await page.eval("['link', 'dl-flow'].map((id) => document.getElementById(id).hidden)"), [true, false]);
    await type(page, EXAMPLE + "// a note\n");
    await page.eval(CLICK("save"));
    assert.deepEqual([await page.eval("window.__downloaded"), await page.eval(DIRTY)], ["flow.kdl", true]);
  });

  test("editor: Copy link still copies when the browser refuses the new address", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sandbox("em-no-address");
    await page.eval(`(() => { window.__copied = null; history.replaceState = () => { throw new DOMException("refused", "SecurityError"); };
      Object.defineProperty(navigator, 'clipboard', {value: {writeText: async (text) => { window.__copied = text; }}}); document.getElementById('share').click(); return true; })()`);
    await page.until(`${TOAST}?.startsWith('Copied a link')`);
    assert.deepEqual([(await page.eval("window.__copied")).includes("#kdl="), await page.eval("window.__errors")], [true, []]);
  });

  test("editor: the graph starts with the same share of the page in the editor as on a rendered page", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await (await fresh()).open(url(render(tmp, EXAMPLE, "em-share")));
    await page.size(1400, 900);
    await page.eval(PICK("Graph | Source"));
    assert.equal(await page.eval("Number(document.querySelector('.vdivide').getAttribute('aria-valuenow'))"), readPrefs("").ratio);
  });
});

inChrome("the editor and its file", () => {
  test("editor: a linked file: a failure stays in view, a text that is already there counts as saved, Escape decides nothing, and a second file gets the text that the first is still writing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const TWENTY_TIMES_FASTER = 20, LONGER_THAN_AN_ERROR_MESSAGE_SHOWS_MS = 8000 / TWENTY_TIMES_FASTER + 400;
    const page = await sandbox("em-linked", {head: `const real = window.setTimeout; window.setTimeout = (run, ms, ...more) => real(run, (ms ?? 0) / ${TWENTY_TIMES_FASTER}, ...more);`});
    await page.eval(PICK("Source"));
    await page.eval(FILES_THAT_THE_PERSON_PICKS);
    await page.eval(LINK_TO("a.kdl"));
    await page.until(`${STATUS}.startsWith('saved ')`);
    assert.equal(await page.eval(FILE("a.kdl")), EXAMPLE);
    await sleep(LONGER_THAN_AN_ERROR_MESSAGE_SHOWS_MS);
    assert.equal(await page.eval(TOAST), null, "a message of success goes by itself");

    await type(page, EXAMPLE + "// one\n");
    await page.eval("(window.__fail = 'the disk is full', document.getElementById('save').click(), true)");
    await page.until(`${STATUS} === 'not saved: the disk is full'`);
    await sleep(LONGER_THAN_AN_ERROR_MESSAGE_SHOWS_MS);
    assert.equal(await page.eval(TOAST), "Not saved: the disk is full. The text is still here.", "a message of a failure waits for the person");
    await type(page, EXAMPLE + "// two\n");
    assert.equal(await page.eval(STATUS), "not saved: the disk is full", "the status keeps the reason until the next save");
    await page.eval("(window.__fail = null, document.getElementById('save').click(), true)");
    await page.until(`${STATUS}.startsWith('saved ')`);

    const sameByAnotherProgram = EXAMPLE + "// three\n";
    await type(page, sameByAnotherProgram);
    await page.eval(`(${FILE("a.kdl")} = ${JSON.stringify(sameByAnotherProgram)}, document.getElementById('save').click(), true)`);
    await page.until(`${DIALOG_OPEN} || !${DIRTY}`);
    assert.deepEqual([await page.eval(DIALOG_OPEN), await page.eval(TOAST)], [false, "Saved a.kdl"]);

    const mine = EXAMPLE + "// mine\n", theirs = EXAMPLE + "// theirs\n";
    await type(page, mine);
    await page.eval(`(${FILE("a.kdl")} = ${JSON.stringify(theirs)}, document.getElementById('save').click(), true)`);
    await page.until(DIALOG_OPEN);
    await page.press("Escape");
    await page.until(`!${DIALOG_OPEN}`);
    assert.deepEqual([await page.eval(STATUS), await page.eval(TEXT), await page.eval(FILE("a.kdl"))], ["changed on disk · Save to compare", mine, theirs]);
    await page.eval("(document.getElementById('save').focus(), document.getElementById('save').click(), true)");
    await page.until(DIALOG_OPEN);
    const chosen = await page.eval(`(document.querySelector('#conflict button[value="disk"]').click(), [${DIALOG_OPEN}, ${TEXT}, ${FOCUS}])`);
    assert.deepEqual(chosen, [false, theirs, "src"], "the press itself loads the text and gives it the focus, with no later event of the dialog");
    await page.eval(UNDO_OF_THE_BROWSER);
    assert.equal(await page.eval(TEXT), mine, "the browser's Undo brings the own text back");

    const last = EXAMPLE + "// last\n";
    await type(page, last);
    await page.eval("(window.__hold = true, document.getElementById('save').click(), true)");
    await page.until("window.__release !== null");
    await page.eval(LINK_TO("b.kdl"));
    await page.until("document.title.includes('b.kdl')");
    await page.eval("(window.__release(), true)");
    await page.until(`!${DIRTY}`);
    assert.deepEqual([await page.eval(FILE("a.kdl")), await page.eval(FILE("b.kdl")), await page.eval(TOAST), await page.eval("window.__errors")], [last, last, "Saved b.kdl", []]);
  });

  test("editor: a flow file that was removed under a save is written again; a file that differs only in its line ends has no change to list", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const mixed = EXAMPLE.replace("\n", "\r\n"), {url: at, flow, close} = await serve("em-removed", mixed);
    try {
      const page = await (await fresh()).open(at, DRAWN);
      assert.deepEqual([await page.eval(DIRTY), await page.eval("document.getElementById('chg').hidden")], [true, true]);
      await page.eval(`(() => { const real = window.fetch; window.__puts = 0; window.__release = null;
        window.fetch = (...args) => args[1]?.method === 'PUT' && ++window.__puts === 1 ? new Promise((done) => { window.__release = () => done(real(...args)); }) : real(...args); return true; })()`);
      const mine = EXAMPLE + "// mine\n";
      await type(page, mine);
      assert.equal(await page.eval("document.getElementById('chg').hidden"), false);
      await page.eval(CLICK("save"));
      await page.until("window.__release !== null");
      fs.rmSync(flow);
      await page.eval("(window.__release(), true)");
      await page.until(`!${DIRTY}`);
      assert.deepEqual([fs.readFileSync(flow, "utf8"), await page.eval("window.__puts"), await page.eval(DIALOG_OPEN)], [mine.replaceAll("\n", "\r\n"), 2, false]);
    } finally { await close(); }
  });

  test("editor: the checks and the ref labels read the skill folder as it is now; the files of the first connection draw nothing again", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, skill, close} = await serve("em-files", EXAMPLE.replace('step draft by=llm """', 'step draft by=llm ref="demo" """'));
    try {
      const page = await (await fresh()).open(at, DRAWN);
      await page.size(1400, 900);
      await page.eval(PICK("Graph"));
      assert.match(await page.eval(PANEL_OF_CARD("draft")), /Defined at SKILL\.md:1\./);
      saveAsAnotherEditor(path.join(skill, "SKILL.md"), "intro\n\n# demo\n");
      await page.until(`${PANEL_OF_CARD("draft")}.includes('Defined at SKILL.md:3.')`);
      assert.deepEqual([await page.eval(RENDERS), await page.eval(TOAST)], [2, null], "one draw at the start, one for the changed file, and no message");
      fs.rmSync(path.join(skill, "scripts", "collect.sh"));
      await page.until("document.documentElement.dataset.status === 'draft'");
      assert.match((await page.eval(EDITOR)).problems.join(), /collect\.sh/);
    } finally { await close(); }
  });

  test("editor: without a skill folder, the hint names what a person can do from the page", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, close} = await serve("em-no-skill", EXAMPLE, false);
    try {
      const page = await (await fresh()).open(at, "document.querySelectorAll('#problems [data-index]').length > 0");
      const problem = (await page.eval(EDITOR)).problems.find((text) => text.includes("without the target skill folder"));
      assert.match(problem, /skillflowctl edit <skill>/);
      assert.doesNotMatch(problem, /--skill/, "the page takes no flag");
    } finally { await close(); }
  });

  test("editor: when the server stops, a finished save still counts, an old failure goes, the state of the file stays, and the loss is said once", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, flow, close} = await serve("em-stopped");
    try {
      const page = await (await fresh()).open(at, DRAWN);
      await page.eval(`(() => { ${HOLD_EACH_SAVE} window.__said = []; return true; })()`);
      const TEXT_THAT_IS_NOT_DRAWN_SO_A_MESSAGE_STAYS = EXAMPLE + "step x by=robot\n";
      await page.eval(TYPE(TEXT_THAT_IS_NOT_DRAWN_SO_A_MESSAGE_STAYS));
      saveAsAnotherEditor(flow, EXAMPLE + "// theirs\n");
      await page.until("document.documentElement.hasAttribute('data-outside')");
      assert.equal(await page.eval(TOAST), null, "the first connection is no news");
      await type(page, EXAMPLE + "// mine\n");
      await page.eval(CLICK("save"));
      await page.until("window.__answer !== null");
      await page.eval("(window.__answer(500, {error: 'the disk is full'}), window.__answer = null, true)");
      await page.until(`${STATUS} === 'not saved: the disk is full'`);
      await page.eval("(new MutationObserver(() => { const text = document.querySelector('.toast.on span')?.textContent; if (text?.startsWith('No connection')) window.__said.push(text); }).observe(document.querySelector('.toast'), {childList: true}), true)");
      await close();
      await page.until(`${STATUS} === 'no connection to the editor server · the file changed on disk · Save picks a file'`);
      const SEVERAL_TRIES_OF_THE_BROWSER_MS = 3500;
      await sleep(SEVERAL_TRIES_OF_THE_BROWSER_MS);
      assert.equal(await page.eval("window.__said.length"), 1);
    } finally { await close(); }
    const second = await serve("em-stopped-while-saving");
    try {
      const page = await (await fresh()).open(second.url, DRAWN);
      await page.eval(`(() => { ${COLLECT_ERRORS} ${HOLD_EACH_SAVE} return true; })()`);
      await type(page, EXAMPLE + "// mine\n");
      await page.eval(CLICK("save"));
      await page.until("window.__answer !== null");
      await second.close();
      await page.until("document.documentElement.hasAttribute('data-stopped')");
      await page.eval("(window.__answer(200, {saved: true}), true)");
      await page.until(`!${DIRTY}`);
      assert.deepEqual([await page.eval(TOAST), await page.eval("window.__errors")], ["Saved flow.kdl", []]);
    } finally { await second.close(); }
  });

  test("editor: a change to the file while the connection was lost loads when it comes back", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: direct, flow, close} = await serve("em-back"), pipes = new Set();
    const relay = net.createServer((near) => {
      const far = net.connect(Number(new URL(direct).port), "127.0.0.1");
      for (const [from, to] of [[near, far], [far, near]]) { pipes.add(from); from.on("error", () => {}); from.on("close", () => { pipes.delete(from); to.destroy(); }); from.pipe(to); }
    });
    const listen = (port) => new Promise((done) => relay.listen(port, "127.0.0.1", done));
    const cut = () => new Promise((done) => { relay.close(done); for (const pipe of pipes) pipe.destroy(); });
    await listen(0);
    const {port} = relay.address();
    try {
      const page = await (await fresh()).open(Object.assign(new URL(direct), {port: String(port)}).href, DRAWN);
      await cut();
      await page.until("document.documentElement.hasAttribute('data-stopped')");
      const theirs = EXAMPLE + "// theirs\n";
      saveAsAnotherEditor(flow, theirs);
      await listen(port);
      await page.until(`${TEXT} === ${JSON.stringify(theirs)}`);
      assert.deepEqual([await page.eval(DIRTY), await page.eval("document.documentElement.hasAttribute('data-stopped')")], [false, false]);
    } finally { relay.close(); for (const pipe of pipes) pipe.destroy(); await close(); }
  });
});
