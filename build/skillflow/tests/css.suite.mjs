import assert from "node:assert/strict";
import {CLICK, COMMENT_LINES, COMMENT_NODE, DRAWN, EXAMPLE, fresh, inChrome, PICK, render, SELECT, SET, test, tmp, TYPE, unavailable, url, vim, VIM_ON} from "./browser.mjs";

const LONG_PROSE = "Run it and look at the result, which is long enough for more than three lines of the card, so that the text ends with a cut and more words follow here and there until the end.";
const NESTED = `skillflow 1.0
phase outer "Outer." {
    phase inner "Inner. The note of this phase says enough to fill more than one line at each level of zoom, and then some more words so that it is cut." {
        step with-code by=llm "Run \`git status\` and \`git diff\`. ${LONG_PROSE}"
        step no-code by=llm "Run git status and git diff. ${LONG_PROSE}"
    }
    step last by=code "End."
}
step after by=human "After."
`;
const PAINTED = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
const IN_PAGE = `(() => {
  const q = (s) => document.querySelector(s), all = (s) => [...document.querySelectorAll(s)], box = (s) => (s.nodeType ? s : q(s)).getBoundingClientRect(), css = (s, pseudo) => getComputedStyle(s.nodeType ? s : q(s), pseudo);
  const middle = (r) => r.top + r.height / 2, cut = (s) => (s.nodeType ? s : q(s)).scrollWidth > (s.nodeType ? s : q(s)).clientWidth, near = (a, b, by = 1) => Math.abs(a - b) <= by;
  const digits = (el) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
  const rgba = (...layers) => { const at = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d', {willReadFrequently: true}); for (const layer of layers) { at.fillStyle = layer; at.fillRect(0, 0, 1, 1); } return [...at.getImageData(0, 0, 1, 1).data]; };
  const light = (colour) => { const [r, g, b] = colour.map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
  const contrast = (a, b) => { const [dark, bright] = [light(a), light(b)].sort((x, y) => x - y); return (bright + .05) / (dark + .05); };
  const rulesOf = (list) => [...list].flatMap((rule) => [rule, ...(rule.cssRules ? rulesOf(rule.cssRules) : [])]), rules = () => [...document.styleSheets].flatMap((sheet) => rulesOf(sheet.cssRules));
  const asIf = (media) => { const found = rules().filter((rule) => rule.media?.mediaText.includes(media)); for (const rule of found) rule.media.mediaText = 'all'; return found.length; };
  window.t = {q, all, box, css, middle, cut, near, digits, rgba, light, contrast, rules, asIf};
  return true; })()`;

inChrome("the styles of the viewer and the editor", () => {
  const shown = (name, run) => test(name, async (t) => { if (unavailable) return t.skip(unavailable); await run(async (file, flow = EXAMPLE, hash = "") => {
    const page = await (await fresh()).open(url(render(tmp, flow, file)) + hash, hash ? DRAWN : undefined);
    const see = async (expression) => { await page.eval(IN_PAGE); return page.eval(expression); };
    return {page, see};
  }); });

  shown("a narrow header: the version gives way before the name, and About has it whole; Review gives up its label at 1060px and the tabs theirs at 1000px, and the icons and the count stay", async (open) => {
    const {page, see} = await open("css-header", EXAMPLE.replace("skillflow 1.0", 'skillflow 1.0 skill-version="2026.11.16.1"'));
    await see("t.q('.brand h1').textContent = 'a-skill-with-a-long-name-that-says-all-of-it'");
    const seen = [];
    for (let width = 1600; width > 320; width -= 80) {
      await page.resizeAndKeepWhatThePageBuilt(width, 700);
      seen.push(await see("({name: t.cut('.brand h1'), version: t.cut('.bver'), left: t.box('.bver').width})"));
    }
    assert.ok(seen.some(({name, version}) => version && !name), "a width where only the version is cut");
    assert.deepEqual(seen.filter(({name, left}) => name && left > 1), [], "the name is cut while the version still has room");
    assert.equal(await see("t.all('#sf-about dd')[0].textContent"), "2026.11.16.1");
    const LABELS = "({labels: t.all('.vtab .lbl, .rvx .lbl').filter((label) => t.box(label).width).length, icons: t.all('.vtab svg, .rvx svg').filter((icon) => t.box(icon).width).length, count: t.box('.rvx .n').width > 0})";
    for (const [width, labels] of [[1061, 4], [1060, 3], [1001, 3], [1000, 0]]) {
      await page.resizeAndKeepWhatThePageBuilt(width, 700);
      assert.deepEqual(await see(LABELS), {labels, icons: 4, count: true}, `width ${width}`);
    }
  });

  shown("a touch screen: no key cap, a toast as wide as a phone, source lines of 24px or more, a divider for a finger, whose buttons stay while it or one of them has the focus", async (open) => {
    const {page, see} = await open("css-touch");
    await page.phone(390, 844);
    await see("(t.all('.node').find((card) => card.querySelector('.nm')?.textContent === 'draft').click(), true)");
    assert.deepEqual(await see("[t.q('.pfoot .composer:not(.open) .kcap').textContent, t.box('.pfoot .kcap').width, t.box('.kbtn').width]"), ["C", 0, 0], "keys on a screen without a keyboard");
    await page.eval(COMMENT_NODE("draft", "One."));
    assert.deepEqual(await see("[t.box('.toast').left, innerWidth - t.box('.toast').right]"), [12, 12]);
    await page.phone(1180, 820);
    await page.eval(PICK("Source | Graph"));
    const rows = await see("t.all('#v-source .sl').map((row) => t.box(row).height)");
    assert.ok(rows.length > 20 && Math.min(...rows) >= 24, `a line of ${Math.min(...rows)}px`);
    assert.ok(await see("t.box('.vdivide').width") >= 24);
    const TOOLS = "(t.css('.dtools').visibility, document.getAnimations().forEach((animation) => animation.finish()), t.css('.dtools').visibility)";
    assert.equal(await see(TOOLS), "hidden");
    for (const held of [".vdivide", ".dtools .icon-btn"]) assert.equal(await see(`(t.q('${held}').focus({focusVisible: false}), ${TOOLS})`), "visible", held);
    assert.equal(await see(`(document.activeElement.blur(), ${TOOLS})`), "hidden");
  });

  shown("the gutter of Source: one button holds the slot of the comment mark and the number, a + shows at the pointer and at the focus, and the last number fits", async (open) => {
    const {page, see} = await open("css-gutter", EXAMPLE + "// one more line\n".repeat(1000));
    await page.size(1200, 800);
    await page.eval(CLICK("vt-source"));
    const slot = await see(`(() => { const row = t.q('.sl[data-line="3"]'), button = row.querySelector('.sn'), r = t.box(row);
      return {inSlot: document.elementFromPoint(r.left + 14, t.middle(r)) === button, onNumber: document.elementFromPoint(t.digits(button).right - 2, t.middle(r)) === button, slot: t.digits(button).left - r.left >= 28}; })()`);
    assert.deepEqual(slot, {inSlot: true, onNumber: true, slot: true});
    const last = await see(`(() => { const numbers = t.all('#v-source .sn'), last = numbers.at(-1), code = t.box(last.parentNode.querySelector('.sc')).left, digits = t.digits(last);
      return {number: Number(last.textContent) > 1000, clearOfTheMark: digits.left - t.box(last.parentNode).left >= 28, clearOfTheCode: digits.right <= t.box(last).right + 0.5 && t.box(last).right < code, oneColumn: new Set(numbers.map((n) => t.box(n).right)).size}; })()`);
    assert.deepEqual(last, {number: true, clearOfTheMark: true, clearOfTheCode: true, oneColumn: 1});
    const PLUS = "t.all('#v-source .sn').filter((n) => t.css(n, '::before').opacity === '1').map((n) => n.textContent)";
    assert.deepEqual(await see(PLUS), []);
    const [x, y] = await see(`[t.box('.sl[data-line="5"] .sc').left + 40, t.middle(t.box('.sl[data-line="5"]'))]`);
    await page.mouse("mouseMoved", x, y);
    assert.deepEqual(await see(PLUS), ["5"], "the line under the pointer");
    await see(`(t.q('.sl[data-line="7"] .sn').focus({focusVisible: true}), true)`);
    assert.deepEqual(await see(PLUS), ["5", "7"], "the line with the focus");
  });

  shown("the tint of a commented line and the stronger one of a chosen line leave each token of the text as readable as 4.5:1, and their numbers are bold", async (open) => {
    const {page, see} = await open("css-tint");
    await page.size(1200, 800);
    await page.eval(SELECT(3, 3));
    await page.eval(COMMENT_LINES("One."));
    await see("(t.all('.node').find((node) => node.querySelector('.nm')?.textContent === 'draft').click(), t.q('.srcref .lnk').click(), true)");
    await page.eval(SELECT(5, 5));
    const HEAVY = "['.sl.cr', '.sl.pick', '.sl.hit:not(.cr,.pick)', '.sl:not(.cr,.pick,.hit)'].map((line) => t.css('#v-source ' + line + ' .sn').fontWeight >= 700)";
    assert.deepEqual(await see(HEAVY), [true, true, true, false], "the number of a commented, a chosen and a found line is bold, that of another line is not");
    const TINTS = `(() => { const plain = getComputedStyle(document.documentElement).getPropertyValue('--surface'), stops = (row) => t.css(row).backgroundImage.match(/(?:color\\([^)]*\\)|rgba?\\([^)]*\\))/g);
      const tokens = t.all('#v-source .sl:not(.cr,.pick) .sc [class*=tk-]').map((token) => [token.className, t.css(token).color]).filter(([name]) => !name.includes('tk-ask'));
      const worst = (tint) => tokens.map(([name, colour]) => [t.contrast(t.rgba(colour), t.rgba(plain, tint)), name]).sort((a, b) => a[0] - b[0])[0];
      const strength = (tint) => t.contrast(t.rgba(plain), t.rgba(plain, tint));
      const [noted, chosen] = [stops('.sl.cr'), stops('.sl.pick')]; return {tokens: tokens.length, noted: worst(noted.at(-1)), chosen: worst(chosen.at(-1)), number: strength(chosen[0]) > strength(noted[0]), text: strength(chosen.at(-1)) > strength(noted.at(-1))}; })()`;
    for (const theme of ["light", "dark"]) {
      const {tokens, noted, chosen, ...stronger} = await see(`(document.documentElement.dataset.theme = '${theme}', ${TINTS})`);
      assert.ok(tokens > 30 && noted[0] >= 4.5 && chosen[0] >= 4.5, `${theme}: ${JSON.stringify([tokens, noted, chosen])}`);
      assert.deepEqual(stronger, {number: true, text: true}, theme);
    }
  });

  shown("a folded line keeps its box for find-in-page; without hidden=until-found it is gone", async (open) => {
    const {see} = await open("css-folded");
    await see("(t.q('#vt-source').click(), t.q('.srchead [data-tip^=\"Fold one\"]').dispatchEvent(new MouseEvent('click', {shiftKey: true, bubbles: true})), true)");
    const LINES = "t.all('#v-source .sl.fh').map((row) => [row.getClientRects().length, row.offsetHeight].join()).filter((size, i, all) => all.indexOf(size) === i)";
    assert.deepEqual(await see(LINES), ["1,0"]);
    assert.deepEqual(await see(`(t.all('.sl.fh').forEach((row) => row.removeAttribute('hidden')), ${LINES})`), ["0,0"]);
  });

  shown("the head of Source in a narrow view, on a phone and beside the graph: buttons with icons alone, and the last two parts of the path in a row of their own", async (open) => {
    const {page, see} = await open("css-head", 'skillflow 1.0\nphase p {\n    decide d "Q?" by=llm {\n        when a {\n            step deep by=llm\n            step deeper by=llm\n            step deepest by=llm\n        }\n    }\n}\n' + "// one more line\n".repeat(100));
    const HEAD = `(async () => { t.q('#v-source').scrollTop += t.box('.sl[data-line="6"]').top - t.box('.srchead').bottom; await ${PAINTED}; await ${PAINTED};
      const head = t.box('.srchead'), parts = t.all('.srchead .crumb'), beside = t.all('.srchead > *').filter((e) => e !== t.q('.crumbs') && t.box(e).height);
      return {seen: parts.filter((part) => t.box(part).width).map((part) => part.textContent), hidden: parts.filter((part) => !t.box(part).width).length, ownRow: beside.every((e) => t.box(e).bottom <= t.box('.crumbs').top), inside: t.all('.srchead *').every((e) => t.box(e).right <= head.right + 1),
        labels: t.all('.srchead .btn .lbl').filter((label) => t.box(label).width).length, icons: t.all('.srchead .btn svg').filter((icon) => t.box(icon).width).length > 2}; })()`;
    const narrow = {seen: ["decide d", "when a"], hidden: 1, ownRow: true, inside: true, labels: 0, icons: true};
    await page.size(1200, 500);
    await page.eval(PICK("Graph | Source"));
    const READ_IN_SOURCE = "(document.getElementById('v-source').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true})), true)";
    await page.eval(READ_IN_SOURCE);
    assert.deepEqual(await see(HEAD), narrow, "beside the graph");
    await page.phone(390, 500);
    await page.eval(CLICK("vt-source"));
    assert.deepEqual(await see(HEAD), narrow, "a phone");
  });

  shown("a phase frame is opaque, and a phase inside it is one step darker", async (open) => {
    const {see} = await open("css-depth", NESTED);
    const frames = await see("t.all('.group').map((frame) => { const [r, g, b, alpha] = t.rgba(t.css(frame).backgroundColor); return [t.light([r, g, b]), alpha]; })");
    assert.deepEqual([frames.length, ...frames.map(([, alpha]) => alpha)], [2, 255, 255]);
    assert.ok(frames[1][0] < frames[0][0], JSON.stringify(frames));
  });

  shown("a zoomed-out graph: a phase note keeps its size and shows whole lines of larger text, and the title of the phase keeps its size on the screen", async (open) => {
    const {page, see} = await open("css-zoom", NESTED);
    await page.size(1400, 900);
    const NOTE = `(() => { const sizes = t.all('.gnote').map((note) => [note.offsetWidth, note.offsetHeight].join()), text = t.all('.gdesc').at(-1), line = parseFloat(t.css(text).lineHeight), height = text.getBoundingClientRect().height / t.box(text.closest('.gnote')).height * text.closest('.gnote').offsetHeight;
      return {lod: t.q('.canvas').dataset.lod, sizes, lines: height / line, font: parseFloat(t.css(text).fontSize), title: t.box('.gname').height, cut: text.scrollHeight > text.clientHeight + 1}; })()`;
    const full = await see(NOTE), zoomed = [];
    for (let step = 0; step < 6; step++) zoomed.push(await see(`(t.q('.zoombar [aria-label="Zoom out"]').click(), ${NOTE})`));
    const names = zoomed.filter(({lod}) => lod === "name");
    assert.ok(full.lod === "full" && names.length >= 3, zoomed.map(({lod}) => lod).join());
    for (const {sizes, lines, font, title} of names) {
      assert.deepEqual(sizes, full.sizes);
      assert.ok(font > full.font && Math.abs(lines - Math.round(lines)) < 0.05 && Math.abs(title - names[0].title) < 0.5, JSON.stringify({lines, font, title}));
    }
    assert.ok(names.at(-1).cut && names.at(-1).lines >= 2, "as many lines as the note holds");
  });

  shown("inline code in a font with tall letters makes no line of the clamped text of a card taller, so no line shows in part", async (open) => {
    const {page, see} = await open("css-clamp", NESTED);
    assert.equal(await page.eval(`(async () => { document.head.append(Object.assign(document.createElement('style'), {textContent: '@font-face{font-family:Tall;src:local("Menlo-Regular"),local("DejaVu Sans Mono"),local("DejaVuSansMono"),local("Liberation Mono"),local("LiberationMono");ascent-override:150%}.cl code{font-family:Tall}'}));
      const faces = await document.fonts.load('12px Tall'); await ${PAINTED}; return faces.length; })()`), 1, "a local font to make tall");
    const [withCode, without] = await see("t.all('.node .cl').map((text) => ({code: text.querySelectorAll('code').length, height: text.clientHeight, lines: text.clientHeight / parseFloat(t.css(text).lineHeight), cut: text.scrollHeight > text.clientHeight}))");
    assert.deepEqual([withCode.code, without.code, withCode.cut, without.cut], [2, 0, true, true]);
    assert.ok(withCode.height === without.height && Math.abs(withCode.lines - 3) < 0.05, JSON.stringify([withCode, without]));
  });

  shown("the number of a rule grows with the reader's font inside its circle and clear of the text: 16px at the default font, two digits at 32px", async (open) => {
    const rules = Array.from({length: 12}, (_, i) => `    invariant "Rule ${i + 1} of the flow."\n`).join("");
    const {page, see} = await open("css-rules", `skillflow 1.0\ncontext {\n${rules}}\nstep a by=code "A."\n`);
    await page.size(1400, 900);
    const NUMBERS = "t.all('.item .rn').map((circle) => { const c = t.box(circle), d = t.digits(circle); return {size: [c.width, c.height].join(), font: parseFloat(t.css(circle).fontSize), inside: d.width <= c.width && d.height <= c.height, clear: t.box(circle.parentNode.querySelector('.t')).left - c.right >= 6}; })";
    for (const [font, size] of [[16, 16], [32, 32]]) {
      await page.fontSize(font);
      const numbers = await see(NUMBERS);
      assert.equal(numbers.length, 12);
      for (const number of numbers) assert.deepEqual(number, {size: `${size},${size}`, font: font * 0.625, inside: true, clear: true}, `a font of ${font}px`);
    }
  });

  shown("the mark of a comment is level with the first line of its text; a narrow composer keeps the symbols of the intents without their names and the key hint", async (open) => {
    const {page, see} = await open("css-comment");
    await page.size(1200, 900);
    await page.eval(COMMENT_NODE("draft", "The first line of a comment that goes on for more than one line in the panel of the card, so that the text wraps."));
    const [mark, firstLine] = await see("[t.middle(t.box('.panel .cmark')), t.box('.panel .ctext').top + parseFloat(t.css('.panel .ctext').lineHeight) / 2]");
    assert.ok(Math.abs(mark - firstLine) <= 1, `${mark} and ${firstLine}`);
    const COMPOSER = (width) => `(t.q('.pfoot textarea').focus(), t.q('.pfoot textarea').click(), t.q('.pfoot').style.width = '${width}px', ${PAINTED}.then(() => ({names: parseFloat(t.css('.pfoot .ichip').fontSize) > 0, symbols: t.all('.pfoot .ichip').every((chip) => t.css(chip, '::before').width === '20px' && t.box(chip).width >= 20), hint: t.box('.pfoot .khint').width > 0})))`;
    assert.deepEqual(await see(COMPOSER(340)), {names: true, symbols: true, hint: true});
    assert.deepEqual(await see(COMPOSER(260)), {names: false, symbols: true, hint: false});
    await page.fontSize(24);
    await page.eval(COMMENT_NODE("draft", "Two."));
    assert.deepEqual(await see(COMPOSER(340)), {names: false, symbols: true, hint: false}, "a reader with a larger font");
  });

  shown("Scenario: the filled band of a Route stop has its number on the one line of the run, and more than twice the space of two rows before it; the buttons of the divider lie over the summary", async (open) => {
    const {page, see} = await open("css-stops", NESTED);
    await page.size(1200, 1400);
    await page.eval("(document.querySelector('.scnbtn').click(), true)");
    const run = await see(`(() => { const line = t.css('.scgs', '::before'), x = t.box('.scgs').left + parseFloat(line.left) + parseFloat(line.width) / 2, dots = t.all('.scg-h .rdot'), bands = t.all('.scg-h'), rows = t.all('.scg .sc-row');
      const gap = (above, below) => t.box(below).top - t.box(above).bottom, stops = t.all('.scg');
      return {stops: stops.length, onTheLine: [...dots, ...t.all('.scg .sc-n')].every((dot) => t.near(t.box(dot).left + t.box(dot).width / 2, x)), oneLine: t.all('.scg .scl').every((list) => t.css(list, '::before').display === 'none'),
        band: bands.every((band) => t.rgba('#fff', t.css(band).backgroundColor).join() !== t.rgba('#fff', t.css('.scgs').backgroundColor).join()), filled: t.css(dots[0]).backgroundColor !== t.css('.scg .sc-n').backgroundColor && t.css('.scg .sc-n').backgroundColor === t.css('.panel').backgroundColor,
        between: gap(stops[0], stops[1]), rows: gap(rows[0], rows[1])}; })()`);
    assert.deepEqual({...run, between: 0, rows: 0}, {stops: 2, onTheLine: true, oneLine: true, band: true, filled: true, between: 0, rows: 0});
    assert.ok(run.between >= 20 && run.between > 2 * run.rows, `${run.between}px between stops, ${run.rows}px between rows`);
    await page.resizeAndKeepWhatThePageBuilt(1000, 600);
    await page.eval(PICK("Source | Graph"));
    await page.until("document.querySelector('.vgraph').classList.contains('slim')");
    await page.eval("(document.querySelector('.vdivide').focus(), true)");
    const over = await see("(() => { const tools = t.box('.dtools'), summary = t.box('.scsum'), x = Math.min(tools.right, summary.right) - 3, y = (Math.max(tools.top, summary.top) + Math.min(tools.bottom, summary.bottom)) / 2; return {overlap: x > summary.left && tools.top < summary.bottom && tools.bottom > summary.top, onTop: t.q('.dtools').contains(document.elementFromPoint(x, y))}; })()");
    assert.deepEqual(over, {overlap: true, onTop: true}, "the buttons of the divider over the summary of the run");
  });

  shown("a theme switch changes every colour at once, with no transition on its way", async (open) => {
    const {page, see} = await open("css-theme");
    await page.size(1200, 800);
    const SWITCH = "(async () => { const colour = () => t.css('.node').borderTopColor, before = colour(); t.q('.themebtn').click(); return {changed: colour() !== before, moving: document.getAnimations().length}; })()";
    await see("(t.q('.themebtn').click(), true)");
    await page.eval(PAINTED);
    assert.deepEqual(await see(SWITCH), {changed: true, moving: 0});
  });

  shown("forced colours drop fills and shadows: an outline marks each selected control of the viewer, and the others have none", async (open) => {
    const {page, see} = await open("css-forced", EXAMPLE.replace(/(\s*)invariant by=human.*/, '$&$1invariant "The step draft reads the changes."$1invariant "The step draft has a title."'));
    await page.size(1400, 900);
    const OUTLINES = (selector) => `(() => { const outlined = t.all(${JSON.stringify(selector)}).map((e) => t.css(e).outlineStyle !== 'none' && parseFloat(t.css(e).outlineWidth) >= 1); return !outlined.length ? 'absent' : outlined.every(Boolean) ? 'all' : outlined.some(Boolean) ? 'some' : 'none'; })()`;
    const marked = async (what, selected, others) => assert.deepEqual([await see(OUTLINES(selected)), await see(OUTLINES(others))], ["all", "none"], what);
    const click = (selector) => see(`(t.q(${JSON.stringify(selector)}).click(), document.activeElement.blur(), true)`);
    const card = (name) => see(`(t.all('.node').find((node) => node.querySelector('.nm')?.textContent === ${JSON.stringify(name)}).click(), document.activeElement.blur(), true)`);
    assert.equal(await see("t.asIf('forced-colors') > 0"), true);

    await marked("a view tab", ".vtab[aria-selected=true]", ".vtab[aria-selected=false]");
    await marked("a layout", ".th[aria-pressed=true]", ".th[aria-pressed=false]");
    await marked("the depth of the graph", ".seg .opt[aria-pressed=true]", ".seg .opt[aria-pressed=false]");
    assert.deepEqual([await see(OUTLINES(".vlayout")), await see(OUTLINES(".node")), await see(OUTLINES(".item[data-hl]"))], ["none", "none", "none"], "nothing is selected");
    await click('.item[data-hl="rule:1"]');
    await card("draft");
    await marked("a rule in a card", ".item[aria-pressed=true]", ".item[aria-pressed=false]");
    await page.reload();
    await see("t.asIf('forced-colors')");
    await click('.item[data-hl="data:draft"]');
    await marked("a card with the data", ".node.hit", ".node:not(.hit)");
    await card("draft");
    await marked("the data in a card", '.chip[data-hl="data:draft"]', '.chip:not([data-hl="data:draft"])');
    await click(".rstop");
    await marked("a stop of the Route", ".rstop[aria-pressed=true]", ".rstop[aria-pressed=false]");
    await click(".scnbtn");
    await marked("Scenario", ".scnbtn", ".trcbtn");
    await marked("an outcome of the run", ".seg .opt[aria-checked=true]", ".seg .opt[aria-checked=false]");
    await click(".trcbtn");
    await marked("Trace", ".trcbtn", ".scnbtn");
    await card("draft");
    await see("(t.q('.pfoot textarea').focus(), t.q('.pfoot .ichip').click(), document.activeElement.blur(), true)");
    await marked("an intent", ".pfoot .ichip[aria-pressed=true]", ".pfoot .ichip[aria-pressed=false]");
    await page.eval(COMMENT_NODE("draft", "One."));
    await click(".rvx");
    await marked("a tag of the review", ".rvfilter .ichip[aria-pressed=true]", ".rvfilter .ichip[aria-pressed=false]");
    await card("draft");
    await marked("the open card", ".node.sel:not(.hit)", ".node:not(.sel)");
    await click(".srcref .lnk");
    await marked("the line of a card", "#v-source .sl.hit", "#v-source .sl:not(.hit)");
    await page.eval(SELECT(3, 3));
    await page.eval(COMMENT_LINES("One."));
    await marked("a line with a comment", "#v-source .sl.cr", "#v-source .sl:not(.cr,.hit,.pick)");
    await page.eval(SELECT(5, 5));
    await marked("a chosen line", "#v-source .sl.pick", "#v-source .sl:not(.cr,.hit,.pick)");
    await page.eval(PICK("Graph | Source"));
    await page.eval("(document.activeElement.blur(), true)");
    await marked("the button of two views", ".vlayout", ".vtab");
  });

  shown("the switches of the editor say their state by the side of the knob", async (open) => {
    const {page, see} = await open("css-switch", EXAMPLE, "#edit");
    await page.size(1400, 900);
    await page.eval(CLICK("more"));
    await page.eval("Promise.all(document.getAnimations().map((animation) => animation.finished)).then(() => true)");
    const KNOBS = "['#auto', '#vim', '#ws .sw'].map((s) => { const box = t.css(s, '::before'); return parseFloat(box.left) + new DOMMatrix(box.transform).e + parseFloat(box.width) / 2 > t.box(s).width / 2 ? 'right' : 'left'; })";
    assert.deepEqual(await see(KNOBS), ["right", "left", "left"], "on, off, off");
    assert.deepEqual(await see(`(t.asIf('reduced-motion'), t.q('#ws').click(), t.q('#auto').click(), ${KNOBS})`), ["left", "left", "right"], "off, off, on");
  });

  shown("with reduced motion the ring of a new and a changed card stays still until the next draw", async (open) => {
    const {page, see} = await open("css-ring", EXAMPLE, "#edit");
    const RINGS = "({rings: t.all('.node.sfx-new, .node.sfx-chg').map((card) => t.css(card).boxShadow.includes('0px 0px 0px 4px')), moving: document.getAnimations().filter((animation) => animation.animationName?.startsWith('sfx')).length})";
    await see("(t.asIf('reduced-motion'), true)");
    const draw = async (text) => { const before = await page.eval("document.documentElement.dataset.renders"); await page.eval(TYPE(text)); await page.until(`document.documentElement.dataset.renders !== '${before}'`); return see(RINGS); };
    assert.deepEqual(await draw(EXAMPLE.replace('phase gather', 'step new-one by=code "New."\nphase gather').replace("step draft by=llm", "step draft by=code")), {rings: [true, true], moving: 0});
    assert.deepEqual((await draw(await page.eval("document.getElementById('src').value + '\\n'"))).rings, []);
  });

  const TWO_WRONG_EXECUTORS = EXAMPLE.replaceAll("by=llm", "by=hu").replaceAll("by=code", "by=robot");
  shown("a short editor: the bar is one row that scrolls, the list of problems gives its room to the text and folds to its bar, and then the box scrolls", async (open) => {
    const {page, see} = await open("css-short", EXAMPLE, "#edit");
    await page.size(700, 900);
    await page.eval(PICK("Source"));
    await page.eval(TYPE(TWO_WRONG_EXECUTORS));
    await page.until("document.documentElement.dataset.status === 'fail'");
    const BOX = (width, height) => `(async () => { Object.assign(t.q('#sf-park').style, {width: '${width}px', height: '${height}px'}); await ${PAINTED};
      const edge = t.box('#sf-park').bottom, sfe = t.q('#sfe'), end = () => t.box('.pbar').bottom <= edge + 1; sfe.scrollTop = 0; const inside = end(); sfe.scrollTop = 1e4;
      return {lines: Math.floor(t.box('.ed').height / 20), oneRow: t.q('#sfe-bar').clientHeight < 60, barScrolls: t.cut('#sfe-bar'), list: Math.round(t.box('.problems').height - t.box('.pbar').height), inside, reached: end()}; })()`;
    const tall = await see(BOX(400, 430));
    assert.deepEqual([tall.lines >= 7, tall.oneRow, tall.inside, tall.list > 50], [true, false, true, true], JSON.stringify(tall));
    const short = await see(BOX(400, 300)), roomForFourLines = await see("t.q('#sfe-bar').offsetHeight + 80 + t.box('.pbar').height + 3"), folded = await see(BOX(400, roomForFourLines)), tiny = await see(BOX(400, 120));
    assert.deepEqual([short.lines >= 4, short.oneRow, short.barScrolls, short.inside, short.list > 20], [true, true, true, true, true], JSON.stringify(short));
    assert.deepEqual([folded.lines, folded.inside, folded.list <= 4], [4, true, true], JSON.stringify(folded));
    assert.deepEqual([tiny.lines, tiny.inside, tiny.reached], [4, false, true], JSON.stringify(tiny));
    const TEXT_AT_200_PERCENT = 32;
    await page.fontSize(TEXT_AT_200_PERCENT);
    await page.eval(PICK("Source"));
    await page.eval(TYPE(TWO_WRONG_EXECUTORS));
    await page.until("document.documentElement.dataset.status === 'fail'");
    const large = await see(BOX(300, 421));
    assert.deepEqual([large.lines, large.reached], [7, true], JSON.stringify(large));
  });

  shown("the editor on a phone: the search starts row 2 of the header; the bar has the mode, the file and Save in row 1 and the history and the text tools in row 2; unsaved text shows its count alone, and a problem with the file keeps its words", async (open) => {
    const {page, see} = await open("css-release-notes", EXAMPLE, "#edit");
    await page.phone(390, 844);
    await page.eval(PICK("Source"));
    assert.deepEqual(await see("[t.box('.findbtn').top >= t.box('.bhead').bottom, t.near(t.middle(t.box('.findbtn')), t.middle(t.box('.barutils'))), t.near(t.box('.bhead').right + 12, t.box('.vswitch').left)]"), [true, true, true], "the name has row 1 up to the views");
    const ROWS = "['.srcmode', '.sfe-status', '.sfe-save', '.sfe-hist', '.sfe-aids'].map((s) => t.middle(t.box(s)) < t.middle(t.box('#sfe-bar')) ? 1 : 2)";
    assert.deepEqual(await see(ROWS), [1, 1, 1, 2, 2]);
    await page.eval(TYPE(EXAMPLE + "// more\n"));
    await page.until("!document.getElementById('chg').hidden");
    const STATUS = "[t.box('.sfe-status').width > 20, t.q('.sfe-status').textContent.length > 0, t.box('#chg').width > 20]";
    assert.deepEqual(await see(STATUS), [false, true, true], "unsaved");
    for (const problem of ["data-save-error", "data-outside", "data-stopped"]) assert.deepEqual(await see(`(() => { const root = document.documentElement; root.setAttribute('${problem}', ''); try { return ${STATUS}; } finally { root.removeAttribute('${problem}'); } })()`), [true, true, true], problem);
  });

  shown("Vim mode: a visible caret in each mode, a block where the browser draws one; the : line has the font of the mode; in a narrow pane the Problems button shows its arrow and keeps its name", async (open) => {
    const {page, see} = await open("css-vim", EXAMPLE, "#edit");
    await page.size(1200, 800);
    await page.eval(PICK("Source"));
    const TOGGLE = "[t.box('#p-toggle svg').width > 0, t.box('#p-toggle span').width > 1, t.q('#p-toggle').innerText.trim()]", NARROW = "t.q('#sf-park').style.width = '480px'";
    assert.deepEqual(await see(`(${NARROW}, ${TOGGLE})`), [true, true, "Problems"], "without the mode");
    assert.equal(await page.eval(VIM_ON), "NORMAL");
    assert.deepEqual(await see(`(${NARROW}, ${TOGGLE})`), [true, false, "Problems"], "with the mode");
    const CARET = "[!CSS.supports('caret-shape', 'block') || t.css('#src').caretShape === 'block', t.rgba(t.css('#src').caretColor)[3] > 100]";
    assert.deepEqual(await see(CARET), [true, true], "Normal mode");
    await vim(page, "v");
    assert.deepEqual(await see(CARET), [true, true], "Visual mode");
    await vim(page, "<Esc>i");
    assert.deepEqual(await see(CARET), [!(await page.eval("CSS.supports('caret-shape', 'block')")), true], "Insert mode");
    await vim(page, "<Esc>:");
    const fonts = await see("[t.q('#vim-line'), ...t.all('#vim-cmd *')].map((e) => t.css(e).fontFamily + t.css(e).fontSize + t.css(e).fontWeight)");
    assert.ok(fonts.length > 1);
    assert.deepEqual([...new Set(fonts)], [fonts[0]]);
  });

  shown("marks of spaces and tabs move no text; flow text has one size, line and smoothing in the editor, in Source and in Help", async (open) => {
    const {page, see} = await open("css-text", EXAMPLE, "#edit");
    await page.size(1400, 900);
    await page.eval(PICK("Source"));
    const before = await page.eval("document.documentElement.dataset.renders");
    await page.eval(SET(`${EXAMPLE}\t// a\ttab  and spaces\n  \t  // more\n`, 0));
    await page.until(`document.documentElement.dataset.renders !== ${JSON.stringify(before)}`);
    const WIDTHS = "t.all('#hl .l').map((line) => t.digits(line).width)";
    const plain = await see(WIDTHS);
    await page.eval(CLICK("ws"));
    assert.ok(await see("t.all('#hl .wsp').length > 20 && t.all('#hl .wtab').length >= 3"));
    const marked = await see(WIDTHS), ROUNDING_OF_A_SPLIT_LINE = 0.5;
    assert.deepEqual(marked.filter((width, line) => Math.abs(width - plain[line]) > ROUNDING_OF_A_SPLIT_LINE), []);
    const SET_AS = (selector) => `(() => { const s = t.css(${JSON.stringify(selector)}); return [s.fontSize, s.lineHeight, s.webkitFontSmoothing]; })()`;
    const editor = await see(SET_AS("#src"));
    await page.eval("(document.querySelector('.srcmode [data-mode=read]').click(), document.getElementById('vt-help').click(), true)");
    for (const place of ["#v-source .code .sc", ".excode .code .sc", "pre.kdl"]) assert.deepEqual(await see(SET_AS(place)), editor, place);
  });

  shown("the block path in a narrow bar: the names of the outer blocks go before the name at the cursor is cut, and the history keeps a slider of 48px", async (open) => {
    const LONG = "a-long-name-of-a-step-that-does-not-fit-in-a-narrow-bar-of-the-editor";
    const flow = EXAMPLE.replace("step collect-changes", `step ${LONG}`), {page, see} = await open("css-path", flow, "#edit");
    await page.size(1440, 900);
    await page.eval(PICK("Source"));
    await page.eval(SET(`${flow}\n`, flow.indexOf(LONG) + 5));
    await page.until(`document.querySelector('#block-path b').textContent === ${JSON.stringify(LONG)}`);
    const seen = [];
    for (let width = 1400; width >= 400; width -= 100) seen.push(await see(`(t.q('#sf-park').style.width = '${width}px', ${PAINTED}.then(() => ({outer: t.q('#block-path span').textContent, cut: t.cut('#block-path b'), slider: t.box('.track').width})))`));
    assert.ok(seen[0].outer && !seen[0].cut && seen.at(-1).cut, JSON.stringify(seen));
    assert.deepEqual(seen.filter(({outer, cut, slider}) => outer && cut || slider < 48), []);
  });

  shown("the words of the file status set its width, not the name of the file, and stay on one line in a font as wide as DejaVu Sans", async (open) => {
    const {page, see} = await open("css-status", EXAMPLE, "#edit");
    await page.size(1440, 900);
    await page.eval(PICK("Source"));
    const link = async (name) => {
      await page.eval(`(() => { let disk = ''; window.showSaveFilePicker = async () => ({name: ${JSON.stringify(name)}, getFile: async () => ({text: async () => disk}), createWritable: async () => ({write: async (text) => { disk = text; }, close: async () => {}})}); document.getElementById('link').click(); return true; })()`);
      await page.until(`document.title.startsWith(${JSON.stringify(`${name} · `)}) && document.getElementById('st-file').innerText.startsWith('saved ')`);
      await page.eval(TYPE(`${await page.eval("document.getElementById('src').value")}\n`));
      await page.until("document.getElementById('st-file').innerText === 'unsaved changes'");
      return see("(() => { const words = t.q('#st-file'), LETTERS = words.innerText.length; words.style.letterSpacing = 0; words.style.whiteSpace = 'nowrap'; words.style.letterSpacing = (120 - t.digits(words).width) / LETTERS + 'px'; words.style.whiteSpace = ''; return {width: t.box('.sfe-status').width, words: t.digits(t.q('#st-file')).width, lines: Math.round(t.box('#st-file').height / parseFloat(t.css('#st-file').lineHeight))}; })()");
    };
    const short = await link("a.kdl"), long = await link(`${"long-name-".repeat(12)}.kdl`);
    assert.equal(short.lines, 1);
    assert.ok(short.words > 112 && short.words < 128, `${short.words}px: wider than 7rem, narrower than 8rem`);
    assert.deepEqual(long, short);
  });

  shown("beside the graph the bar of the editor has no room for the time of the edit: it is the tip of the slider", async (open) => {
    const {page, see} = await open("css-time", EXAMPLE, "#edit");
    await page.size(1440, 900);
    const TIME = "[t.box('#tlabel').width > 0, /^edit 1\\/1 · \\d/.test(t.q('#tlabel').textContent) && t.q('#scrub').dataset.tip.startsWith(t.q('#tlabel').textContent)]";
    const EDITOR_WIDTH = "document.getElementById('sf-park').offsetWidth";
    await page.eval(PICK("Source"));
    await page.until(`${EDITOR_WIDTH} === 1440`);
    await page.eval(PAINTED);
    assert.deepEqual(await see(TIME), [true, true]);
    await page.eval(PICK("Graph | Source"));
    await page.until(`${EDITOR_WIDTH} < 760`);
    assert.deepEqual(await see(TIME), [false, true]);
  });

  shown("no rule watches the text of the editor or the graph with :has(), which Chrome would check again at each measured card", async (open) => {
    const {see} = await open("css-has", EXAMPLE, "#edit");
    const {watched, costly} = await see(`(() => { const watched = t.rules().filter((rule) => rule.selectorText?.includes(':has(')).flatMap((rule) => rule.selectorText.split(/,(?![^(]*\\))/)).filter((selector) => selector.includes(':has(')).map((selector) => selector.slice(0, selector.indexOf(':has(')).replace(/:not\\($/, ''));
      return {watched: watched.length, costly: watched.filter((anchor) => t.all(anchor || '*').some((e) => e.contains(t.q('#hl')) || e.contains(t.q('.canvas'))))}; })()`);
    assert.ok(watched > 5);
    assert.deepEqual(costly, []);
  });

  shown("the ruler is a map of the whole text: a shade over the part in view, and a press goes there; the box of the editor lies under a toast", async (open) => {
    const {page, see} = await open("css-ruler", `${EXAMPLE}${"// one more line\n".repeat(400)}`, "#edit");
    await page.size(1200, 800);
    await page.eval(PICK("Source"));
    const MAP = `(() => { const text = t.q('#src'), ruler = t.box('#ruler'), shade = t.box('.rshade'); return {top: Math.abs((shade.top - ruler.top) / ruler.height - text.scrollTop / text.scrollHeight), height: Math.abs(shade.height / ruler.height - text.clientHeight / text.scrollHeight), middle: (text.scrollTop + text.clientHeight / 2) / text.scrollHeight}; })()`;
    const [x, y, height] = await see("[t.box('#ruler').left + 8, t.box('#ruler').top, t.box('#ruler').height]");
    for (const at of [0.5, 0.75]) {
      await page.mouse("mousePressed", x, y + height * at);
      await page.mouse("mouseReleased", x, y + height * at);
      await page.eval(PAINTED);
      const map = await see(MAP);
      assert.ok(Math.abs(map.middle - at) < 0.01 && map.top < 0.01 && map.height < 0.01, JSON.stringify(map));
    }
    await page.eval("(document.getElementById('src').focus(), true)");
    await page.eval("(document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key: 'F8', bubbles: true, cancelable: true})), true)");
    assert.equal(await see("(t.q('.toast').style.pointerEvents = 'auto', t.q('.toast').contains(document.elementFromPoint(t.box('.toast').left + 20, t.middle(t.box('.toast')))) && t.box('.toast').bottom < t.box('#sf-park').bottom)"), true);
  });
});
