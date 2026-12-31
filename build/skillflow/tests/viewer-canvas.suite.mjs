import assert from "node:assert/strict";
import fs from "node:fs";
import {COMMENT_NODE, DRAWN, editor, EXAMPLE, fresh, inChrome, PICK, render, ROUTE_FLOW, sleep, test, tmp, unavailable, url} from "./browser.mjs";

const steps = (count, prefix = "s") => Array.from({length: count}, (_, index) => `step ${prefix}${index} by=llm\n`).join("");
const FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
const NODE = (name) => `[...document.querySelectorAll('.stage .node')].find((node) => (node.querySelector('.nm') || {}).textContent === ${JSON.stringify(name)})`;
const MIDDLE = (element) => `(() => { const box = (${element}).getBoundingClientRect(); return [box.left + box.width / 2, box.top + box.height / 2]; })()`;
const SCROLL = "[document.querySelector('.viewport').scrollLeft, document.querySelector('.viewport').scrollTop].map(Math.round)";
const SCALE = "Number(/scale\\(([\\d.]+)\\)/.exec(document.querySelector('.canvas').style.transform)[1])";
const TITLE = "document.querySelector('.phead h2').textContent";
const FOCUS = "(document.activeElement.querySelector('.nm') || document.activeElement).textContent";
const KEY = (target, type, key) => `(${target}.dispatchEvent(new KeyboardEvent('${type}', {key: ${JSON.stringify(key)}, bubbles: true, cancelable: true})), true)`;
const PRESS_IN_VIEW = (key, times = 1) => `(() => { for (let i = 0; i < ${times}; i++) ${KEY("document.querySelector('.viewport')", "keydown", key)}; return ${SCALE}; })()`;
const PROBLEMS = "(() => { const found = window.skillflow.check(); return Object.keys(found).filter((name) => name !== 'size' && found[name].length); })()";
const SPACE = [" ", "Space", 32];
const opened = async (flow, name, [width, height], address = "") => { const page = await (await fresh()).open(url(render(tmp, flow, name)) + address); await page.size(width, height); return page; };
const near = (got, want, px, what) => assert.ok(Math.abs(got - want) <= px, `${what}: ${got} is not within ${px} of ${want}`);

inChrome("the canvas, its input and the scenario on it", () => {
  test("a mouse on the canvas: 3 px is a click, a drag from a button is none of the canvas, and the click that ends a pan leaves the open card open", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-mouse", [900, 500]);
    const drag = async ([x, y], dx, dy) => { await page.mouse("mousePressed", x, y); for (const part of [0.2, 0.6, 1]) await page.mouse("mouseMoved", x + dx * part, y + dy * part); await page.mouse("mouseReleased", x + dx, y + dy); };
    const name = await page.eval("document.querySelector('.node.k-step .nm').textContent"), start = await page.eval(SCROLL);
    await drag(await page.eval(MIDDLE(NODE(name))), 0, 3);
    assert.deepEqual([await page.eval(TITLE), await page.eval(SCROLL)], [name, start], "a press that moves 3 px");
    await page.eval(FRAMES);
    const before = await page.eval(SCROLL);
    await drag(await page.eval(MIDDLE(NODE(name))), 0, -120);
    assert.deepEqual([await page.eval(TITLE), (await page.eval(SCROLL))[1] - before[1]], [name, 120], "a pan");
    const panned = await page.eval(SCROLL);
    await drag(await page.eval(MIDDLE("[...document.querySelectorAll('.gtoggle')].find((button) => button.getBoundingClientRect().top > 100)")), 0, -60);
    assert.deepEqual(await page.eval(SCROLL), panned, "a drag from a button");
  });

  test("a drag over the text of a phase note pans and starts no selection", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened('skillflow 1.0\nphase p "The words of the phase say what it does, and they fill more than one line of the note that shows them. The second sentence is as long as the first one, to be sure of that." {\n' + steps(12) + "}\n", "vc-select", [900, 500]);
    await page.eval("(window.__selected = 0, document.addEventListener('selectionchange', () => { window.__selected = Math.max(window.__selected, String(getSelection()).length); }), true)");
    const [x, y] = await page.eval("(() => { const words = document.createRange(); words.selectNodeContents(document.querySelector('.gdesc')); const line = [...words.getClientRects()][0]; return [line.left + 100, line.bottom + 2]; })()");
    await page.mouse("mousePressed", x, y);
    for (const [dx, dy] of [[0, -2], [0, -3], [-60, -40], [-120, -80]]) await page.mouse("mouseMoved", x + dx, y + dy);
    await page.mouse("mouseReleased", x - 120, y - 80);
    assert.deepEqual([await page.eval("window.__selected"), await page.eval(SCROLL)], [0, [0, 80]]);
  });

  test("Space: a press acts once, on release, and scrolls nothing; a hold with a drag pans, keeps the focus and presses nothing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-space", [900, 500]);
    const first = await page.eval("document.querySelector('.node.k-step .nm').textContent"), emptyCanvas = [30, 350];
    await page.eval(`(${NODE(first)}.focus({preventScroll: true}), true)`);
    const title = await page.eval(TITLE);
    const top = await page.eval(SCROLL);
    await page.press(" ");
    await page.eval(FRAMES);
    assert.deepEqual(await page.eval(SCROLL), top, "a card");
    await page.eval(`(document.querySelector('.viewport').click(), ${NODE(first)}.focus({preventScroll: true}), true)`);
    await page.eval(KEY("document.activeElement", "keydown", " "));
    assert.equal(await page.eval(TITLE), title, "Space is down");
    await page.eval(KEY("document.activeElement", "keyup", " "));
    assert.equal(await page.eval(TITLE), first, "Space is up");
    await page.eval("(window.__clicks = 0, document.querySelector('.ginfo').addEventListener('click', () => { window.__clicks++; }), document.querySelector('.ginfo').focus({preventScroll: true}), true)");
    const place = await page.eval(SCROLL);
    await page.key(...SPACE);
    await page.eval(FRAMES);
    assert.deepEqual([await page.eval("window.__clicks"), await page.eval(SCROLL)], [1, place], "a button on the canvas");
    await page.eval(`(${NODE(first)}.focus({preventScroll: true}), true)`);
    const before = await page.eval(SCROLL), shown = await page.eval(TITLE), [x, y] = emptyCanvas;
    await page.eval(KEY("document.activeElement", "keydown", " "));
    await page.mouse("mousePressed", x, y);
    for (const dy of [20, 60, 100]) await page.mouse("mouseMoved", x, y - dy);
    await page.mouse("mouseReleased", x, y - 100);
    await page.eval(KEY("document.activeElement", "keyup", " "));
    assert.deepEqual([(await page.eval(SCROLL))[1] - before[1], await page.eval(FOCUS), await page.eval(TITLE)], [100, first, shown]);
  });

  test("zoom: a wheel step of 100 is about a quarter and a small one is fine; four presses of + double the scale, about 13 go from the smallest to the largest, and the zoom button takes the same step", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-zoom", [900, 500]);
    const WHEEL = (delta) => `(() => { const before = ${SCALE}; document.querySelector('.viewport').dispatchEvent(new WheelEvent('wheel', {deltaY: ${delta}, ctrlKey: true, bubbles: true, cancelable: true, clientX: 300, clientY: 300})); return ${SCALE} / before; })()`;
    await page.eval(PRESS_IN_VIEW("-", 30));
    near(await page.eval(WHEEL(-100)), 1.25, 0.05, "a wheel step");
    near(await page.eval(WHEEL(-2)), 1, 0.01, "a small delta of a trackpad");
    const smallest = await page.eval(PRESS_IN_VIEW("-", 30));
    near(await page.eval(PRESS_IN_VIEW("+", 4)) / smallest, 2, 0.1, "four presses");
    assert.ok(await page.eval(PRESS_IN_VIEW("+", 8)) < await page.eval(PRESS_IN_VIEW("+", 1)), "12 presses do not reach the largest scale");
    assert.equal(await page.eval(PRESS_IN_VIEW("+", 1)), 2);
    const button = await page.eval(`(() => { ${PRESS_IN_VIEW("-", 1)}; const before = ${SCALE}; document.querySelector('.zoombar [aria-label="Zoom out"]').click(); return before / ${SCALE}; })()`);
    near(button, await page.eval(`(() => { const before = ${SCALE}; return before / ${PRESS_IN_VIEW("-", 1)}; })()`), 0.001, "the button");
  });

  test("a zoom by a click without a press, as a screen reader makes it, stays when the view changes its size", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-click-zoom", [900, 500]);
    const zoomed = await page.eval(`(document.querySelector('.zoombar [aria-label="Zoom out"]').click(), ${SCALE})`);
    await page.resizeAndKeepWhatThePageBuilt(860, 500);
    await page.eval(FRAMES);
    assert.equal(await page.eval(SCALE), zoomed);
  });

  test("a graph zoomed out: a name stays readable until it would leave its card, the edges meet the cards, and a note shows the lines that fit", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const words = "The words of the phase say what it does, and they fill more lines than the note can show. ".repeat(3);
    const page = await opened(`skillflow 1.0\nstep bare by=llm\nstep before by=llm "Words that a far zoom hides, on the card of the step, and more of them, to fill three lines of the card."\nphase p "${words}" {\n${steps(3)}}\n`, "vc-far", [1000, 700]);
    const SEEN = `(() => { const scale = ${SCALE}, gdesc = document.querySelector('.gdesc'), sheet = document.querySelector('.gsheet');
      const line = parseFloat(getComputedStyle(gdesc).lineHeight), room = sheet.clientHeight - parseFloat(getComputedStyle(sheet).paddingTop) - parseFloat(getComputedStyle(sheet).paddingBottom);
      return {scale, level: document.querySelector('.canvas').dataset.lod, text: parseFloat(getComputedStyle(document.querySelector('.nm')).fontSize) * scale, prose: getComputedStyle(document.querySelector('.nb')).display,
        outside: [...document.querySelectorAll('.nm')].filter((name) => { const text = name.getBoundingClientRect(), box = name.closest('.node').getBoundingClientRect(); return getComputedStyle(name).visibility === 'visible' && !(text.top >= box.top && text.bottom <= box.bottom && text.left >= box.left && text.right <= box.right); }).map((name) => name.textContent), heights: [...document.querySelectorAll('.node')].map((node) => node.offsetHeight).join(), problems: ${PROBLEMS}.filter((name) => name !== 'textClipped'), free: (room - gdesc.offsetHeight) / line, cut: Math.abs(gdesc.offsetHeight / line - Math.round(gdesc.offsetHeight / line))}; })()`;
    const levels = {}, near11 = [];
    for (const size of [null, 20]) {
      if (size) await page.fontSize(size);
      const full = await page.eval(SEEN);
      for (let press = 0; press < 12; press++) {
        await page.eval(PRESS_IN_VIEW("-"));
        const seen = await page.eval(SEEN);
        assert.deepEqual([seen.heights, seen.problems], [full.heights, []], `at ${seen.scale}`);
        (levels[seen.level] ??= []).push(seen);
        if (seen.level === "name") assert.ok(seen.cut < 0.05 && seen.free < 1, `the note has room for ${seen.free} more lines and shows ${seen.cut} of its last one at ${seen.scale}`);
        if (seen.level !== "full") assert.equal(seen.prose, "none");
        if (!size && seen.level !== "full" && seen.scale > 0.26) near11.push(seen.text);
        assert.deepEqual(seen.outside, [], `the names inside their cards at ${seen.scale}`);
      }
    }
    assert.ok(near11.length >= 3 && levels.name.length && levels.phase.length);
    for (const text of near11) near(text, 11, 0.1, "the size of the text on the screen");
  });

  test("the canvas paints phases, edges, labels and cards in this order, and Tab goes through the cards as the flow does", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = 'skillflow 1.0\nstep one by=llm\nphase p {\n decide two "Q?" by=llm {\n when a {\n step three by=llm\n }\n when b {\n step four by=llm\n end "stop"\n }\n }\n step five by=llm\n}\nstep six by=llm\n';
    const page = await opened(flow, "vc-order", [1300, 1000]);
    const got = await page.eval(`(() => { const top = (x, y) => { const seen = document.elementFromPoint(x, y); return ['group', 'e', 'elabel', 'node'].find((name) => seen.closest('.' + name)) ; };
      const svg = document.querySelector('.stage svg.edges'); svg.style.pointerEvents = 'stroke'; document.querySelectorAll('.elabel').forEach((each) => { each.style.pointerEvents = 'auto'; });
      const label = [...document.querySelectorAll('.elabel')].find((each) => each.textContent === 'a').getBoundingClientRect(), x = label.left + label.width / 2, card = ${NODE("one")};
      const out = {overAPhase: top(x, label.bottom + 2), overAnEdge: top(x, label.top + label.height / 2)}, box = document.querySelector('.canvas').getBoundingClientRect();
      card.style.left = (x - box.left - 100) + 'px'; card.style.top = (label.top - box.top - 10) + 'px';
      out.overALabel = top(x, label.top + label.height / 2); return out; })()`);
    assert.deepEqual(got, {overAPhase: "e", overAnEdge: "elabel", overALabel: "node"});
    await page.eval(`(${NODE("one")}.focus(), true)`);
    const visited = [await page.eval(FOCUS)];
    for (let i = 0; i < 6; i++) { await page.press("Tab"); visited.push(await page.eval(FOCUS)); }
    assert.deepEqual(visited, ["one", "two", "three", "four", "End", "five", "six"]);
  });

  test("a wide phase has its title over its note; the self-check reads the corners of an edge, not its arcs, and reports an end inside a phase", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const lanes = ["a", "b", "c", "d"].map((name) => `when ${name} {\n step ${name}1 by=llm\n }\n`).join("");
    const page = await opened(`skillflow 1.0\nphase p "What the phase does." {\n decide d "Q?" by=llm {\n ${lanes} when e {\n end "stop"\n }\n }\n}\n`, "vc-title", [1400, 900]);
    const [title, note, phase] = await page.eval("[document.querySelector('.gtoggle').firstElementChild, document.querySelector('.gnote'), document.querySelector('.group')].map((each) => each.getBoundingClientRect().left / " + SCALE + ")");
    near(title, note, 1, "the left edge of the title");
    assert.ok(note - phase > 200, "the note is far from the left edge of the phase");
    const edges = await page.eval("[...document.querySelectorAll('path.e')].map((path) => [path.getAttribute('data-pts').split(/[ML]/).filter(Boolean).map((point) => point.trim().split(' ').map(Number)), path.getAttribute('d')])");
    assert.ok(edges.some(([, drawn]) => drawn.includes("Q")));
    for (const [points] of edges) assert.ok(points.every(([x, y], index) => !index || x === points[index - 1][0] || y === points[index - 1][1]), `each part is straight: ${points.join(" ")}`);
    assert.deepEqual(await page.eval(PROBLEMS), []);
    assert.deepEqual(await page.eval(`(document.querySelector('.group').style.width = '4000px', ${PROBLEMS})`), ["endInFrame"]);
  });

  test("comment badges stand past the corner of a card and change no measure; a folded phase counts the comments and the cards that it hides", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened('skillflow 1.0\nstep a by=llm {\n output report "The report."\n}\nphase p {\n step b by=llm {\n input report\n }\n step c by=llm {\n input report\n }\n}\n', "vc-badges", [1200, 900]);
    const HEIGHTS = "[...document.querySelectorAll('.node')].map((node) => node.offsetHeight).join()", heights = await page.eval(HEIGHTS);
    await page.eval(COMMENT_NODE("b", "on b"));
    await page.eval(COMMENT_NODE("c", "on c"));
    const BADGES = "[...document.querySelectorAll('.cbadge')].map((badge) => badge.textContent)";
    assert.deepEqual([await page.eval(BADGES), await page.eval(HEIGHTS), await page.eval(PROBLEMS)], [["1", "1"], heights, []]);
    const seen = await page.eval(`(() => { const badge = document.querySelector('.cbadge'), box = badge.getBoundingClientRect(), card = ${NODE("b")}.getBoundingClientRect(); badge.style.pointerEvents = 'auto';
      return [box.top < card.top && box.right > card.right, document.elementFromPoint(card.right + 2, card.top - 2) === badge]; })()`);
    assert.deepEqual(seen, [true, true], "the part outside the card shows");
    await page.eval("(document.querySelector('button[aria-label=\"Collapse phase p\"]').click(), true)");
    assert.deepEqual(await page.eval(BADGES), ["2"]);
    await page.eval("(document.querySelector('.phead .icon-btn') && document.querySelector('.viewport').click(), document.querySelector('[data-hl=\"data:report\"]').click(), true)");
    assert.equal(await page.eval("document.querySelector('.hl > span').textContent"), "data report · 1 output · 2 input");
  });

  test("a branch that opens has no card of its own: the focus goes to its first card", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened('skillflow 1.0\ndecide d "Q?" by=llm {\n when go {\n step work by=llm\n step more by=llm\n }\n when b "nothing"\n}\n', "vc-branch", [1000, 800]);
    await page.eval("(document.querySelector('.depth .opt').click(), document.querySelector('.node.k-fold').focus(), true)");
    await page.press("Enter");
    assert.equal(await page.eval(FOCUS), "work");
  });

  test("the minimap of a tall flow stays at most 140 px high and at least 40 px wide, and a click in it goes to that place", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(`skillflow 1.0\n${steps(60)}`, "vc-mini", [1000, 700]);
    const size = await page.eval("(() => { const box = document.querySelector('.minimap svg').getBoundingClientRect(); return [box.width, box.height]; })()");
    assert.deepEqual(size, [40, 140]);
    for (const index of [30, 50]) {
      const [x, y] = await page.eval(MIDDLE(`document.querySelectorAll('.minimap .mm-n')[${index}]`));
      await page.mouse("mousePressed", x, y);
      await page.mouse("mouseReleased", x, y);
      const [, middle] = await page.eval(MIDDLE(`document.querySelectorAll('.stage .node')[${index}]`)), [, view] = await page.eval(MIDDLE("document.querySelector('.viewport')"));
      near(middle, view, 60, `the card ${index} is in the middle of the view`);
    }
  });

  const PAGES = (pdf) => (pdf.match(/\/Type\s*\/Page\b/g) || []).length;
  test("print: a very long graph stays on one page of 200 inches; a browser that ignores the page size splits it", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened("skillflow 1.0\n" + steps(260), "vc-print", [1000, 700]);
    assert.ok((await page.eval("window.skillflow.check().size"))[1] > 200 * 96);
    const pdf = (await page.pdf()).toString("latin1"), box = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf).slice(1).map(Number);
    assert.equal(PAGES(pdf), 1);
    assert.ok(box[1] <= 200 * 72 && box[1] > 180 * 72, "the page is " + box[1] + " points high");
    await page.eval("(addEventListener('beforeprint', () => { for (const style of document.querySelectorAll('head style')) if (style.textContent.startsWith('@page')) style.textContent = ''; }), true)");
    assert.ok(PAGES((await page.pdf()).toString("latin1")) > 1);
  });

  test("print: the scale of the print stays through a resize, until the print ends", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-print-resize", [900, 500]);
    const LOOK = "document.querySelector('.canvas').style.transform", screen = await page.eval(LOOK);
    const print = await page.eval("(window.dispatchEvent(new Event('beforeprint')), " + LOOK + ")");
    await page.resizeAndKeepWhatThePageBuilt(1300, 900);
    await page.eval(FRAMES);
    assert.deepEqual([print, await page.eval(LOOK)], ["scale(1)", "scale(1)"]);
    await page.resizeAndKeepWhatThePageBuilt(900, 500);
    await page.eval(FRAMES);
    assert.equal(await page.eval("(window.dispatchEvent(new Event('afterprint')), " + LOOK + ")"), screen);
  });

  test("a phone: one finger scrolls the canvas, two fingers that move together do not; a picked stop keeps its place when the canvas changes its size", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await (await fresh()).open(url(render(tmp, ROUTE_FLOW, "vc-phone")));
    await page.phone(390, 844);
    const swipe = async (columns) => {
      const from = await page.eval(SCROLL);
      await page.touch("touchStart", columns.map((x) => [x, 480]));
      for (const y of [460, 430, 400, 370, 340]) await page.touch("touchMove", columns.map((x) => [x, y]));
      await page.touch("touchEnd", []);
      await page.eval(FRAMES);
      return (await page.eval(SCROLL))[1] - from[1];
    };
    assert.ok(await swipe([195]) > 60, "one finger");
    const prevented = await page.eval("(window.__prevented = [], document.querySelector('.stage').addEventListener('touchmove', (event) => window.__prevented.push([event.touches.length, event.defaultPrevented])), true)");
    await swipe([150, 240]);
    const moves = await page.eval("window.__prevented");
    assert.ok(prevented && moves.length > 0 && moves.every(([fingers, stopped]) => fingers === 2 && stopped), JSON.stringify(moves));
    await page.reload();
    await page.eval("document.querySelectorAll('.stops button')[2].click()");
    await sleep(1100);
    const place = await page.eval(SCROLL);
    await page.eval("(document.querySelector('.viewport').style.bottom = '200px', " + FRAMES + ")");
    assert.ok(place[1] > 100);
    assert.deepEqual(await page.eval(SCROLL), place);
  });

  test("the route: a stop that fits stands below the toolbar, a long one starts just under it, and the picked stop is current at once and all the way", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened("skillflow 1.0\n" + steps(4, "a") + "phase long {\n" + steps(14, "b") + "}\n" + steps(3, "c") + "phase last {\n" + steps(2, "d") + "}\n", "vc-route", [1000, 700]);
    const names = await page.eval("window.skillflow.route().map((stop) => stop.name)");
    const pick = async (name) => {
      const index = names.indexOf(name);
      const seen = await page.eval("(async () => { const now = () => [...document.querySelectorAll('.stops button')].findIndex((stop) => stop.hasAttribute('aria-current')); document.querySelectorAll('.stops button')[" + index + "].click(); const out = [now()], view = document.querySelector('.viewport'); let place = -1, still = 0; while (still < 15) { await new Promise(requestAnimationFrame); out.push(now()); still = view.scrollTop === place ? still + 1 : 0; place = view.scrollTop; } return [...new Set(out)]; })()");
      assert.deepEqual(seen, [index], "the current stop on the way to " + name);
      return page.eval("(() => { const box = window.skillflow.route()[" + index + "].box, scale = " + SCALE + ", top = document.querySelector('.canvas').getBoundingClientRect().top, bar = document.querySelector('.gtop').getBoundingClientRect(), view = document.querySelector('.viewport').getBoundingClientRect(); return {gap: top + box.y * scale - bar.bottom, below: view.bottom - top - box.d * scale}; })()");
    };
    const long = await pick("long");
    assert.ok(long.gap >= 0 && long.gap < 30 && long.below < 0, JSON.stringify(long));
    const last = await pick("last");
    assert.ok(last.gap > 0 && last.below > 0, JSON.stringify(last));
  });

  test("a hidden panel comes back for a card, and stays hidden beside the editor", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: address, close} = await editor("vc-edit");
    try {
      const page = await (await fresh()).open(address, DRAWN);
      await page.size(1440, 900);
      const HIDDEN = "document.querySelector('.vgraph').classList.contains('nopanel')", CARD = "([...document.querySelectorAll('.stage .node')].find((node) => (node.querySelector('.nm') || {}).textContent === 'draft').click(), " + HIDDEN + ")";
      assert.deepEqual([await page.eval(HIDDEN), await page.eval(CARD)], [true, true], "beside the editor");
      await page.eval(PICK("Graph"));
      assert.equal(await page.eval(CARD), false, "the graph alone");
    } finally { await close(); }
  });

  test("the shortcut card: a key only lights its chips, Escape closes the card alone, Tab stays with the browser, an arrow scrolls a low card, and a held Space presses nothing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(EXAMPLE, "vc-keys", [1000, 320]);
    const OPEN = "document.querySelector('#sf-keys').matches(':popover-open')", CARD = "document.querySelector('#sf-keys')";
    await page.eval("(" + NODE("draft") + ".click(), document.querySelector('.viewport').focus(), true)");
    const [title, scale] = [await page.eval(TITLE), await page.eval(SCALE)];
    await page.press("?");
    assert.equal(await page.eval(OPEN), true);
    await page.until(CARD + " === document.activeElement");
    assert.equal(await page.eval(PRESS_IN_VIEW("-")), scale, "a zoom key");
    assert.equal(await page.eval("document.querySelectorAll('#sf-keys kbd.lit').length > 0"), true);
    await page.press("ArrowDown");
    await page.until(CARD + ".scrollTop > 0");
    assert.equal(await page.eval("(() => { const event = new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}); document.querySelector('#sf-keys').dispatchEvent(event); return event.defaultPrevented; })()"), false);
    await page.press("Escape");
    assert.deepEqual([await page.eval(OPEN), await page.eval(TITLE)], [false, title]);
    await page.eval("(document.querySelector('.viewport').click(), " + NODE("draft") + ".focus(), true)");
    const overview = await page.eval(TITLE);
    await page.eval(KEY("document.activeElement", "keydown", " "));
    await page.press("?");
    await page.eval(FRAMES);
    await page.press("Escape");
    await page.eval(KEY(NODE("draft"), "keyup", " "));
    assert.deepEqual([overview === title, await page.eval(OPEN), await page.eval(TITLE)], [false, false, overview]);
  });

  const RUNS = 'skillflow 1.0\ndecide early "Stop?" by=llm {\n when go {\n step work by=llm\n }\n when stop {\n end "stopped"\n }\n}\ndecide side "Which side?" by=llm {\n when left {\n step on-left by=llm\n }\n when right {\n step on-right by=llm\n }\n}\nphase outer {\n phase inner {\n step deep by=llm\n }\n}\n';
  const ROUTE_TEXT = "document.querySelector('.scroute').textContent";
  test("a scenario: a card off the run offers the run through it, with the answers that change in run order, and no pick fills the history", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(RUNS, "vc-scenario", [1200, 900], "#scenario=early=stop,side=left");
    const history = await page.eval("history.length");
    await page.eval("(" + NODE("on-right") + ".click(), true)");
    assert.match(await page.eval(ROUTE_TEXT), /It takes: early → go, side → right\./);
    await page.eval("(document.querySelector('.scroute .btn').click(), true)");
    assert.match(await page.eval(ROUTE_TEXT), /^Step \d+ of this run\.$/);
    assert.deepEqual([await page.eval("history.length"), /side=right/.test(await page.eval("location.hash"))], [history, true]);
  });

  test("a scenario: a phase inside a phase keeps its line, and the outer one is the header of its group", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(RUNS, "vc-scenario-phases", [1200, 900], "#scenario");
    assert.deepEqual(await page.eval("[[...document.querySelectorAll('.sc-ph')].map((line) => line.textContent), [...document.querySelectorAll('.scg-n')].map((name) => name.textContent).includes('outer')]"), [["inner"], true]);
  });

  test("a scenario of many steps: the strip shows the current step, also when the panel opens on it", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened("skillflow 1.0\n" + steps(90), "vc-strip", [1200, 900], "#scenario");
    const SHOWN = "(() => { const strip = document.querySelector('.rs-strip'), box = strip.getBoundingClientRect(), step = strip.querySelector('[aria-current]').getBoundingClientRect(); return [strip.scrollWidth > strip.clientWidth, step.left >= box.left && step.right <= box.right, document.querySelector('.rs-pos').textContent]; })()";
    await page.eval("([...document.querySelectorAll('.rs-seg')][70].click(), " + FRAMES + ")");
    assert.deepEqual(await page.eval(SHOWN), [true, true, "71 / 90"]);
    await page.eval("(document.querySelector('.scnbtn').click(), document.querySelector('.scnbtn').click(), " + FRAMES + ")");
    assert.deepEqual(await page.eval(SHOWN), [true, true, "71 / 90"]);
  });

  test("a second viewer in the page leaves no listener, observer or part of the first one, and saves the page as it was rendered", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const file = render(tmp, EXAMPLE, "vc-second"), html = fs.readFileSync(file, "utf8");
    const COUNTER = "<script>window.__live = {listeners: 0, observers: 0}; const add = EventTarget.prototype.addEventListener; EventTarget.prototype.addEventListener = function (type, fn, options) { if (this === window || this === document) { const signal = options && options.signal; if (!signal || !signal.aborted) { window.__live.listeners++; if (signal) add.call(signal, 'abort', () => window.__live.listeners--); } } return add.call(this, type, fn, options); }; const Observer = ResizeObserver; window.ResizeObserver = class extends Observer { constructor(fn) { super(fn); window.__live.observers++; } disconnect() { window.__live.observers--; super.disconnect(); } };</script>";
    fs.writeFileSync(file, html.replace("<head>", () => "<head>" + COUNTER));
    const page = await (await fresh()).open(url(file));
    await page.size(1200, 900);
    const LIVE = "({...window.__live, parts: document.body.children.length, styles: document.querySelectorAll('head style').length})", live = await page.eval(LIVE), SAVED = "window.skillflow.saved().replace(/(id=\"sf-comments\">)[^<]*/, '$1')", saved = await page.eval(SAVED);
    assert.ok(live.listeners > 5 && live.observers > 0);
    await page.eval("(window.skillflow.boot(JSON.parse(document.getElementById('flow-model').textContent)), true)");
    assert.deepEqual([await page.eval(LIVE), await page.eval(SAVED) === saved], [live, true]);
  });

  test("a label that a hover in the panel lights goes dark when the panel shows something else", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await opened(RUNS, "vc-lit", [1200, 900]);
    const LIT = "document.querySelectorAll('.stage .lit').length";
    await page.eval("(" + NODE("side") + ".click(), true)");
    const [x, y] = await page.eval(MIDDLE("[...document.querySelectorAll('.panel *')].find((each) => each.children.length === 0 && each.textContent === 'right')"));
    await page.mouse("mouseMoved", x, y);
    await page.until(LIT + " > 0");
    await page.eval("(" + NODE("deep") + ".click(), true)");
    assert.equal(await page.eval(LIT), 0);
  });
});
