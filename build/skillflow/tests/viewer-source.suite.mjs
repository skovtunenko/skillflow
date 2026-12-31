import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import {block, chrome, CLICK, COMMENT_LINES, COMMENT_NODE, DRAWN, editor, EDITOR, EXAMPLE, fresh, inChrome, lineOf, PICK, render, ROUTE_FLOW, saveAsAnotherEditor, SELECT, sleep, test, TEXT, tmp, TYPE, unavailable, url, withBlock} from "./browser.mjs";

const open = async (flow, name) => (await fresh()).open(url(render(tmp, flow, name)));
const MODE = (mode) => `(document.querySelector('.srcmode [data-mode=${mode}]').click(), true)`;
const ROW = (line) => `document.querySelector('#v-source .sl[data-line="${line}"]')`;
const SOURCE_BUTTON = (text) => `[...document.querySelectorAll('.srchead .btn')].find((b) => b.textContent === ${JSON.stringify(text)})`;
const FOLD_ALL = `(${SOURCE_BUTTON("Fold")}.dispatchEvent(new MouseEvent('click', {shiftKey: true, bubbles: true})), true)`;
const CARD = (name) => `[...document.querySelectorAll('.canvas .node')].find((n) => n.querySelector('.nm')?.textContent === ${JSON.stringify(name)})`;
const FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => done(true), 60))))";
const TOP_LINE = `(() => { const view = document.getElementById('v-source'), edge = view.querySelector('.srchead').getBoundingClientRect().bottom;
  return Number([...view.querySelectorAll('.sl')].find((row) => !row.classList.contains('fh') && row.getBoundingClientRect().top >= edge - 1).dataset.line); })()`;
const HELP_AT = (id) => `(() => { const help = document.getElementById('v-help'), section = document.getElementById('${id}'), links = help.querySelector('.help-toc');
  return !help.hidden && !!section && Math.abs(section.getBoundingClientRect().top - help.getBoundingClientRect().top - links.offsetHeight - 8) <= 2; })()`;
const KEY = (target, key, more = "") => `${target}.dispatchEvent(new KeyboardEvent('keydown', {key: ${JSON.stringify(key)}, bubbles: true, cancelable: true${more}}))`;
const steps = (count, name = "s", indent = "") => Array.from({length: count}, (_, i) => `${indent}step ${name}${i + 1} by=llm\n`).join("");
const FIND_AND_GO = (name) => `(() => { const field = document.getElementById('find'); document.querySelector('.findbtn').click(); field.value = '${name}'; field.dispatchEvent(new Event('input'));
  ${KEY("field", "Enter")}; return document.querySelector('.vtab[aria-selected=true]')?.id ?? 'layout'; })()`;

inChrome("Source, Help, the panel and the review of the viewer", () => {
  test("sandbox: a reader who goes to Help while the editor still loads stays at that section, and Source then opens in Edit mode", async (t) => {
    if (unavailable) return t.skip(unavailable);
    for (const layout of ["Source", "Graph | Source"]) {
      const page = await open(EXAMPLE, "help-while-loading");
      await page.eval(PICK(layout));
      await page.eval(`(${MODE("edit")}, location.hash = '#h-best', document.getElementById('sfe') === null)`);
      await page.until(DRAWN);
      await page.until(HELP_AT("h-best"));
      assert.equal(await page.eval("location.hash"), "#h-best", layout);
      await page.eval(CLICK("vt-source"));
      assert.deepEqual([(await page.eval(EDITOR)).view, await page.eval(TEXT)], ["source  edit", EXAMPLE], layout);
      await page.until("(() => { const mark = document.querySelector('.srcmode .thumb').getBoundingClientRect(), picked = document.querySelector('.srcmode [aria-pressed=true]').getBoundingClientRect(); return mark.width > 0 && Math.abs(mark.left - picked.left) < 1 && Math.abs(mark.width - picked.width) < 1; })()");
      await page.eval(CLICK("vt-help"));
      assert.notEqual(await page.eval(FIND_AND_GO("draft")), "vt-help", `${layout}: a search from Help still goes to the text`);
    }
    const linked = await (await fresh()).open(url(render(tmp, EXAMPLE, "help-after-link")) + "#kdl=" + zlib.deflateRawSync(EXAMPLE).toString("base64url"));
    await linked.until(DRAWN);
    await linked.eval(`(${CLICK("vt-source")}, ${MODE("read")}, ${CLICK("vt-help")})`);
    assert.equal(await linked.eval(FIND_AND_GO("draft")), "vt-source", "the first search from Help, after a flow link");
  });

  test("editor: Read opens at the line that Edit showed, at the last line of a shorter valid text, or at the block that holds a folded line; a redraw in Edit mode builds no read view", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: address, close} = await editor("vs-modes");
    try {
      const page = await (await fresh()).open(address, DRAWN);
      await page.size(1400, 900);
      await page.eval(CLICK("vt-source"));
      const valid = `skillflow 1.0\n${steps(120, "before")}phase long {\n${steps(80, "inside", "    ")}}\n${steps(120, "after")}`, phase = lineOf(valid, "phase long");
      const renders = (await page.eval(EDITOR)).renders;
      await page.eval(TYPE(valid));
      await page.until(`Number(document.documentElement.dataset.renders) > ${renders} && document.querySelectorAll('.canvas .node.k-step').length > 300`);
      assert.deepEqual(await page.eval("[document.querySelectorAll('.srcmode').length, document.querySelectorAll('#v-source .sl').length]"), [1, 0], "one mode switch, and no read view until the reader asks for it");
      const EDIT_AT = (line) => `(document.getElementById('src').scrollTop = ${line - 1} * 20, true)`;
      await page.eval(`(${MODE("read")}, ${FOLD_ALL}, ${MODE("edit")}, ${EDIT_AT(phase + 40)}, ${MODE("read")})`);
      assert.equal(await page.eval(TOP_LINE), phase, "the block that holds the folded line");
      await page.eval(MODE("edit"));
      await page.eval(TYPE(`${valid}${steps(200, "more")}step zebra by=llm\nnonsense words\n`));
      await page.until("document.documentElement.dataset.status === 'fail'");
      assert.equal(await page.eval(`(${CLICK("vt-graph")}, ${FIND_AND_GO("zebra")})`), "layout", "a search for a block that the graph lacks shows the text beside the graph");
      await page.eval(PICK("Source"));
      await page.eval(`(${EDIT_AT(valid.split("\n").length + 150)}, ${MODE("read")})`);
      const last = await page.eval(`(() => { const rows = document.querySelectorAll('#v-source .sl'), row = rows[rows.length - 1].getBoundingClientRect(); return [rows.length, row.bottom <= innerHeight && row.top > 0, document.documentElement.dataset.pageError ?? null]; })()`);
      assert.deepEqual(last, [valid.split("\n").length, true, null], "the end of the last valid text is in view");
    } finally { await close(); }
  });

  test("Source: the block path names a block whose brace follows a text of several lines; N and P start at the top line; an arrow unfolds the block it enters", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = `skillflow 1.0\n${steps(40, "before")}phase texted """\n    What it does.\n    """ {\n${steps(80, "inside", "    ")}}\n${steps(60, "after")}`, brace = lineOf(flow, '""" {');
    const page = await open(flow, "vs-path");
    await page.size(1400, 900);
    await page.eval(CLICK("vt-source"));
    const TO_TOP = (line) => `(${ROW(line)}.scrollIntoView({block: 'start'}), ${FRAMES})`;
    await page.eval(TO_TOP(brace + 20));
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.crumbs .crumb')].map((c) => [c.textContent, c.dataset.tip])"), [["phase texted", `Go to line ${lineOf(flow, "phase texted")}`]]);
    const commented = [5, 80, 150];
    for (const line of commented) { await page.eval(SELECT(line, line)); await page.eval(COMMENT_LINES(`on ${line}`)); }
    const HIT = "Number(document.querySelector('.sl.hit').dataset.line)";
    for (const [top, key, first] of [[60, "n", 80], [60, "p", 5], [80, "n", 80], [81, "p", 80]]) {
      await page.reload();
      await page.eval(CLICK("vt-source"));
      await page.eval(TO_TOP(top));
      assert.equal(await page.eval(`(${KEY("document.body", key)}, ${HIT})`), first, `${key} with line ${top} at the top`);
    }
    const phase = lineOf(flow, "phase texted");
    assert.deepEqual(await page.eval(`(() => { ${FOLD_ALL}; const row = ${ROW(brace)}, hidden = ${ROW(brace + 1)}.offsetHeight; row.querySelector('.sn').focus(); ${KEY("document.activeElement", "ArrowDown")};
      const now = document.activeElement.closest('.sl'); return [hidden, Number(now.dataset.line), now.offsetHeight > 0]; })()`), [0, brace + 1, true], `the arrow from line ${brace} of the phase at ${phase}`);
  });

  test("Source: a wider selection and the C key keep the words typed so far; a press on the button at a selection keeps the selection and the focus", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-pick"), at = lineOf(EXAMPLE, "step collect-changes");
    await page.size(1200, 900);
    await page.eval(SELECT(at, at));
    const FIELD = "(() => { const bar = document.querySelector('.pickbar'); return [bar.querySelector('textarea').value, bar.querySelector('label').textContent, Number(bar.previousElementSibling.dataset.line)]; })()";
    await page.eval("(document.querySelector('.pickbar textarea').value = 'half a thought', true)");
    await page.eval(`(${ROW(at + 2)}.querySelector('.sn').dispatchEvent(new MouseEvent('click', {bubbles: true, shiftKey: true})), true)`);
    assert.deepEqual(await page.eval(FIELD), ["half a thought", `Comment on lines ${at}–${at + 2}`, at + 2]);
    await page.eval(`(${ROW(at + 6)}.querySelector('.sn').focus(), ${KEY("document.activeElement", "c")}, true)`);
    assert.deepEqual(await page.eval(FIELD), ["half a thought", `Comment on line ${at + 6}`, at + 6]);
    await page.eval("(document.querySelector('.pickbar .btn.ghost').click(), true)");
    await page.eval(`(() => { const range = document.createRange(); range.setStart(${ROW(at)}.querySelector('.sc').firstChild, 0); range.setEndAfter(${ROW(at + 1)}.querySelector('.sc').lastChild);
      document.activeElement.blur(); ${ROW(1)}.querySelector('.sn').focus({preventScroll: true}); getSelection().removeAllRanges(); getSelection().addRange(range); return true; })()`);
    await page.until("document.querySelector('.selbtn') && !document.querySelector('.selbtn').hidden");
    const STATE = "[String(getSelection()).length > 10, document.activeElement.className, !document.querySelector('.selbtn').hidden]", before = await page.eval(STATE);
    const [x, y] = await page.eval("(() => { const r = document.querySelector('.selbtn').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()");
    await page.mouse("mousePressed", x, y);
    await sleep(300);
    assert.deepEqual([before, await page.eval(STATE)], [[true, "sn", true], [true, "sn", true]], "while the button is down");
    await page.mouse("mouseReleased", x, y);
    assert.equal(await page.eval("document.querySelector('.pickbar label').textContent"), `Comment on lines ${at}–${at + 1}`);
  });

  test("Source: a copy keeps blank lines and leaves line numbers out; Select all takes the code, or the text of an open dialog; the comment count is said once", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-copy"), lines = EXAMPLE.split("\n"), blank = lines.indexOf("") + 1;
    await page.eval(CLICK("vt-source"));
    const COPIED = `(() => { const event = new ClipboardEvent('copy', {clipboardData: new DataTransfer(), bubbles: true, cancelable: true}); document.dispatchEvent(event); return event.clipboardData.getData('text/plain'); })()`;
    assert.equal(await page.eval(`(() => { const range = document.createRange(); range.setStart(${ROW(blank - 1)}.querySelector('.sc').firstChild, 0); range.setEndAfter(${ROW(blank + 2)}.querySelector('.sc').lastChild);
      getSelection().removeAllRanges(); getSelection().addRange(range); return ${COPIED}; })()`), lines.slice(blank - 2, blank + 2).join("\n"));
    const SELECTED = "(() => { const box = getSelection().rangeCount && getSelection().getRangeAt(0).commonAncestorContainer; return box ? box.className : null; })()";
    const ALL = `(getSelection().removeAllRanges(), ${KEY("document.body", "a", ", ctrlKey: true")}, ${SELECTED})`;
    assert.deepEqual([await page.eval(ALL), await page.eval(COPIED)], ["code", EXAMPLE], "Select all, then a copy, gives the file");
    for (const line of [5, 12]) { await page.eval(SELECT(line, line)); await page.eval(COMMENT_LINES(`on ${line}`)); }
    const SAID = (action) => `(() => { const place = document.querySelector('.rs-pos'), watch = new MutationObserver(() => {}); watch.observe(place, {childList: true, characterData: true, subtree: true}); ${action}; const count = watch.takeRecords().length; watch.disconnect(); return [place.getAttribute('aria-live'), count > 0]; })()`;
    assert.deepEqual(await page.eval(SAID("document.querySelector('.cnav .btn').click()")), ["polite", false], "nothing new to say when the notes open or close");
    assert.deepEqual(await page.eval(SAID(KEY("document.body", "n"))), ["polite", true]);
    await page.eval(`(() => { Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText: () => Promise.reject(new Error('blocked'))}}); document.execCommand = () => false;
      document.querySelector('.rvx').click(); document.querySelector('.rvfoot .btn.primary').click(); return true; })()`);
    await page.until("document.querySelector('.rvdlg').open");
    assert.equal(await page.eval(ALL), "rvpre");
  });

  test("Source: on a narrow window the text of a button is hidden, and its name stays; the mark of the mode follows a button that grows", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-narrow");
    await page.size(600, 800);
    await page.eval(CLICK("vt-source"));
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.srchead .btn .lbl')].map((text) => [text.offsetWidth, text.closest('.btn').getAttribute('aria-label')])"), [[0, "Fold"], [0, "Unfold"], [0, "Fold prose"], [0, "Copy file"]]);
    assert.equal(await page.eval(`(async () => { const mark = document.querySelector('.srcmode .thumb'), picked = document.querySelector('.srcmode [aria-pressed=true]'), before = picked.offsetWidth;
      picked.style.paddingRight = '40px'; await ${FRAMES}; return picked.offsetWidth > before && mark.style.width === picked.offsetWidth + 'px'; })()`), true);
  });

  const TEXTS = 'skillflow 1.0\n/*\nnote one\nnote two\n*/\n// one\n// two\nphase p {\n    step a by=llm """\n        First.\n        Second.\n        """\n    /* x\n    z\n    y */ step b by=llm\n}\nstep c by=llm { output r "x"; }\n';
  test("Source folds: a comment folds with a last line that only closes it; a fold hides the open comment field and counts the comments of a text in its block", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(TEXTS, "vs-folds");
    await page.eval(CLICK("vt-source"));
    assert.deepEqual(await page.eval("[...document.querySelectorAll('#v-source .fold')].map((f) => Number(f.closest('.sl').dataset.line))"), [2, 8, 9, 13], "two // lines, and a block on one line, have no fold");
    const FOLDED = "[...document.querySelectorAll('#v-source .sl.folded')].map((row) => [Number(row.dataset.line), row.querySelector('.foldgap').dataset.n])";
    assert.deepEqual(await page.eval(`(${SOURCE_BUTTON("Fold prose")}.click(), ${FOLDED})`), [[2, "⋯ 2 lines */"], [9, '⋯ 2 lines """'], [13, "⋯ 1 line"]]);
    assert.equal(await page.eval(`${ROW(15)}.offsetHeight > 0`), true, "a last line with a node on it stays");
    await page.eval(`(${SOURCE_BUTTON("Fold prose")}.click(), true)`);
    await page.eval(SELECT(10, 10));
    assert.equal(await page.eval(`(${FOLD_ALL}, document.querySelector('.pickbar').offsetHeight)`), 0, "the comment field under a hidden line");
    await page.eval(SELECT(10, 10));
    await page.eval(COMMENT_LINES("in the text"));
    assert.deepEqual(await page.eval(`(${FOLD_ALL}, [...document.querySelectorAll('.cpin.in')].map((pin) => Number(pin.closest('.sl').dataset.line)))`), [8], "the count stands on the line that shows");
  });

  test("Source folds in a browser whose find-in-page cannot unfold: a hidden line is not drawn, and has no hidden=until-found", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(TEXTS, "vs-no-beforematch");
    const got = await page.eval(`(() => { for (const type of [Element, HTMLElement]) delete type.prototype.onbeforematch;
      ${CLICK("vt-source")}; ${FOLD_ALL}; const row = ${ROW(10)}; return ['onbeforematch' in row, row.getAttribute('hidden'), getComputedStyle(row).display]; })()`);
    assert.deepEqual(got, [false, null, "none"]);
  });

  test("Help: the link of the last section is marked at the end of the page and in view on a phone; a section stays in place while an example above it grows", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-help");
    await page.size(1400, 2600);
    assert.deepEqual(await page.eval(`(async () => { let slides = 0; document.addEventListener('transitionrun', (e) => { if (e.target.matches('.help-toc .thumb')) slides += 1; }, true); ${CLICK("vt-help")}; await ${FRAMES}; await ${FRAMES};
      const mark = document.querySelector('.help-toc .thumb').getBoundingClientRect(), link = document.querySelector('.help-toc a[aria-current]').getBoundingClientRect(); return [slides, mark.width > 0 && Math.abs(mark.left - link.left) < 1 && Math.abs(mark.width - link.width) < 1]; })()`), [0, true], "the mark stands under its link when Help first shows, without a slide");
    const TO_THE_END = `(() => { const help = document.getElementById('v-help'); help.scrollTop = help.scrollHeight; return ${FRAMES}; })()`;
    const MARKED = "document.querySelector('.help-toc a[aria-current]').getAttribute('href')";
    await page.eval(TO_THE_END);
    assert.deepEqual(await page.eval(`[document.getElementById('h-editor').getBoundingClientRect().top > document.querySelector('.help-toc').getBoundingClientRect().bottom + 24, ${MARKED}]`), [true, "#h-editor"], "a section that cannot reach the top");
    await page.phone(390, 844);
    await page.eval(CLICK("vt-help"));
    const LINK_IN_VIEW = "(() => { const bar = document.querySelector('.help-toc').getBoundingClientRect(), link = document.querySelector('.help-toc a[aria-current]').getBoundingClientRect(); return link.left >= bar.left && link.right <= bar.right; })()";
    await page.eval(TO_THE_END);
    assert.deepEqual(await page.eval(`[${MARKED}, ${LINK_IN_VIEW}, document.querySelector('.help-toc').scrollLeft > 0]`), ["#h-editor", true, true]);
    await page.eval(`(() => { const help = document.getElementById('v-help'); help.dispatchEvent(new WheelEvent('wheel')); help.scrollTop = 0; return ${FRAMES}; })()`);
    assert.deepEqual(await page.eval(`[${MARKED}, ${LINK_IN_VIEW}]`), ["#h-lang", true]);
    await page.eval(CLICK("vt-graph"));
    const NO_HELP_FROM_THE_BROWSER = "(document.getElementById('v-help').style.overflowAnchor = 'none', true)";
    await page.eval(NO_HELP_FROM_THE_BROWSER);
    await page.eval("(location.hash = '#h-best', true)");
    await page.until(HELP_AT("h-best"));
    const GROW = `(document.getElementById('help-example').style.marginBottom = '300px', ${FRAMES})`;
    await sleep(300);
    await page.eval(GROW);
    assert.equal(await page.eval(HELP_AT("h-best")), true, "after an example grew");
  });

  test("Help in a frame: a section link scrolls Help and not the page around it, also in a frame that has no address", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flowPage = fs.readFileSync(render(tmp, EXAMPLE, "vs-frame"));
    const around = "<!doctype html><title>around</title><style>body{margin:0}iframe{width:1000px;height:700px;margin:500px 0 3000px}</style>";
    const server = http.createServer((request, response) => response.writeHead(200, {"content-type": "text/html"}).end(request.url === "/flow" ? flowPage : around));
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    t.after(() => { server.close(); server.closeAllConnections(); });
    const page = await (await fresh()).open(`http://127.0.0.1:${server.address().port}/`, "true");
    for (const attribute of ["src", "srcdoc"]) {
      const got = await page.eval(`(async () => { document.querySelector('iframe')?.remove(); const frame = document.createElement('iframe'), loaded = new Promise((done) => { frame.onload = done; });
        frame.${attribute} = ${attribute === "src" ? "'/flow'" : "await (await fetch('/flow')).text()"}; document.body.append(frame); await loaded; scrollTo(0, 100);
        const inside = frame.contentDocument; inside.getElementById('vt-help').click(); inside.querySelector('.help-toc a[href="#h-best"]').click();
        await new Promise((done) => setTimeout(done, 300));
        const help = inside.getElementById('v-help'), off = inside.getElementById('h-best').getBoundingClientRect().top - help.getBoundingClientRect().top - inside.querySelector('.help-toc').offsetHeight - 8;
        return {off: Math.abs(off) <= 2, scrolled: help.scrollTop > 0, around: scrollY, address: frame.contentWindow.location.hash}; })()`);
      assert.deepEqual(got, {off: true, scrolled: true, around: 100, address: attribute === "src" ? "#h-best" : ""}, attribute);
    }
  });

  test("Help: the example fits a window that changed while Help was hidden; a point whose cards do not fit the pane together shows its first card", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-example");
    await page.size(1400, 900);
    await page.eval(CLICK("vt-help"));
    const SCALE = `(async () => { await ${FRAMES}; return new DOMMatrix(document.querySelector('#help-example .exinner .canvas').style.transform).a; })()`, wide = await page.eval(SCALE);
    await page.eval(CLICK("vt-graph"));
    await page.resizeAndKeepWhatThePageBuilt(900, 900);
    assert.equal(await page.eval(SCALE), wide, "nothing to fit while Help is hidden");
    await page.eval(CLICK("vt-help"));
    const narrow = await page.eval(SCALE);
    await page.reload();
    await page.eval(CLICK("vt-help"));
    assert.deepEqual([narrow < wide, narrow], [true, await page.eval(SCALE)]);
    const first = await page.eval(`(async () => { const pane = document.querySelector('#help-example .exgraph'), point = [...document.querySelectorAll('.exnote')].find((b) => b.textContent === 'Three failures');
      pane.style.height = '160px'; pane.style.minHeight = '0'; pane.scrollTop = pane.scrollHeight / 2; point.dataset.ex = point.dataset.ex.split(' ').reverse().join(' '); await ${FRAMES}; point.click();
      const box = pane.getBoundingClientRect(), seen = (name) => { const card = [...pane.querySelectorAll('.node')].find((n) => n.querySelector('.nm')?.textContent === name).getBoundingClientRect(); return card.top >= box.top && card.top < box.bottom; };
      return point.dataset.ex.split(' ').map(seen); })()`);
    assert.deepEqual([first.length, first[0], first.at(-1)], [3, true, false]);
  });

  const BRANCHES = (before) => `skillflow 1.0\n${before}phase prepare {\n    step read by=llm\n    step sort by=llm\n}\ndecide size "Which one?" by=llm {\n    when small {\n        step quick by=llm\n        step tidy by=llm\n    }\n    when big {\n        step plan by=llm\n        step split by=llm\n    }\n}\n${steps(12, "after")}`;
  test("editor: a redraw keeps a phase and a branch that the reader opened, the place in the graph, and the section of Help; the first view of a flow is its own until the reader moves", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: address, flow, close} = await editor("vs-redraw");
    try {
      saveAsAnotherEditor(flow, BRANCHES(""));
      const page = await (await fresh()).open(address, DRAWN);
      await page.size(1400, 900);
      const draw = async (action) => { const {renders} = await page.eval(EDITOR); await action(); await page.until(`Number(document.documentElement.dataset.renders) > ${renders}`); };
      await page.eval(CLICK("vt-graph"));
      const PLACE = "(() => { const v = document.querySelector('.viewport'); return [v.scrollLeft, v.scrollTop, new DOMMatrix(getComputedStyle(document.querySelector('.canvas')).transform).a]; })()", unmoved = await page.eval(PLACE);
      await page.eval("(window.slides = [], document.addEventListener('transitionrun', (e) => { if (e.target.classList.contains('thumb')) window.slides.push(e.target.parentNode.className); }, true), true)");
      await draw(() => page.eval(TYPE(BRANCHES(steps(20, "first")))));
      assert.equal((await page.eval(PLACE))[1], unmoved[1], "the first view of the new flow");
      await page.eval(FRAMES);
      assert.equal(await page.eval("window.slides.includes('views')"), false, "no mark slides in a header that is drawn again");
      const OPEN = (name) => `[...document.querySelectorAll('.canvas .node')].find((n) => n.textContent.includes(${JSON.stringify(name)})).click()`;
      await page.eval(`(document.querySelector('.depth .opt').click(), ${OPEN("prepare")}, ${OPEN("big")}, true)`);
      const SHOWN = "['read', 'quick', 'plan'].filter((name) => [...document.querySelectorAll('.canvas .nm')].some((n) => n.textContent === name))";
      assert.deepEqual(await page.eval(SHOWN), ["read", "plan"]);
      await page.eval("new Promise((done) => { let last = -1; const v = document.querySelector('.viewport'), timer = setInterval(() => { if (v.scrollTop === last) { clearInterval(timer); done(true); } last = v.scrollTop; }, 200); })");
      await page.eval("(() => { const v = document.querySelector('.viewport'); document.querySelector('.stage').dispatchEvent(new WheelEvent('wheel', {bubbles: true})); v.scrollTop = 700; return true; })()");
      const moved = await page.eval(PLACE);
      assert.equal(moved[1], 700);
      const CURSOR_TO_THE_FIRST_LINE = "(document.getElementById('src').setSelectionRange(0, 0), true)";
      await draw(() => page.eval(`(${TYPE(BRANCHES(steps(22, "first")))}, ${CURSOR_TO_THE_FIRST_LINE})`));
      assert.deepEqual(await page.eval(SHOWN), ["read", "plan"], "the phase and the branch opened by hand");
      assert.deepEqual(await page.eval(PLACE), moved, "the place in the graph");
      await page.eval("(location.hash = '#h-best', true)");
      await page.until(HELP_AT("h-best"));
      await draw(() => page.eval(TYPE(BRANCHES(steps(3, "first")))));
      await page.until(HELP_AT("h-best"));
      await page.eval(`(window.slides.length = 0, ${CLICK("vt-source")}, ${FRAMES})`);
      assert.ok((await page.eval("window.slides")).includes("views"), "the mark slides when the reader picks a view");
    } finally { await close(); }
  });

  test("the address of a Help section wins over the view that the browser kept, and the kept view stays", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-kept-view"), file = await page.eval("location.href");
    await page.eval(PICK("Source"));
    await page.go(`${file}?again#h-best`);
    await page.until(HELP_AT("h-best"));
    await page.go(file);
    assert.equal(await page.eval("document.querySelector('.vtab[aria-selected=true]').id"), "vt-source");
  });

  test("editor: the offer of this browser's other comments comes with the first valid flow, one time", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: address, close} = await editor("vs-offer");
    try {
      const page = await (await fresh()).open(address, DRAWN);
      await page.eval(COMMENT_NODE("draft", "mine"));
      await page.eval(`(() => { const key = Object.keys(localStorage).find((k) => k.startsWith('skillflow-comments:')), envelope = JSON.parse(localStorage.getItem(key));
        envelope.copy = 'other'; envelope.base = 'file:other'; envelope.comments[0].id = 'other-1'; envelope.comments[0].words = 'from another copy'; localStorage.setItem(key.split('#')[0] + '#file:other', JSON.stringify(envelope)); return true; })()`);
      await page.reload();
      const OFFER = "document.querySelector('.rvdlg[open]')?.querySelector('h2').textContent ?? null";
      assert.equal(await page.eval(OFFER), "This browser has 1 other comment on this flow");
      await page.eval("([...document.querySelectorAll('.rvdlg .btn')].find((b) => b.textContent === 'Decide later').click(), true)");
      const {renders} = await page.eval(EDITOR);
      await page.eval(TYPE(EXAMPLE + "// more\n"));
      await page.until(`Number(document.documentElement.dataset.renders) > ${renders}`);
      assert.equal(await page.eval(OFFER), null);
    } finally { await close(); }
  });

  test("helpers: a tooltip describes a button and leaves its text as its name; a copy works without the clipboard API", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-helpers");
    await page.eval(CLICK("vt-source"));
    await page.press("Tab");
    await page.eval("(document.querySelector('.srcmode [data-mode=edit]').focus(), true)");
    const NAMED = "(() => { const b = document.querySelector('.srcmode [data-mode=edit]'), tip = document.getElementById(b.getAttribute('aria-describedby')); return [b.getAttribute('aria-label'), b.textContent, tip ? tip.textContent === b.dataset.tip && tip.textContent.length > 20 : null]; })()";
    await page.until(`${NAMED}[2] !== null`);
    assert.deepEqual(await page.eval(NAMED), [null, "Edit", true]);
    await page.eval("(document.activeElement.blur(), true)");
    await page.until(`${NAMED}[2] === null`);
    const copied = await page.eval(`(async () => { let taken = null; Object.defineProperty(navigator, 'clipboard', {configurable: true, value: undefined});
      document.execCommand = (name) => { const field = document.activeElement; taken = [name, field.value.slice(field.selectionStart, field.selectionEnd)]; return true; };
      ${SOURCE_BUTTON("Copy file")}.click(); return [...taken, document.querySelector('.toast').textContent, document.querySelectorAll('body > textarea').length]; })()`);
    assert.deepEqual(copied, ["copy", EXAMPLE, "Flow file copied.", 0]);
  });

  test("comment times show in the reader's time zone, with the year only when it is another one; the tooltip keeps UTC", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const zone = process.env.TZ, now = new Date().toISOString(), tokyo = new Date(Date.parse(now) + 9 * 3600000), year = tokyo.getUTCFullYear(), awayFromToday = tokyo.getUTCMonth() === 2 ? "09" : "03", month = awayFromToday === "03" ? "Mar" : "Sep";
    process.env.TZ = "Asia/Tokyo";
    try {
      const file = render(tmp, EXAMPLE, "vs-times"), created = [now, `${year}-${awayFromToday}-05T21:31:00.000Z`, `${year - 2}-${awayFromToday}-05T21:31:00.000Z`];
      const comments = created.map((at, i) => ({id: `c${i}`, on: "node", anchor: "step:draft", kind: "step", name: "draft", words: "w", intents: [], created: at, at}));
      fs.writeFileSync(file, withBlock(fs.readFileSync(file, "utf8"), JSON.stringify({v: 2, rev: 1, savedRev: 1, savedAt: 1, updatedAt: 1, copy: "times", comments})));
      const page = await (await fresh()).open(url(file)), inTokyo = tokyo.toISOString().slice(11, 16);
      assert.equal(await page.eval("new Date().getTimezoneOffset()"), -540, "Chrome takes the time zone of the test");
      assert.deepEqual(await page.eval(`(${CARD("draft")}.click(), [...document.querySelectorAll('.panel .cwhen')].map((time) => [time.textContent, time.title]))`), [
        [`added today ${inTokyo}`, `Added ${now.slice(0, 16).replace("T", " ")} UTC`],
        [`added ${month} 6, 06:31`, `Added ${year}-${awayFromToday}-05 21:31 UTC`],
        [`added ${month} 6, ${year - 2}, 06:31`, `Added ${year - 2}-${awayFromToday}-05 21:31 UTC`]]);
    } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
  });

  test("panels: an outcome that holds a decision lights its own edge alone; data lists its cards in flow order; a rule has one number", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = 'skillflow 1.0\ncontext {\n    invariant "The draft never skips the check step."\n    invariant "The report stays short."\n}\nstep ask by=llm {\n    input report\n}\ndecide outer "Which?" by=llm {\n    when nested {\n        decide inner "And?" by=llm {\n            when p {\n                step one by=llm\n                step check by=llm {\n                    output report "the report"\n                }\n            }\n            when q {\n                step two by=llm\n                step three by=llm\n            }\n        }\n    }\n    when plain {\n        step four by=llm "Read the report again."\n    }\n}\nstep last by=llm {\n    input report\n}\n';
    const page = await open(flow, "vs-panels");
    await page.size(1280, 900);
    await page.eval(`(${CARD("outer")}.click(), document.querySelector('.panel .ocs .oc-go').focus(), true)`);
    assert.deepEqual(await page.eval("[[...document.querySelectorAll('.elabel.lit')].map((l) => l.textContent), [...document.querySelectorAll('svg.edges .e.lit')].map((e) => e.getAttribute('data-c'))]"), [["nested"], [await page.eval("[...document.querySelectorAll('svg.edges .e.branch:not([data-after])')].map((e) => e.getAttribute('data-c')).find((lanes) => lanes.endsWith('=nested'))")]]);
    await page.eval(`([...${CARD("last")} && (${CARD("last")}.click(), document.querySelectorAll('.panel .chip'))].find((chip) => chip.textContent === 'report').click(), true)`);
    assert.deepEqual(await page.eval("[...document.querySelectorAll('.panel .trace li')].map((row) => [row.querySelector('.trole').textContent, row.querySelector('.lnk').textContent])"), [["input", "ask"], ["output", "check"], ["named", "four"], ["input", "last"]]);
    await page.reload();
    assert.deepEqual(await page.eval(`[0, 1].map((i) => { const number = document.querySelectorAll('.panel .item .rn')[i], text = number.closest('.item').querySelector('.t').textContent; number.closest('.item').click();
      const title = document.querySelector('.phead h2').textContent, highlight = document.querySelector('.hl span').textContent.split(' · ')[0]; document.querySelector('.phead [aria-label="Back"]').click(); return [number.textContent, text, title, highlight]; })`), [["1", "The draft never skips the check step.", "Invariant 1", "invariant 1"], ["2", "The report stays short.", "Invariant 2", "invariant 2"]]);
  });

  test("Overview: five unclear notes are open, six are closed; on a phone the buttons to the next stops stay at the bottom while the panel scrolls", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const question = (_, i) => "// ? place " + (i + 1) + " (SKILL.md:1)\n", unclear = (count) => ["skillflow 1.0\n", ...Array.from({length: count}, question), "step a by=llm\n"].join("");
    for (const [count, isOpen] of [[5, true], [6, false]]) {
      const page = await open(unclear(count), `vs-unclear-${count}`);
      assert.deepEqual(await page.eval("(() => { const part = [...document.querySelectorAll('.panel details.sec')].find((d) => /^Unclear/.test(d.textContent)); return [part.querySelectorAll('li').length, part.open]; })()"), [count, isOpen]);
    }
    const page = await open(ROUTE_FLOW, "vs-foot");
    await page.phone(390, 844);
    await page.eval(`(document.querySelectorAll('.rstop')[1].click(), ${FRAMES})`);
    const FOOT = "[...document.querySelectorAll('.snav .btn')].map((b) => { const r = b.getBoundingClientRect(); return [b.getAttribute('aria-label').split(' stop')[0], r.height >= 40 && r.top > innerHeight * 0.85 && r.bottom <= innerHeight]; })";
    for (const place of [0, 1000]) assert.deepEqual(await page.eval(`(() => { const body = document.querySelector('.pbody'); body.style.maxHeight = '80px'; body.scrollTop = ${place}; return body.scrollHeight > 100 && body.scrollTop > 0 === ${place > 0} && ${FOOT}; })()`), [["Previous", true], ["Next", true]], `scrolled to ${place}`);
  });

  test("review: a comment in edit outlives a change and its own deletion in another tab; Resolve goes to the other tab", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const file = url(render(tmp, EXAMPLE, "vs-tabs")), first = await (await fresh()).open(file), second = await chrome.open(file);
    const ROW_TOOL = (words, tool) => `([...document.querySelectorAll('.panel .cmt')].find((row) => row.textContent.includes(${JSON.stringify(words)})).querySelector('[aria-label="${tool} this comment"]').click(), true)`;
    const REVIEW = "window.skillflow.review()";
    await first.eval(COMMENT_NODE("draft", "the first words"));
    await second.until(`${REVIEW}.includes('the first words')`);
    await first.eval(ROW_TOOL("the first words", "Edit"));
    await first.eval("(document.querySelector('.panel .cmt.editing textarea').value = 'better words', document.querySelector('.panel .cmt.editing textarea').setSelectionRange(6, 6), true)");
    await second.eval(COMMENT_NODE("publish", "from the second tab"));
    await first.until(`${REVIEW}.includes('from the second tab')`);
    await sleep(200);
    const EDITED = "(() => { const field = document.querySelector('.panel .cmt.editing textarea'); return field && [field.value, field.selectionStart, document.activeElement === field]; })()";
    assert.deepEqual(await first.eval(EDITED), ["better words", 6, true], "a change in another tab");
    await second.eval(`(${CLICK("vt-graph")}, ${CARD("draft")}.click(), ${ROW_TOOL("the first words", "Delete")})`);
    await first.until(`!${REVIEW}.includes('the first words')`);
    await sleep(200);
    assert.deepEqual(await first.eval(EDITED), ["better words", 6, true], "its deletion in another tab");
    await first.eval("([...document.querySelectorAll('.panel .cmt.editing .btn')].find((b) => b.textContent === 'Save').click(), true)");
    assert.ok((await first.eval(REVIEW)).includes("better words"), "Save brings the comment back");
    await second.until(`${REVIEW}.includes('better words')`);
    await first.eval(ROW_TOOL("better words", "Resolve"));
    await second.until(`!${REVIEW}.includes('better words')`);
    await first.eval("(document.querySelector('.toast .tbtn').click(), true)");
    await second.until(`${REVIEW}.includes('better words')`);
  });

  test("review: Alt with a digit toggles an intent from an intent button, whatever the key types; a sent comment leaves an empty field; the tools of a long row stay in its corner", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await open(EXAMPLE, "vs-composer");
    await page.size(1200, 900);
    await page.eval(`(${CARD("draft")}.click(), document.querySelector('.pfoot textarea').focus(), true)`);
    const CHIPS = "[...document.querySelectorAll('.pfoot .ichip[aria-pressed=true]')].map((chip) => chip.textContent)";
    const DIGIT = (digit, typed) => `(document.querySelectorAll('.pfoot .ichip')[4].focus(), ${KEY("document.activeElement", typed, `, code: 'Digit${digit}', altKey: true`)}, ${CHIPS})`;
    assert.deepEqual(await page.eval(DIGIT(1, "¡")), ["Wrong"]);
    assert.deepEqual(await page.eval(DIGIT(5, "∞")), ["Wrong", "Remove"]);
    assert.deepEqual(await page.eval(DIGIT(1, "¡")), ["Remove"]);
    for (const digit of [1, 2, 3, 4]) await page.eval(DIGIT(digit, "x"));
    await page.eval("(document.querySelector('.pfoot textarea').value = 'sent', [...document.querySelectorAll('.pfoot .btn')].find((b) => b.textContent === 'Add comment').click(), true)");
    assert.deepEqual(await page.eval(`[document.querySelectorAll('.panel .cmt').length, document.querySelector('.pfoot textarea').value, ${CHIPS}]`), [1, "", []]);
    const tools = await page.eval("(() => { const row = document.querySelector('.panel .cmt'), box = row.getBoundingClientRect(), corner = row.querySelector('.ctools').getBoundingClientRect(), meta = row.querySelector('.cacts').getBoundingClientRect(); return {wraps: meta.height > 30, top: corner.top - box.top < 12, right: box.right - corner.right < 2, above: corner.bottom <= meta.bottom}; })()");
    assert.deepEqual(tools, {wraps: true, top: true, right: true, above: true});
  });

  test("review: a dialog that cannot clear the storage closes and says so; an unsent comment waits while the sandbox shows another text", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const file = render(tmp, EXAMPLE, "vs-storage"), page = await (await fresh()).open(url(file));
    await page.eval(COMMENT_NODE("draft", "mine"));
    const envelope = JSON.parse(block(await page.eval("window.skillflow.saved()")).replace(/\\u003c/g, "<"));
    const other = path.join(tmp, "vs-storage-other.html");
    fs.writeFileSync(other, withBlock(fs.readFileSync(file, "utf8"), JSON.stringify({...envelope, copy: "other", comments: []})));
    await page.go(url(other));
    assert.deepEqual(await page.eval(`(() => { for (const name of ['setItem', 'removeItem']) Storage.prototype[name] = () => { throw new DOMException('blocked', 'SecurityError'); };
      const dialog = document.querySelector('.rvdlg'), before = dialog.open; [...dialog.querySelectorAll('.btn')].find((b) => b.textContent === 'Remove from this browser').click();
      return [before, dialog.open, document.querySelector('.toast').textContent.startsWith('Removed 1 comment'), !!document.querySelector('.notice')]; })()`), [true, false, true, false]);
    const sandbox = await open(EXAMPLE, "vs-draft");
    await sandbox.eval(`(${CLICK("vt-source")}, ${MODE("edit")})`);
    await sandbox.until(DRAWN);
    const drawn = async (text) => { const {renders} = await sandbox.eval(EDITOR); await sandbox.eval(TYPE(text)); await sandbox.until(`Number(document.documentElement.dataset.renders) > ${renders}`); };
    await sandbox.eval(`(${CLICK("vt-graph")}, ${CARD("draft")}.click(), document.querySelector('.pfoot textarea').value = 'not sent yet', true)`);
    await drawn(EXAMPLE + "// one\n");
    assert.equal(await sandbox.eval("document.querySelectorAll('.pfoot textarea').length"), 0, "no field on another text");
    await drawn(EXAMPLE + "// two\n");
    await drawn(EXAMPLE);
    assert.equal(await sandbox.eval("document.querySelector('.pfoot textarea').value"), "not sent yet");
  });
});
