import assert from "node:assert/strict";
import {inChrome, MODE, SET, sleep, SUGGESTIONS_AS_YOU_TYPE, test, TEXT, unavailable, vim, vimCases, vimEditor, VIM_OFF, VIM_ON} from "./browser.mjs";

const PASTE = (text) => `(() => { const area = document.getElementById('src'); area.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true}));
  if (area.dispatchEvent(new InputEvent('beforeinput', {inputType: 'insertFromPaste', data: ${JSON.stringify(text)}, bubbles: true, cancelable: true}))) document.execCommand('insertText', false, ${JSON.stringify(text)}); return true; })()`;
const FIELD_TO_FILL = "document.querySelectorAll('#flds .fld.now').length";
const COMMAND_LINE = "(() => { const line = document.getElementById('vim-cmd'); return line.hidden ? null : line.textContent; })()";
const DRAWN_TEXT = (from, to) => `(() => { const text = document.getElementById('src').value, line = text.slice(0, ${from}).split('\\n').length - 1, start = text.lastIndexOf('\\n', ${from} - 1) + 1;
  const range = document.createRange(), nodes = document.createTreeWalker(document.querySelectorAll('#hl .l')[line], NodeFilter.SHOW_TEXT);
  for (let at = start, node; (node = nodes.nextNode()); at += node.length) {
    if (${from} >= at && ${from} < at + node.length) range.setStart(node, ${from} - at);
    if (${to} > at && ${to} <= at + node.length) { range.setEnd(node, ${to} - at); break; }
  }
  const box = range.getBoundingClientRect(); return [box.left, box.right]; })()`;
const MARKS = (kind) => `[...document.querySelectorAll('#decor .d-${kind}')].map((mark) => { const box = mark.getBoundingClientRect(); return [box.left, box.right]; })`;
const WHOLE_WORD_MARKED = (times) => `[...document.querySelectorAll('#decor .d-match')].filter((mark) => parseFloat(mark.style.width) > "bet".length + 0.5).length === ${times}`;
const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} is not within 1 px of ${want}`);

inChrome("Vim over the text field", () => {
  test("vim: a mark of a search, a line of a Visual Block, and a cursor of its Insert mode are on their letters, also after a tab and wide characters; a cursor move measures nothing, and a new text costs one layout", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-marks");
    try {
      for (const before of ["ab", "\t", "名前", "🙂🙂", "e\u0301", "é—", "名\t前"]) {
        await t.test(JSON.stringify(before), async () => {
          const text = `${before}beta\n${before}beta\n`, second = text.indexOf("beta", 6 + before.length);
          await vim(page, "<Esc><Esc>");
          await page.eval(SET(text, 0));
          await vim(page, "/beta<CR>");
          await page.until(WHOLE_WORD_MARKED(2));
          const marks = await page.eval(MARKS("match")), word = await page.eval(DRAWN_TEXT(second, second + 4));
          near(marks[1][0], word[0], "the left edge of a match");
          near(marks[1][1], word[1], "the right edge of a match");
          await vim(page, ":noh<CR>");
          await page.eval(SET(text, before.length));
          await vim(page, "<C-v>jl");
          const [block] = await page.eval(MARKS("sel")), first = await page.eval(DRAWN_TEXT(before.length, before.length + 2));
          near(block[0], first[0], "the left edge of the block");
          near(block[1], first[1], "the right edge of the block");
          await vim(page, "I");
          const [caret] = await page.eval(MARKS("caret"));
          near(caret[0], word[0], "the cursor on the other line");
        });
      }
      await vim(page, "<Esc><Esc>");
      await page.eval(SET("名前beta\n".repeat(20), 0));
      await vim(page, "/beta<CR>");
      await page.until(WHOLE_WORD_MARKED(20));
      await page.eval("(() => { window.__measured = 0; const append = Element.prototype.append; Element.prototype.append = function (...nodes) { if (nodes[0]?.style?.visibility === 'hidden') window.__measured++; return append.apply(this, nodes); }; return true; })()");
      await vim(page, "nnjk");
      assert.equal(await page.eval("window.__measured"), 0);
      await vim(page, ":noh<CR>");
      await page.eval(SET(Array.from({length: 20}, (_, line) => `名${line}beta\n`).join(""), 0));
      await vim(page, "/beta<CR>");
      await page.until(WHOLE_WORD_MARKED(20));
      const layouts = await page.eval("window.__measured"), drawsForFourLettersAndEnter = 5;
      assert.ok(layouts > 0 && layouts <= drawsForFourLettersAndEnter, `one layout measures all the lines of a draw, and not ${layouts}`);
    } finally { await close(); }
  });

  test("vim: u puts the cursor at the start of the change and works inside a macro; a prompt, a change from outside, and the browser's own Undo each end the change before", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-undo");
    const start = async (text, at) => { await vim(page, "<Esc><Esc>"); await page.eval(SET(text, at)); };
    try {
      await vimCases(t, page, [["cursor after u", 0, "wd$ggu", 6, "alpha beta"], ["cursor after Ctrl+r", 0, "wdwu0<C-r>", 6, "alpha beta gamma"],
        ["u in a macro after an edit of the macro", 0, "qaxuq@a", "abc", "abc"], ["an edit after u in a macro", 0, "qaxulxq@a", "ac", "abcd"],
        ["the change after a prompt is a change of its own", 0, ":s/a/z/gc<CR>yyxu", "zz", "aa"]]);
      await t.test("a change from outside is a change of its own", async () => {
        await start("a  b", 0);
        await vim(page, "x");
        await page.eval("(document.getElementById('src').setSelectionRange(0, 0), document.execCommand('insertText', false, 'out'), true)");
        await vim(page, "x");
        assert.equal(await page.eval(TEXT), "out b");
        const seen = [];
        for (let i = 0; i < 3; i++) { await vim(page, "u"); seen.push(await page.eval(TEXT)); }
        assert.deepEqual(seen, ["out  b", "  b", "a  b"]);
      });
      await t.test("the browser's own Undo ends the change that grows", async () => {
        await start("x", 0);
        await vim(page, "Aab");
        await page.command("undo");
        const afterUndo = await page.eval(TEXT);
        await vim(page, "cd<Esc>");
        await vim(page, "u");
        assert.equal(await page.eval(TEXT), afterUndo);
      });
      await t.test("u takes no more steps of the browser than its change has edits, when the browser's Undo and Redo went past it", async () => {
        await start("abcdef", 0);
        await vim(page, "xxxx");
        for (let i = 0; i < 3; i++) await page.command("undo");
        assert.equal(await page.eval(TEXT), "bcdef");
        await page.eval("(document.getElementById('src').setSelectionRange(0, 3), document.execCommand('delete'), true)");
        await vim(page, "u");
        await page.command("redo");
        assert.equal(await page.eval(TEXT), "ef", "the text after the fourth x, one step of the browser from the text after the first");
        await vim(page, "u");
        assert.equal(await page.eval(TEXT), "bcdef");
      });
    } finally { await close(); }
  });

  test("vim: a paste in Normal mode goes in and Insert mode is on; a paste with CRLF keeps the cursors of a Visual Block in place", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-paste");
    const start = async (text, at = 0) => { await vim(page, "<Esc><Esc>"); await page.eval(SET(text, at)); };
    try {
      await start("abc");
      await page.eval(PASTE("XY"));
      assert.deepEqual([await page.eval(TEXT), await page.eval(MODE)], ["aXYbc", "INSERT"]);
      await vim(page, "Z<Esc>");
      assert.deepEqual([await page.eval(TEXT), await page.eval(MODE)], ["aXYZbc", "NORMAL"]);
      for (const [pasted, want] of [["1\r\n2", "1Zabc\n2Zdef"], ["1\r\n2\r\n3", "1\n2\n3Zabc\n1\n2\n3Zdef"], ["1\r2", "1Zabc\n2Zdef"]]) {
        await start("abc\ndef");
        await vim(page, "<C-v>jI");
        await page.eval(PASTE(pasted));
        await vim(page, "Z<Esc>");
        assert.equal(await page.eval(TEXT), want, JSON.stringify(pasted));
      }
    } finally { await close(); }
  });

  test("vim: Backspace in Replace mode after a change from outside gives no old text back; . repeats a Backspace that moved before the run, and a Delete of Insert mode", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-replace");
    try {
      await page.eval(SET("abcdef", 0));
      await vim(page, "RXY");
      await page.eval("(document.getElementById('src').setSelectionRange(0, 0), document.execCommand('insertText', false, 'out '), document.getElementById('src').setSelectionRange(2, 2), true)");
      await sleep(50);
      await vim(page, "<BS><Esc>");
      assert.equal(await page.eval(TEXT), "out XYcdef");
      await vimCases(t, page, [["a Backspace before the run", 2, "RX<BS><BS>Y<Esc>$.", "aYcdefYh", "abcdefgh"], ["typing after a Backspace of the run", 0, "RXY<BS>Z<Esc>l.", "XZXZefgh", "abcdefgh"], ["a Delete in Insert mode", 0, "iX<Del><Esc>l.", "XXcdef", "abcdef"]]);
    } finally { await close(); }
  });

  test("vim: Delete in a Visual Block stops at the end of each line; Tab in Normal mode leaves the text field; Vim off and on again forgets a Visual Block", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-keys");
    try {
      await vimCases(t, page, [["Delete at the end of a line of a Visual Block", 3, "<C-v>kI<Del><Esc>", "a\na\nc", "a\nab\nc"]]);
      await page.eval(SET("abc\ndef", 0));
      await vim(page, "<C-v>jI");
      assert.equal((await page.eval(MARKS("caret"))).length, 1);
      await page.eval(VIM_OFF);
      await page.eval(VIM_ON);
      await vim(page, "iX");
      assert.deepEqual([await page.eval(TEXT), await page.eval(MARKS("caret"))], ["Xabc\ndef", []]);
      await vim(page, "<Esc>");
      await page.eval(SET("a\na\nc", 0));
      await vim(page, "l");
      await page.press("Tab");
      assert.deepEqual([await page.eval(TEXT), await page.eval("document.activeElement.id === 'src'")], ["a\na\nc", false]);
    } finally { await close(); }
  });

  test("vim: recording @a stays in the command line until q; Ctrl+[ and Ctrl+C end the fields of a template before Insert mode, as Escape does", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {page, close} = await vimEditor("vim-adapter-message");
    try {
      await page.eval(SET("abc", 0));
      await vim(page, "qa");
      assert.deepEqual([await page.eval(COMMAND_LINE), await page.eval(MODE)], ["recording @a", "NORMAL · recording @a"]);
      await vim(page, "xl");
      assert.equal(await page.eval(COMMAND_LINE), "recording @a");
      await vim(page, "q");
      assert.deepEqual([await page.eval(COMMAND_LINE), await page.eval(MODE)], [null, "NORMAL"]);
      for (const key of ["<C-[>", "<C-c>"]) {
        await page.eval(SUGGESTIONS_AS_YOU_TYPE(true));
        await page.eval(SET("skillflow 1.0\n", "skillflow 1.0\n".length));
        await vim(page, "ist<CR>");
        await page.eval("(() => { const area = document.getElementById('src'); area.setSelectionRange(area.selectionStart, area.selectionStart); return true; })()");
        assert.equal(await page.eval(FIELD_TO_FILL), 1);
        await vim(page, key);
        assert.deepEqual([await page.eval(MODE), await page.eval(FIELD_TO_FILL)], ["INSERT", 0], key);
        await vim(page, key);
        assert.equal(await page.eval(MODE), "NORMAL", key);
      }
    } finally { await close(); }
  });
});
