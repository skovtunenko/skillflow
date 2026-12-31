import assert from "node:assert/strict";
import fs from "node:fs";
import {CLICK, CURSOR, DRAWN, fresh, inChrome, MODE, PICK, render, SET, sleep, SUGGESTIONS_AS_YOU_TYPE, test, TEXT, tmp, TYPE, unavailable, url, vim, vimEditor, VT} from "./browser.mjs";
import {skillUrl} from "./skill-path.mjs";
const {PAUSE_THAT_ENDS_A_RUN_MS} = await import(skillUrl("assets/editor/history.mjs"));

const FLOW = 'skillflow 1.0\nstep a by=llm "A."\n';
const SAYS = `[...document.querySelectorAll('.say')].map((say) => ({line: Number(say.dataset.line), text: say.children[0].textContent, hidden: say.hidden, bare: say.classList.contains('bare')}))`;
const SCROLLED_TO = (left) => `(document.getElementById('src').scrollLeft = ${left}, new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))`;
const LINE_UNDERLINE = (line) => `getComputedStyle(document.querySelectorAll('#hl .l')[${line - 1}]).textDecorationLine`;
const WRONG_WORDS = "[...CSS.highlights.get('sfe-wrong')].map(String)";
const PUT = (text) => `(document.getElementById('src').focus(), document.execCommand('insertText', false, ${JSON.stringify(text)}))`;
const SELECT_TEXT = (from, to = from) => `(() => { const area = document.getElementById('src'); area.focus(); area.setSelectionRange(${from}, ${to}); return new Promise((done) => setTimeout(() => done(true), 50)); })()`;
const PICKED = "(() => { const area = document.getElementById('src'); return area.value.slice(area.selectionStart, area.selectionEnd); })()";
const FIELDS = "[document.querySelectorAll('#flds .fld.now').length, document.querySelectorAll('#flds .fld.next').length, document.querySelector('.fld-tip')?.textContent ?? null]";
const LIST = "document.getElementById('pop').hidden ? null : [...document.querySelectorAll('#pop li[data-index] b')].map((label) => label.textContent)";
const SAID = "document.getElementById('pop-say').textContent";
const ACTIVE_ITEM = "document.getElementById(document.getElementById('src').getAttribute('aria-activedescendant'))?.querySelector('b').textContent ?? null";
const DRAWN_TEXT = (from, to) => `(() => { const text = document.getElementById('src').value, line = text.slice(0, ${from}).split('\\n').length - 1, start = text.lastIndexOf('\\n', ${from} - 1) + 1;
  const range = document.createRange(), nodes = document.createTreeWalker(document.querySelectorAll('#hl .l')[line], NodeFilter.SHOW_TEXT);
  for (let at = start, node; (node = nodes.nextNode()); at += node.length) {
    if (${from} >= at && ${from} < at + node.length) range.setStart(node, ${from} - at);
    if (${to} > at && ${to} <= at + node.length) { range.setEnd(node, ${to} - at); break; }
  }
  const box = range.getBoundingClientRect(); return {left: box.left, right: box.right, middle: (box.top + box.bottom) / 2}; })()`;
const BOX = (selector) => `(() => { const box = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {left: box.left, right: box.right, middle: (box.top + box.bottom) / 2, height: box.height}; })()`;
const FRAMES_AT_REST = `(async () => {
  const moving = () => [...document.querySelectorAll('#flds .fld')].flatMap((frame) => frame.getAnimations()).filter(({playState}) => playState === 'running');
  while (moving().length) await Promise.allSettled(moving().map(({finished}) => finished));
  return true;
})()`;
const near = (got, want, what, px = 1) => assert.ok(Math.abs(got - want) <= px, `${what}: ${got} is not within ${px} px of ${want}`);

async function sourceOnly(name, change = (html) => html) {
  const file = render(tmp, FLOW, name);
  fs.writeFileSync(file, change(fs.readFileSync(file, "utf8")));
  const page = await (await fresh()).open(url(file) + "#edit", DRAWN);
  await page.size(1400, 900);
  await page.eval(PICK("Source"));
  return page;
}

inChrome("the text side of the editor", () => {
  test("editor: a line with errors says the first one and the count of the others; with no room it gives way to its fix, and the list keeps both for the keyboard", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-says");
    await page.eval(TYPE('skillflow 1.0\nstep a by=cdoe fille="x" "A."\n'));
    await page.until("document.querySelectorAll('.say').length === 1");
    assert.deepEqual(await page.eval(SAYS), [{line: 2, text: "Unknown property fille on step +1", hidden: false, bare: false}]);
    assert.equal(await page.eval("document.querySelector('.say button').tabIndex"), -1, "the button in the text is no stop of the Tab key");
    assert.deepEqual(await page.eval("[...document.querySelectorAll('#problems [data-fix]')].map((fix) => [fix.textContent, fix.tabIndex])"), [["Change to file", 0], ["Change to code", 0]], "the list has the fix of each error, for the keyboard");
    assert.equal(await page.eval(LINE_UNDERLINE(2)), "none", "each error has a fix that knows its word: the line has no underline");
    assert.deepEqual(await page.eval(WRONG_WORDS), ["fille", "cdoe"]);

    const longLine = 'step a by=cdoe "' + "w".repeat(400) + '"';
    await page.eval(SET(`skillflow 1.0\n${longLine}\n`, 0));
    await page.until("document.querySelectorAll('.say').length === 1");
    assert.equal((await page.eval(SAYS))[0].hidden, false, "it covers the part of the long line at the right edge");
    await page.eval(SCROLLED_TO(1e6));
    assert.equal((await page.eval(SAYS))[0].hidden, true, "at the far right nothing covers the end of the line, with the cursor on another line too");
    await page.eval(SCROLLED_TO(0));
    assert.equal((await page.eval(SAYS))[0].hidden, false);

    await page.eval(TYPE('skillflow 1.0\nstep a robot=1 by=llm "A."\nstep b by="cdo\\\n   e" "B."\n'));
    await page.until("document.querySelectorAll('.say').length === 2");
    assert.equal(await page.eval(LINE_UNDERLINE(2)), "underline", "an error without a fix underlines its line");
    assert.deepEqual(await page.eval(WRONG_WORDS), ['"cdo\\', '   e"'], "a quoted word that goes on in the next line is underlined on both");

    await page.size(530, 800);
    await page.eval(TYPE('skillflow 1.0\nstep a fille=1 by=llm "A."\n'));
    await page.until("document.querySelectorAll('.say').length === 1");
    assert.deepEqual(await page.eval(SAYS), [{line: 2, text: "Unknown property fille on step", hidden: false, bare: true}], "a message that would be cut gives way");
    const [fix, area] = [await page.eval(BOX(".say button")), await page.eval(BOX("#src"))];
    assert.ok(fix.left >= area.left && fix.right <= area.right, "the fix is in view as a whole");
    assert.match(await page.eval("document.getElementById('problems').textContent"), /unknown property `fille`.*Change to file/, "the list has the message and its fix");
  });

  test("editor: a browser without CSS highlights underlines the whole line of a wrong word", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-no-highlights", (html) => html.replace("<head>", "<head><script>Object.defineProperty(CSS, 'highlights', {value: undefined})</script>"));
    assert.equal(await page.eval("CSS.highlights === undefined"), true);
    await page.eval(TYPE('skillflow 1.0\nstep a by=cdoe "A."\n'));
    await page.until("document.querySelectorAll('.say').length === 1");
    assert.equal(await page.eval(LINE_UNDERLINE(2)), "underline");
  });

  test("editor: a new text keeps the reader's place, and after the browser's Undo of it the next key replaces nothing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-place");
    const lines = (word) => "skillflow 1.0\n" + Array.from({length: 60}, (_, index) => `step ${word}${index} by=llm "${word} ${index}."\n`).join("");
    const PLACE = "(() => { const area = document.getElementById('src'); return [area.selectionStart, area.selectionEnd, area.scrollTop]; })()";
    const first = lines("one"), changedLine = first.indexOf("step one50"), changed = first.replace('"one 50."', '"another text."');
    await page.eval(SELECT_TEXT(0, FLOW.length));
    await page.eval(PUT(first));
    await page.until("document.getElementById('scrub').max === '1'");
    await sleep(PAUSE_THAT_ENDS_A_RUN_MS);
    await page.eval(SELECT_TEXT(first.indexOf('"one 50."'), first.indexOf('"one 50."') + '"one 50."'.length));
    await page.eval(PUT('"another text."'));
    await page.until("document.getElementById('scrub').max === '2'");
    await page.eval(SELECT_TEXT(500));
    await page.eval("(document.getElementById('src').scrollTop = 100, true)");
    await page.eval(CLICK("h-back"));
    assert.deepEqual([await page.eval(TEXT) === first, await page.eval(PLACE)], [true, [500, 500, 100]], "the cursor and the scroll place stay");

    await page.eval("(document.getElementById('src').focus(), true)");
    await page.command("undo");
    const endOfChangedLine = changed.indexOf("\n", changedLine) + 1;
    assert.deepEqual([await page.eval(TEXT) === changed, (await page.eval(PLACE)).slice(0, 2)], [true, [endOfChangedLine, endOfChangedLine]], "the cursor goes to the end of the lines that came back");
    await page.press("x");
    assert.equal(await page.eval(TEXT), changed.slice(0, endOfChangedLine) + "x" + changed.slice(endOfChangedLine));

    const whole = lines("two");
    await page.eval(SELECT_TEXT(0, changed.length + 1));
    await page.eval(PUT(whole.replace("skillflow 1.0", "skillflow  1.0").trimEnd()));
    const typed = await page.eval(TEXT);
    await page.eval(CLICK("h-back"));
    await page.eval("(document.getElementById('src').focus(), true)");
    await page.command("undo");
    assert.equal(await page.eval(TEXT), typed);
    const [start, end, top] = await page.eval(PLACE), firstLineInView = Math.round(top / 20);
    assert.deepEqual([start, end], [typed.split("\n").slice(0, firstLineInView).join("\n").length, start], "the whole text came back: the cursor is at the first line in view");
    assert.ok(start < typed.length / 2);
  });

  test("editor: Chrome types a long text slowly, so a step of the history types only the lines that differ", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-long");
    const line = (index) => `step s${index} by=llm "The words of step ${index}."\n`, long = "skillflow 1.0\n" + Array.from({length: 150}, (_, index) => line(index)).join("");
    const [oneLine, allLines] = await page.eval(`(() => { const area = document.body.appendChild(document.createElement("textarea")), bestOfFive = (text) => Math.min(...Array.from({length: 5}, () => { area.value = ""; area.focus(); const start = performance.now(); document.execCommand("insertText", false, text); return performance.now() - start; }));
      const best = ${JSON.stringify([line(1), long])}.map(bestOfFive);
      area.remove(); return best; })()`);
    assert.ok(allLines > 10 * oneLine, `Chrome typed one line in ${oneLine} ms and 151 lines in ${allLines} ms`);
    await page.eval(TYPE(long));
    await page.until("document.getElementById('scrub').max === '1'");
    await sleep(PAUSE_THAT_ENDS_A_RUN_MS);
    await page.eval(TYPE(long.replace("step 70.", "step seventy.")));
    await page.eval("(window.__typed = [], document.execCommand = (name, ui, text) => { window.__typed.push(text); return Document.prototype.execCommand.call(document, name, ui, text); }, true)");
    await page.eval(CLICK("h-back"));
    assert.deepEqual([await page.eval(TEXT) === long, await page.eval("window.__typed")], [true, [line(70)]]);
  });

  test("editor: a } from a phone keyboard, which sends no key, goes one level back; Enter that ends an IME composition adds no line", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-keys");
    await page.eval(SET("phase a {\n\t", "phase a {\n\t".length));
    await page.eval("(window.__keys = 0, document.addEventListener('keydown', () => { window.__keys++; }, true), true)");
    await page.ime("}");
    assert.deepEqual([await page.eval(TEXT), await page.eval("window.__keys")], ["phase a {\n}", 0]);
    const ENTER = (isComposing) => `document.getElementById('src').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true, isComposing: ${isComposing}}))`;
    assert.deepEqual([await page.eval(ENTER(true)), await page.eval(TEXT)], [true, "phase a {\n}"], "the browser keeps the key");
    assert.deepEqual([await page.eval(ENTER(false)), await page.eval(TEXT)], [false, "phase a {\n}\n"]);
  });

  test("editor: the fields of a template: each frame is on its word, also after wide characters; a screen reader hears a new field once; a template in a field starts its own fields", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await sourceOnly("sf-fields");
    const START = "skillflow 1.0\n\nphase a {\n\t";
    await page.eval(SET(START + "\n}\n", START.length));
    await page.eval(PUT("st"));
    assert.equal(await page.eval(ACTIVE_ITEM), "step", "the text field names the selected item of the list");
    await page.press("Enter");
    assert.deepEqual([await page.eval(PICKED), await page.eval(FIELDS)], ["name", [1, 2, "1/3 · Tab or Enter: next"]]);
    assert.equal(await page.eval("document.getElementById('flds').getAttribute('aria-hidden')"), "true");
    assert.equal(await page.eval(SAID), "Field 1 of 3, name. Tab or Enter: next, Escape: end. ");

    for (const name of ["lint", "名前", "🙂🙂", "e\u0301"]) {
      await page.eval(PUT(name));
      await page.press("Tab");
      assert.equal(await page.eval(PICKED), "llm", name);
      await page.eval(FRAMES_AT_REST);
      const from = await page.eval(CURSOR), word = await page.eval(DRAWN_TEXT(from, from + 3)), frame = await page.eval(BOX("#flds .fld.now"));
      near(frame.left + 3, word.left, `the left edge after ${name}`);
      near(frame.right - 3, word.right, `the right edge after ${name}`);
      near(frame.middle, word.middle, `the height after ${name}`, 2);
      near((await page.eval(BOX("#pop"))).left, word.left, `the list after ${name}`);
      assert.equal(await page.eval(SAID), "Field 2 of 3, llm. Tab or Enter: next, Escape: end. 3 suggestions. llm, the model acts", "the field before the list");
      await page.press("ArrowDown");
      assert.deepEqual([await page.eval(SAID), await page.eval(ACTIVE_ITEM)], ["3 suggestions. code, a script acts", "code"], "the field is said once");
      await page.press("Tab", 8);
    }
    assert.equal(await page.eval(ACTIVE_ITEM), null, "no list, no active item");
    const FONT_SIZE = "getComputedStyle(document.getElementById('src')).fontSize", wideFont = await page.eval(FONT_SIZE);
    await page.press("Tab");
    for (const width of [740, 1400]) {
      await page.resizeAndKeepWhatThePageBuilt(width, 900);
      await page.until(`innerWidth === ${width} && (${FONT_SIZE} === '${wideFont}') === ${width === 1400}`);
      await page.eval("new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
      const from = await page.eval(CURSOR), word = await page.eval(DRAWN_TEXT(from, from + 3)), frame = await page.eval(BOX("#flds .fld.now"));
      near(frame.left + 3, word.left, `the left edge in the font of a window of ${width} px`);
      near((await page.eval(BOX("#pop"))).left, word.left, `the list in a window of ${width} px`);
    }
    await page.press("Tab", 8);
    await page.eval(SELECT_TEXT(0));
    assert.deepEqual(await page.eval(FIELDS), [0, 0, null], "no frame while the cursor is outside the field to fill");

    await page.eval(SET(START + "\n}\n", START.length));
    await page.eval(PUT("st"));
    await page.press("Enter");
    await page.press("Escape");
    assert.deepEqual(await page.eval(FIELDS), [0, 0, null]);
    await page.press("Tab");
    assert.equal(await page.eval("document.activeElement.id"), "src", "Escape ended the fields, so the next Tab stays in the text");
    assert.equal(await page.eval(TEXT), START + 'step \t by=llm "what the step does"\n}\n');

    await page.eval(SET("skillflow 1.0\n\n", "skillflow 1.0\n\n".length));
    await page.eval(PUT("ph"));
    await page.press("Enter");
    await page.press("Tab");
    assert.deepEqual(await page.eval(FIELDS), [1, 1, "2/2 · Shift+Enter: done"]);
    await page.eval(PUT("st"));
    await page.press("Enter");
    assert.deepEqual([await page.eval(PICKED), await page.eval(FIELDS)], ["name", [1, 2, "1/3 · Tab or Enter: next"]], "the fields of the phase are over");

    await page.eval(SET("skillflow 1.0\nstep a ", "skillflow 1.0\nstep a ".length));
    await page.eval(PUT("b"));
    await page.press("Enter");
    assert.deepEqual([await page.eval(TEXT), await page.eval(LIST)], ["skillflow 1.0\nstep a by=", ["llm", "code", "human"]], "by= from the list opens its values");
  });

  test("vim: Escape in a field of a template ends the fields and stays in Insert mode; a mark of a search is on its word and draws no line again", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("sf-vim");
    try {
      await page.eval(SUGGESTIONS_AS_YOU_TYPE(true));
      await page.eval(SET("skillflow 1.0\n", "skillflow 1.0\n".length));
      await vim(page, "ist<CR>");
      assert.deepEqual([await page.eval(LIST), await page.eval(FIELDS)], [null, [1, 2, "1/3 · Tab or Enter: next"]]);
      await vim(page, "<Esc>");
      assert.deepEqual([await page.eval(MODE), await page.eval(FIELDS)], ["INSERT", [0, 0, null]]);
      await vim(page, "<Esc>");
      assert.equal(await page.eval(MODE), "NORMAL");

      await page.eval(SET(VT, 0));
      await page.eval(SELECT_TEXT(0));
      await page.until("document.documentElement.dataset.status === 'fail'");
      await page.eval("(document.querySelector('#hl .l').drawnBefore = true)");
      await vim(page, "/beta<CR>");
      await page.until("document.querySelectorAll('#decor .d-match').length === 1");
      const word = await page.eval(DRAWN_TEXT(VT.indexOf("beta"), VT.indexOf("beta") + 4)), mark = await page.eval(BOX("#decor .d-match"));
      near(mark.left, word.left, "the left edge");
      near(mark.right, word.right, "the right edge");
      near(mark.middle, word.middle, "the height", 2);
      assert.equal(await page.eval("document.querySelector('#hl .l').drawnBefore"), true);
    } finally { await close(); }
  });
});
