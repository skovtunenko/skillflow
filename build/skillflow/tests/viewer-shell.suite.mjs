import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {block, CLICK, COMMENT_LINES, COMMENT_NODE, DRAWN, editor, EXAMPLE, fresh, inChrome, MODIFIER, PICK, render, SELECT, sleep, STATUS, test, tmp, TYPE, unavailable, url, withBlock} from "./browser.mjs";
import {SKILL} from "./skill-path.mjs";

const REVIEW = "window.skillflow.review()";
const DIALOG = "document.querySelector('.rvdlg').open ? document.querySelector('#rvdlg-h').textContent : null";
const TOAST = "document.querySelector('.toast.on')?.textContent ?? null";
const STATE = "document.querySelector('.sstat').dataset.state";
const TIP_OF_THE_STATUS = "document.querySelector('.sstat').dataset.tip";
const IN_DIALOG = (label) => `([...document.querySelectorAll('.rvdlg .btn')].find((button) => button.textContent === ${JSON.stringify(label)}).click(), true)`;
const DELETE_ON = (card, words) => `(() => { [...document.querySelectorAll('.node')].find((node) => node.querySelector('.nm')?.textContent === ${JSON.stringify(card)}).click();
  [...document.querySelectorAll('.panel .cmt')].find((row) => row.textContent.includes(${JSON.stringify(words)})).querySelector('[aria-label="Delete this comment"]').click(); return true; })()`;
const SLOTS = "Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith('skillflow-comments:')))";
const PUT_IN_STORAGE = (key, value) => `(localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(typeof value === "string" ? value : JSON.stringify(value))}), true)`;
const SAVE_TO = (name) => `(window.__writes = window.__writes ?? [], window.skillflow.saveTo({name: ${JSON.stringify(name)}, createWritable: async () => ({write: async (text) => { window.__writes.push(text); }, close: async () => {}})}).then(() => true))`;
const PRESS_SAVE = "(document.querySelector('.savebtn').click(), true)";
const FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
const BOX = (selector) => `(({left, right, top, bottom, width, height}) => ({left, right, top, bottom, width, height}))(document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect())`;
const middle = ({left, right, top, bottom}) => [(left + right) / 2, (top + bottom) / 2];
const BLOCKED_STORAGE = "Object.defineProperty(window, 'localStorage', {get() { throw new DOMException('Access is denied for this document.', 'SecurityError'); }});";
const A_PRESS_WITHOUT_WHICH_CHROME_ASKS_NOTHING = async (page) => { for (const type of ["mousePressed", "mouseReleased"]) await page.mouse(type, 300, 300); };

const AT = "2025-03-04T05:06:07.000Z", LATER = "2025-03-04T06:00:00.000Z";
const nodeComment = (id, words, more = {}) => ({id, on: "node", anchor: "step:draft", kind: "step", name: "draft", text: "", line: 21, intents: [], words, created: AT, at: AT, ...more});
const embedded = (html) => JSON.parse(block(html).replaceAll("\\u003c", "<"));
const wordsOf = (review) => [...review.matchAll(/<words>(.*?)<\/words>/g)].map((match) => match[1]).sort();
const placesOf = (review) => Object.fromEntries([...review.matchAll(/<comment ([^>]*)>[\s\S]*?<words>(.*?)<\/words>/g)].map(([, head, words]) => {
  const attribute = (name) => new RegExp(` ${name}="([^"]*)"`).exec(head)?.[1] ?? null;
  return [words, [attribute("status"), attribute("lines") ?? attribute("line"), attribute("name")]];
}));

function pageFile(name, {flow = EXAMPLE, script = "", comments = null} = {}) {
  const file = render(tmp, flow, name);
  let html = fs.readFileSync(file, "utf8");
  if (script) html = html.replace("<head>", () => `<head><script>${script}</script>`);
  if (comments) html = withBlock(html, JSON.stringify(comments));
  fs.writeFileSync(file, html);
  return file;
}
const openPage = async (name, options) => (await fresh()).open(url(pageFile(name, options)));
const slotOfAFreshPage = async (page) => {
  await page.eval(COMMENT_NODE("draft", "to learn the key"));
  const [key] = Object.keys(await page.eval(SLOTS));
  await page.eval("(localStorage.clear(), true)");
  return key;
};

inChrome("the frame of the page, its comments and its saves", () => {
  test("comments: the stored form of a comment on a card and on lines, and the name of its slot", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-form");
    await page.eval(COMMENT_NODE("draft", "on the card"));
    await page.eval(SELECT(11, 12));
    await page.eval(COMMENT_LINES("on the lines", "Wrong"));
    await page.eval("(document.getElementById('vt-graph').click(), [...document.querySelectorAll('.node')].find((node) => node.querySelector('.nm')?.textContent === 'draft').click(), document.querySelector('.panel .cmt .resolve').click(), true)");
    const slots = Object.entries(await page.eval(SLOTS));
    assert.equal(slots.length, 1);
    const [key, text] = slots[0], slot = JSON.parse(text);
    assert.match(key, /^skillflow-comments:vs-form\/flow\.kdl#fresh:[a-z0-9]+$/);
    const [card, lines] = slot.comments;
    for (const time of [card.created, card.at, card.resolved, lines.created, lines.at]) assert.match(time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/, "UTC");
    assert.equal(card.at, card.resolved, "a resolve is a change");
    assert.ok(slot.updatedAt >= Date.parse(card.at));
    const stable = text.replaceAll(/"\d{4}-[^"]*Z"/g, '"TIME"').replaceAll(/"id":"c\w+"/g, '"id":"ID"').replace(/"updatedAt":\d+/, '"updatedAt":1');
    assert.equal(stable, `{"v":2,"rev":3,"savedRev":0,"savedAt":0,"updatedAt":1,"from":null,"copy":null,"base":"${key.split("#")[1]}","comments":[`
      + '{"id":"ID","on":"node","anchor":"step:draft","kind":"step","name":"draft","text":"","line":21,"intents":[],"words":"on the card","created":"TIME","at":"TIME","resolved":"TIME"},'
      + '{"id":"ID","on":"lines","from":11,"to":12,"quote":"\\tstep collect-changes by=code file=\\"scripts/collect.sh\\" {\\n\\t\\ttools gh","anchor":"step:collect-changes","kind":"step","name":"collect-changes","text":"","intents":["Wrong"],"words":"on the lines","created":"TIME","at":"TIME"}]}');
    await page.reload();
    assert.equal((await page.eval(SLOTS))[key], text, "a reload changes nothing");
  });

  test("comments: a damaged slot stops nothing and the next comment repairs it; the slot of version 0.4 is another copy, offered and not shown", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-damaged"), key = await slotOfAFreshPage(page);
    for (const damaged of ['{"v":2,"comments":[{"id"', "null", '"text"', "7", '{"v":2,"rev":"x","comments":{"a":1}}']) {
      await page.eval(PUT_IN_STORAGE(key, damaged));
      await page.reload();
      assert.deepEqual([await page.eval(DIALOG), wordsOf(await page.eval(REVIEW))], [null, []], damaged);
      await page.eval(COMMENT_NODE("draft", "after the damage"));
      await page.reload();
      assert.deepEqual(wordsOf(await page.eval(REVIEW)), ["after the damage"], damaged);
    }
    await page.eval("(localStorage.clear(), true)");
    const keyOfVersion04 = key.split("#")[0];
    for (const old of [[nodeComment("c04", "from version 0.4")], {v: 1, comments: [nodeComment("c04", "from version 0.4")]}]) {
      await page.eval(PUT_IN_STORAGE(keyOfVersion04, old));
      await page.reload();
      assert.deepEqual([await page.eval(DIALOG), wordsOf(await page.eval(REVIEW))], ["This browser has 1 other comment on this flow", []]);
    }
    await page.eval(IN_DIALOG("Add to this page"));
    assert.deepEqual(wordsOf(await page.eval(REVIEW)), ["from version 0.4"]);
    await page.reload();
    assert.deepEqual([await page.eval(DIALOG), wordsOf(await page.eval(REVIEW))], [null, ["from version 0.4"]]);
  });

  test("comments: two versions of one saved file in two tabs keep their own comments, on the screen, in the browser and after a reload", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const [a, b] = [nodeComment("ca", "in both versions"), nodeComment("cb", "only in the newer version")], at = Date.now() - 9000;
    const version = (savedAt, comments) => ({v: 2, rev: 1, savedRev: 1, savedAt, updatedAt: savedAt, from: null, copy: "k1", base: "file:k1", comments});
    const file = pageFile("vs-versions", {comments: version(at, [a])}), newer = file.replace(".html", "-newer.html");
    fs.writeFileSync(newer, withBlock(fs.readFileSync(file, "utf8"), JSON.stringify(version(at + 1000, [a, b]))));
    const chrome = await fresh(), tabs = [await chrome.open(url(file)), await chrome.open(url(newer))], words = async (tab) => wordsOf(await tab.eval(REVIEW));
    await tabs[0].eval(COMMENT_NODE("draft", "typed in the older tab"));
    await sleep(300);
    const older = ["in both versions", "typed in the older tab"];
    assert.deepEqual([await words(tabs[0]), await words(tabs[1])], [older, ["in both versions", "only in the newer version"]]);
    await tabs[1].eval(COMMENT_NODE("draft", "typed in the newer tab"));
    await sleep(300);
    const newest = ["in both versions", "only in the newer version", "typed in the newer tab"];
    assert.deepEqual([await words(tabs[0]), await words(tabs[1])], [older, newest]);
    assert.deepEqual(embedded(await tabs[1].eval("window.skillflow.saved()")).comments.map((comment) => comment.words).sort(), newest, "the file that a save writes");
    for (const tab of tabs) await tab.reload();
    assert.deepEqual([await words(tabs[0]), await words(tabs[1])], [older, newest], "after a reload");
  });

  test("comments: a page saved before copies had ids keeps one slot, named by its last change", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const saved = Date.now() - 1000, page = await openPage("vs-no-copy-id", {comments: {v: 2, rev: 1, savedRev: 1, savedAt: saved, updatedAt: 1700000000000, comments: [nodeComment("c1", "in the file")]}});
    assert.equal(await page.eval("window.skillflow.copyId()"), "u1700000000000");
    await page.eval(COMMENT_NODE("draft", "added here"));
    assert.deepEqual(Object.keys(await page.eval(SLOTS)), ["skillflow-comments:vs-no-copy-id/flow.kdl#file:u1700000000000"]);
    await page.reload();
    assert.deepEqual([await page.eval(DIALOG), wordsOf(await page.eval(REVIEW))], [null, ["added here", "in the file"]]);
  });

  test("comments: the status names the save of the page's own file, never one that only the browser's slot tells of", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-own-save"), key = await slotOfAFreshPage(page);
    await page.eval(PUT_IN_STORAGE(key, {v: 2, rev: 4, savedRev: 4, savedAt: Date.now() - 1000, updatedAt: Date.now() - 1000, from: null, copy: null, base: key.split("#")[1], comments: [nodeComment("c1", "in the browser")]}));
    await page.reload();
    assert.deepEqual([wordsOf(await page.eval(REVIEW)), await page.eval(STATUS), await page.eval(STATE)], [["in the browser"], "Not saved to a file yet", "warn"]);
  });

  test("comments: before a tab writes, it takes what another tab wrote: additions, later edits and deletions; its own additions and deletions stay; an older write changes nothing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-merge"), key = await slotOfAFreshPage(page), now = Date.now();
    const slot = (updatedAt, comments) => ({v: 2, rev: 1, savedRev: 0, savedAt: 0, updatedAt, from: null, copy: null, base: key.split("#")[1], comments});
    const first = [nodeComment("c1", "first words"), nodeComment("c2", "deleted there"), nodeComment("c3", "deleted here"), nodeComment("c4", "newer here", {at: LATER})];
    await page.eval(PUT_IN_STORAGE(key, slot(now - 9000, first)));
    await page.reload();
    const WRITE_WITHOUT_A_STORAGE_EVENT_IN_THIS_TAB = PUT_IN_STORAGE;
    await page.eval(WRITE_WITHOUT_A_STORAGE_EVENT_IN_THIS_TAB(key, slot(now - 5000, [nodeComment("c1", "edited there", {at: LATER, resolved: LATER, intents: ["Wrong"]}), nodeComment("c3", "deleted here"), nodeComment("c4", "older there"), nodeComment("c5", "added there")])));
    await page.eval(DELETE_ON("draft", "deleted here"));
    const kept = JSON.parse((await page.eval(SLOTS))[key]);
    assert.deepEqual(kept.comments.map(({id, words, resolved, intents}) => [id, words, resolved ?? null, intents]),
      [["c1", "edited there", LATER, ["Wrong"]], ["c4", "newer here", null, []], ["c5", "added there", null, []]]);
    await page.until("document.querySelectorAll('.panel .cmt').length === 3");
    await page.eval(WRITE_WITHOUT_A_STORAGE_EVENT_IN_THIS_TAB(key, slot(now - 9000, [])));
    await page.eval(COMMENT_NODE("draft", "added here"));
    const four = JSON.parse((await page.eval(SLOTS))[key]);
    assert.deepEqual(four.comments.map(({words}) => words), ["edited there", "newer here", "added there", "added here"]);
    await page.eval(WRITE_WITHOUT_A_STORAGE_EVENT_IN_THIS_TAB(key, {...four, updatedAt: four.updatedAt + 1, comments: [...four.comments, nodeComment("c6", "at the same time there")]}));
    await page.eval(COMMENT_NODE("draft", "at the same time here"));
    assert.deepEqual(JSON.parse((await page.eval(SLOTS))[key]).comments.map(({words}) => words), ["edited there", "newer here", "added there", "added here", "at the same time here", "at the same time there"], "both tabs added one: neither is lost");
    await page.eval(WRITE_WITHOUT_A_STORAGE_EVENT_IN_THIS_TAB(key, {...slot(Date.now() + 9000, []), base: "fresh:other"}));
    await page.eval(COMMENT_NODE("draft", "after a slot of another page"));
    assert.equal(JSON.parse((await page.eval(SLOTS))[key]).comments.length, 7, "a slot that names another page is no other tab of this one");
  });

  test("comments: a change taken from another tab leaves the saved file behind and carries that tab's time; damaged text from it changes nothing", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const saved = Date.now() - 60000, inFile = {v: 2, rev: 1, savedRev: 1, savedAt: saved, updatedAt: saved, from: null, copy: "copy1", comments: [nodeComment("c1", "in the file")]};
    const page = await openPage("vs-other-tab", {comments: inFile}), key = "skillflow-comments:vs-other-tab/flow.kdl#file:copy1";
    assert.equal(await page.eval(STATE), "ok");
    const HEAR = (value) => `(window.dispatchEvent(new StorageEvent('storage', {key: ${JSON.stringify(key)}, newValue: ${JSON.stringify(value)}})), new Promise((done) => setTimeout(() => done(true), 50)))`;
    for (const nothing of ["{", null, "[]", JSON.stringify({...inFile, updatedAt: Date.now(), base: "file:copy2", comments: []})]) await page.eval(HEAR(nothing));
    assert.deepEqual([await page.eval(STATE), wordsOf(await page.eval(REVIEW)), await page.eval(TOAST)], ["ok", ["in the file"], null]);
    const there = saved + 30000;
    await page.eval(HEAR(JSON.stringify({...inFile, rev: 2, from: saved, base: "file:copy1", updatedAt: there, comments: [...inFile.comments, nodeComment("c2", "from the other tab")]})));
    assert.deepEqual([await page.eval(STATE), wordsOf(await page.eval(REVIEW)), await page.eval(TOAST)], ["warn", ["from the other tab", "in the file"], "Comments updated from another tab of this page."]);
    assert.equal(embedded(await page.eval("window.skillflow.saved()")).updatedAt, there);
  });

  test("comments: in a file from a computer whose clock runs ahead, a new change is still the newest one, here and in another tab", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const ahead = Date.now() + 3600000;
    const file = pageFile("vs-clock", {comments: {v: 2, rev: 1, savedRev: 1, savedAt: ahead, updatedAt: ahead, copy: "copy1", comments: [nodeComment("c1", "in the file")]}});
    const browser = await fresh(), here = await browser.open(url(file)), there = await browser.open(url(file));
    await here.eval(COMMENT_NODE("draft", "first"));
    await there.until(`${REVIEW}.includes('first')`, 5000);
    await there.eval(COMMENT_NODE("publish", "second"));
    await here.until(`${REVIEW}.includes('second')`, 5000);
    const [slot] = Object.values(await here.eval(SLOTS)).map((text) => JSON.parse(text));
    assert.equal(slot.updatedAt, ahead + 2);
    await here.reload();
    assert.deepEqual(wordsOf(await here.eval(REVIEW)), ["first", "in the file", "second"]);
  });

  test("comments: a comment on lines goes to its text: at the old lines, else the copy in its card that is nearest to the card's start; never to another card while its own exists", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = ["skillflow 1.0", 'step a by=llm """', "    twin", "    middle", "    twin", "    far", "    twin", '    """', 'step b by=llm """', "    only in b", "    twin", '    """', ""].join("\n");
    const onLines = (words, from, quote, name) => ({id: words.replaceAll(" ", "-"), on: "lines", from, to: from + quote.split("\n").length - 1, quote, anchor: name && `step:${name}`, kind: name ? "step" : "", name: name ?? "", text: "", intents: [], words, created: AT, at: AT});
    const page = await openPage("vs-places", {flow, comments: [
      onLines("old lines", 5, "    twin", "a"), onLines("old lines are gone", 40, "    twin", "a"), onLines("two lines", 40, "    far\n    twin", "a"),
      onLines("text only in another card", 10, "    only in b", "a"), onLines("card gone, one copy", 30, "    only in b", "gone"),
      onLines("card gone, copies", 5, "    twin", "gone"), onLines("no text", 5, "    nowhere", "gone")]});
    assert.deepEqual(placesOf(await page.eval(REVIEW)), {
      "old lines": ["found", "5-5", "a"], "old lines are gone": ["moved", "3-3", "a"], "two lines": ["moved", "6-7", "a"],
      "text only in another card": ["changed", "10-10", "a"], "card gone, one copy": ["moved", "10-10", "b"],
      "card gone, copies": ["lost", "5-5", "gone"], "no text": ["lost", "5-5", "gone"]});
  });

  test("comments: lines belong to the card that starts last before them, a branch to its decision, and lines after the context to no card", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = 'skillflow 1.0\ncontext {\n    invariant "Ask first."\n    input tag "The tag."\n}\n\ndecide mode "Which?" by=llm {\n    when one {\n        step a by=llm\n    }\n    when two {\n        end "two"\n    }\n}\nstep b by=llm\n';
    const page = await openPage("vs-owners", {flow}), owners = {};
    for (const [line, words] of [[1, "first line"], [3, "invariant"], [4, "input"], [5, "after the context"], [7, "decision"], [8, "first branch"], [10, "after step a"], [11, "second branch"], [15, "step b"]]) {
      await page.eval(SELECT(line, line));
      await page.eval(COMMENT_LINES(words, null));
    }
    for (const {words, anchor} of JSON.parse(Object.values(await page.eval(SLOTS))[0]).comments) owners[words] = anchor;
    assert.deepEqual(owners, {"first line": null, invariant: "invariant:Ask first.", input: null, "after the context": null, decision: "decide:mode", "first branch": "decide:mode", "after step a": "step:a", "second branch": "decide:mode", "step b": "step:b"});
  });

  test("comments: equal ends count, so each has its own comments, also when the flow is rendered again with other lines", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = 'skillflow 1.0\ndecide mode "Which?" by=llm {\n    when one {\n        end "done"\n    }\n    when two {\n        end "done"\n    }\n    when three {\n        step b by=llm\n    }\n}\n';
    const onEnd = (id, anchor, text) => nodeComment(id, id, {anchor, kind: "end", name: "", text, line: 99});
    const page = await openPage("vs-ends", {flow: flow.replace("\n", "\n\n\n"), comments: [onEnd("first", "end:done", "done"), onEnd("second", "end:done#2", "done")]});
    assert.deepEqual(placesOf(await page.eval(REVIEW)), {first: ["found", "6", null], second: ["found", "9", null]});
  });

  test("Source: each line break of KDL counts as one line for a comment; Copy file gives the text as written", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = ["skillflow 1.0", "\r\n", "// a", "\r", "// b", "\v", "// c", "\f", "// d", "\x85", "// e", "\u2028", "// f", "\u2029", "step a by=llm", "\n"].join("");
    const page = await openPage("vs-breaks", {flow});
    assert.deepEqual(await page.eval("(document.getElementById('vt-source').click(), [...document.querySelectorAll('#v-source .sl')].map((row) => row.querySelector('.sc').textContent.trim()).filter(Boolean))"),
      ["skillflow 1.0", "// a", "// b", "// c", "// d", "// e", "// f", "step a by=llm"]);
    await page.eval(SELECT(7, 8));
    await page.eval(COMMENT_LINES("on two lines", null));
    assert.deepEqual(JSON.parse(Object.values(await page.eval(SLOTS))[0]).comments.map(({from, to, quote, anchor}) => [from, to, quote, anchor]), [[7, 8, "// f\nstep a by=llm", null]]);
    await page.eval("(Object.defineProperty(navigator, 'clipboard', {value: {writeText: async (text) => { window.__copied = text; }}}), [...document.querySelectorAll('.srchead .btn, #v-source button')].find((button) => button.textContent.trim() === 'Copy file').click(), true)");
    assert.equal(await page.eval("window.__copied"), flow);
  });

  test("comments: with blocked storage they stay in memory, the status says so, a save to a file works, and leaving asks first; a kept comment never asks", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-blocked", {script: BLOCKED_STORAGE});
    await A_PRESS_WITHOUT_WHICH_CHROME_ASKS_NOTHING(page);
    await page.eval(COMMENT_NODE("draft", "in memory"));
    assert.deepEqual([await page.eval(STATUS), await page.eval(STATE), wordsOf(await page.eval(REVIEW))], ["Not kept: press Save", "err", ["in memory"]]);
    await page.eval(SAVE_TO("kept.html"));
    assert.match(await page.eval(STATUS), /^Autosaved /);
    assert.deepEqual(embedded((await page.eval("window.__writes"))[0]).comments.map(({words}) => words), ["in memory"]);
    await page.reload();
    assert.deepEqual(page.dialogs, [], "the file has all comments: nothing to ask");
    await A_PRESS_WITHOUT_WHICH_CHROME_ASKS_NOTHING(page);
    await page.eval(COMMENT_NODE("draft", "nowhere else"));
    await page.reload();
    assert.deepEqual(page.dialogs.map(({type}) => type), ["beforeunload"]);
    const keeps = await openPage("vs-not-blocked");
    await A_PRESS_WITHOUT_WHICH_CHROME_ASKS_NOTHING(keeps);
    await keeps.eval(COMMENT_NODE("draft", "kept by the browser"));
    await keeps.reload();
    assert.deepEqual([keeps.dialogs, wordsOf(await keeps.eval(REVIEW))], [[], ["kept by the browser"]]);
  });

  test("comments: with a full storage the page says that a comment is not kept; when there is room again, the next change keeps all", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-full");
    await page.eval(COMMENT_NODE("draft", "before"));
    await page.eval("(() => { let size = 5 * 1024 * 1024, text = ''; while (size >= 1) { try { localStorage.setItem('filler', text + 'x'.repeat(size)); text += 'x'.repeat(size); } catch { size = Math.floor(size / 2); } } return text.length; })()");
    await page.eval(COMMENT_NODE("draft", "no room"));
    assert.deepEqual([await page.eval(STATUS), wordsOf(await page.eval(REVIEW))], ["Not kept: press Save", ["before", "no room"]]);
    assert.deepEqual(Object.values(await page.eval(SLOTS)).map((text) => JSON.parse(text).comments.length), [1], "the slot keeps what it had");
    await page.eval("(localStorage.removeItem('filler'), true)");
    await page.eval(COMMENT_NODE("draft", "after"));
    assert.equal(await page.eval(STATUS), "Not saved to a file yet");
    await page.reload();
    assert.deepEqual(wordsOf(await page.eval(REVIEW)), ["after", "before", "no room"]);
  });

  test("the reader's choices with blocked storage: each one holds for the visit, also in Help and in the editor of the page", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-choices", {script: BLOCKED_STORAGE});
    await page.size(1400, 900);
    const CHOICES = "[document.documentElement.dataset.theme, document.documentElement.dataset.back, document.querySelector('.route').classList.contains('shut'), document.querySelector('.vgraph').classList.contains('nopanel')]";
    assert.deepEqual([await page.eval(CHOICES), await page.eval("document.querySelector('.themebtn').getAttribute('aria-label')")], [["light", "dots", false, false], "Auto theme, follows the system. Switch to light."]);
    await page.eval("(document.querySelector('.themebtn').click(), document.querySelector('.themebtn').click(), document.querySelector('[aria-label=\"Background: Grid\"]').click(), document.querySelector('.rtoggle').click(), document.querySelector('.panel-hide').click(), true)");
    assert.deepEqual(await page.eval(CHOICES), ["dark", "grid", true, true]);
    await page.eval(CLICK("vt-help"));
    assert.equal(await page.eval("getComputedStyle(document.querySelector('.exgraph')).backgroundImage.split('(')[0]"), "linear-gradient", "the example of Help has the grid too");
    await page.eval("(document.getElementById('vt-source').click(), document.querySelector('.srcmode [data-mode=edit]').click(), true)");
    await page.until(DRAWN);
    assert.deepEqual(await page.eval("[document.documentElement.dataset.back, document.querySelector('[aria-label=\"Background: Grid\"]').getAttribute('aria-pressed')]"), ["grid", "true"], "the editor draws the graph again");
  });

  test("Save: asks for a file once, then writes to it; each new file gets a new copy id, only when a write succeeds", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-save");
    const COPY = "window.skillflow.copyId()";
    await page.eval(`(() => { window.__asked = 0; window.__writes = []; window.__downloads = [];
      const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.__downloads.push([this.download, this.href]); else click.call(this); };
      window.__pick = (answer) => { window.showSaveFilePicker = async () => { window.__asked++; return answer(); }; };
      window.__file = (name, write) => ({name, createWritable: async () => ({write, close: async () => {}})}); return true; })()`);
    await page.eval(COMMENT_NODE("draft", "first"));
    await page.eval("(window.__pick(() => { throw new DOMException('no', 'AbortError'); }), true)");
    await page.eval(PRESS_SAVE);
    await page.eval(FRAMES);
    assert.deepEqual([await page.eval(COPY), await page.eval(STATE), await page.eval("window.__downloads.length")], [null, "warn", 0], "the reader pressed Cancel");

    await page.eval("(window.__pick(() => window.__file('full.html', async () => { throw new Error('disk full'); })), window.__create = URL.createObjectURL, URL.createObjectURL = () => { throw new Error('blocked'); }, true)");
    await page.eval(PRESS_SAVE);
    await page.until(`${STATE} === 'err'`);
    assert.deepEqual([await page.eval(COPY), await page.eval(STATUS), Object.keys(await page.eval(SLOTS)).length], [null, "Save failed: the browser blocked the download", 1]);

    await page.eval("(URL.createObjectURL = window.__create, true)");
    await page.eval(PRESS_SAVE);
    await page.until("window.__downloads.length === 1");
    const downloaded = await page.eval(COPY), [name, blob] = (await page.eval("window.__downloads"))[0];
    const READ_THE_URL = `fetch(${JSON.stringify(blob)}).then((answer) => answer.text(), () => null)`;
    assert.equal(embedded(await page.eval(READ_THE_URL)).copy, downloaded, "the browser can still read the URL of a download that has just started");
    assert.equal(name, "vs-save.html");
    assert.match(await page.eval(TOAST), /^Could not write the file, so the browser downloaded vs-save\.html with 1 comment\./);
    assert.match(await page.eval(STATUS), /^Downloaded \d\d:\d\d$/);
    assert.match(await page.eval(TIP_OF_THE_STATUS), /check that the file is in your downloads\.$/, "the reader can still cancel the download");
    await page.until(`${READ_THE_URL}.then((text) => text === null)`, 5000);

    const asked = await page.eval("window.__asked");
    await page.eval("(window.__pick(() => window.__file('mine.html', async (html) => { window.__writes.push(html); })), true)");
    await page.eval(PRESS_SAVE);
    await page.until(`window.__writes.length === 1 && ${STATUS}.startsWith('Autosaved')`);
    const mine = await page.eval(COPY);
    assert.ok(mine && mine !== downloaded);
    assert.deepEqual(Object.keys(await page.eval(SLOTS)), [`skillflow-comments:vs-save/flow.kdl#file:${mine}`], "the comments moved to the slot of the new file");
    await page.eval(COMMENT_NODE("draft", "second"));
    await page.eval(PRESS_SAVE);
    await page.until(`window.__writes.length === 2 && ${STATUS}.startsWith('Autosaved')`);
    assert.deepEqual([await page.eval(COPY), await page.eval("window.__asked"), embedded((await page.eval("window.__writes"))[1]).copy], [mine, asked + 1, mine], "the same file, with no question");

    await page.eval(COMMENT_NODE("draft", "not in the file yet"));
    const written = path.join(tmp, "vs-save-written.html");
    fs.writeFileSync(written, (await page.eval("window.__writes"))[1]);
    await page.go(url(written));
    assert.deepEqual([await page.eval(DIALOG), wordsOf(await page.eval(REVIEW)), await page.eval(STATE)], [null, ["first", "not in the file yet", "second"], "warn"], "the slot goes on from the version that the file holds");

    await page.eval("(window.showSaveFilePicker = undefined, HTMLAnchorElement.prototype.click = function () { window.__download = this.download; }, true)");
    await page.eval(PRESS_SAVE);
    assert.equal(await page.eval("window.__download"), "vs-save-written.html");
    assert.match(await page.eval(TOAST), /^Downloaded vs-save-written\.html with 3 comments\./, "a browser that cannot write files gets a copy");
    assert.notEqual(await page.eval(COPY), mine);
  });

  test("Save: a tab that still shows the page before the save writes its slot again", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const file = pageFile("vs-two-slots"), browser = await fresh(), saves = await browser.open(url(file)), stays = await browser.open(url(file));
    await saves.eval(COMMENT_NODE("draft", "shared"));
    await stays.until(`${REVIEW}.includes('shared')`, 5000);
    const [before] = Object.keys(await saves.eval(SLOTS));
    await saves.eval(SAVE_TO("saved.html"));
    const copy = `skillflow-comments:vs-two-slots/flow.kdl#file:${await saves.eval("window.skillflow.copyId()")}`;
    assert.deepEqual(Object.keys(await saves.eval(SLOTS)), [copy]);
    await stays.eval(COMMENT_NODE("publish", "in the other tab"));
    const slots = await stays.eval(SLOTS);
    assert.deepEqual([Object.keys(slots).sort(), JSON.parse(slots[before]).comments.map(({words}) => words)], [[copy, before].sort(), ["shared", "in the other tab"]]);
  });

  test("Save: the file name comes from the address, also when the address has a broken percent code or no file name", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const html = fs.readFileSync(pageFile("vs-address"), "utf8"), server = http.createServer((_, answer) => answer.setHeader("content-type", "text/html").end(html));
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    try {
      const root = `http://127.0.0.1:${server.address().port}`, page = await (await fresh()).open(root);
      const NAME = "(window.showSaveFilePicker = undefined, HTMLAnchorElement.prototype.click = function () { window.__download = this.download; }, document.querySelector('.savebtn').click(), window.__download)";
      for (const [address, name] of [["/my%20flow.html", "my flow.html"], ["/100%zz%20flow.html", "100%zz%20flow.html"], ["/", "vs-address-flow.html"]]) {
        await page.go(root + address);
        assert.equal(await page.eval(NAME), name, address);
      }
    } finally { server.closeAllConnections(); server.close(); }
  });

  test("Save: its status is whole in the tooltip and in the name of the button, in every state and width", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-status");
    const SAID = `(() => { const full = ${STATUS}, tip = ${TIP_OF_THE_STATUS}, button = document.querySelector('.savebtn');
      return {state: ${STATE}, short: document.querySelector('.sstat .short').textContent.replace(/\\d\\d:\\d\\d/, 'HH:MM'), wholeInTheTip: tip === full || tip.startsWith(full + '. '), wholeInTheName: button.getAttribute('aria-label') === 'Save with comments. ' + full,
        buttonShowsItsText: button.querySelector('.lbl').getClientRects().length > 0, asksToSave: button.classList.contains('primary')}; })()`;
    const whole = {wholeInTheTip: true, wholeInTheName: true, buttonShowsItsText: false, asksToSave: false};
    await page.size(1500, 900);
    assert.deepEqual(await page.eval(SAID), {...whole, state: "none", short: "Not saved", buttonShowsItsText: true});
    await page.phone(320, 640);
    assert.deepEqual(await page.eval(SAID), {...whole, state: "none", short: "Not saved"});
    await page.eval(COMMENT_NODE("draft", "one"));
    assert.deepEqual(await page.eval(SAID), {...whole, state: "warn", short: "Unsaved", asksToSave: true});
    await page.eval(SAVE_TO("mine.html"));
    assert.deepEqual(await page.eval(SAID), {...whole, state: "ok", short: "HH:MM"});
    await page.eval(COMMENT_NODE("draft", "two"));
    assert.deepEqual(await page.eval(SAID), {...whole, state: "busy", short: "Saving…"});
    await page.eval("(window.skillflow.saveTo({name: 'x.html', createWritable: async () => { throw new Error('gone'); }}), URL.createObjectURL = () => { throw new Error('blocked'); }, true)");
    await page.until(`${STATE} === 'err'`);
    assert.deepEqual(await page.eval(SAID), {...whole, state: "err", short: "Save failed", asksToSave: true});
  });

  test("editor: the page is one copy for its comments while its text changes, and the page that it saves has no editor", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, close} = await editor("vs-edit-copy");
    try {
      const page = await (await fresh()).open(at, DRAWN), renders = await page.eval("Number(document.documentElement.dataset.renders)");
      await page.eval(COMMENT_NODE("draft", "on the first text"));
      await page.eval(TYPE(EXAMPLE + "// changed\n"));
      await page.until(`Number(document.documentElement.dataset.renders) > ${renders}`);
      await page.eval(COMMENT_NODE("draft", "on the second text"));
      assert.deepEqual(Object.keys(await page.eval(SLOTS)), ["skillflow-comments:vs-edit-copy/flow.kdl#file:edit"]);
      const saved = await page.eval("window.skillflow.saved()"), model = JSON.parse(/id="flow-model">([\s\S]*?)<\/script>/.exec(saved)[1]);
      assert.deepEqual([model.sourceText, model.edit, embedded(saved).comments.length], [EXAMPLE + "// changed\n", undefined, 2]);
      const file = path.join(tmp, "vs-edit-saved.html");
      fs.writeFileSync(file, saved);
      const reader = await (await fresh()).open(url(file));
      assert.deepEqual([wordsOf(await reader.eval(REVIEW)), await reader.eval("['src', 'sfe-bar', 'save'].filter((id) => document.getElementById(id))")], [["on the first text", "on the second text"], []]);
    } finally { await close(); }
  });

  test("a phone: the header names everything and stays in the window; the toolbar gives up all but Scenario and More before it scrolls; one thumb zooms the graph, and the last card is clear of its buttons", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const skill = path.join(tmp, "a-skill-with-a-long-name-for-one-row"), out = path.join(tmp, "vs-phone.html");
    fs.mkdirSync(skill, {recursive: true});
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# demo\n");
    fs.writeFileSync(path.join(skill, "flow.kdl"), 'skillflow 1.0\nstep draft "Write it."\ngate review\nstep one\nstep two\nstep three\nstep four\nstep five\nstep six\n');
    execFileSync(process.execPath, [path.join(SKILL, "scripts", "skillflow.mjs"), "render", "--draft", path.join(skill, "flow.kdl"), "-o", out]);
    const page = await (await fresh()).open(url(out));
    await page.size(1500, 900);
    const wide = await page.eval("document.querySelector('.badge-err').innerText");
    assert.match(wide, /^\d+ draft gaps$/);
    await page.phone(320, 640);
    assert.deepEqual(await page.eval("[document.querySelector('.badge-err').innerText, document.querySelector('.badge-err').getAttribute('aria-label')]"), [parseInt(wide, 10).toString(), wide]);
    await page.eval("(document.querySelector('.binfo').click(), new Promise((done) => setTimeout(() => done(true), 50)))");
    const about = await page.eval(BOX("#sf-about")), button = await page.eval(BOX(".binfo"));
    assert.ok(about.left >= 8 && about.right <= 312 && about.top >= button.bottom, JSON.stringify([about, button]));
    assert.ok(button.left + about.width > 320, "from the place of its button it would leave the window");
    await page.eval("(document.getElementById('sf-about').hidePopover(), true)");

    const TOOLS = "(() => { const tools = document.querySelector('.tools'); return {left: [...tools.children].filter((group) => !group.hidden).map((group) => group.innerText.trim() || group.querySelector('button').getAttribute('aria-label')), scrolls: tools.scrollWidth > tools.clientWidth, cue: tools.classList.contains('fade-r')}; })()";
    assert.deepEqual(await page.eval(TOOLS), {left: ["Scenario", "Trace", "More graph controls"], scrolls: false, cue: false});
    const ZOOM = "document.querySelector('.zoomv:not(.tb)').textContent", bar = await page.eval(BOX(".zoombar"));
    assert.deepEqual([bar.top > 320, await page.eval("document.querySelector('.zoombar').closest('.tools, .tmenu')")], [true, null], "in the lower half, and in no menu");
    const before = await page.eval(ZOOM);
    await page.touch("touchStart", [middle(await page.eval(BOX(".zoombar [aria-label='Zoom in']")))]);
    await page.touch("touchEnd", []);
    await page.until(`${ZOOM} !== ${JSON.stringify(before)}`);
    await page.eval("(document.querySelector('.zoombar [aria-label=\"1:1, actual size\"]').click(), document.querySelector('.viewport').scrollTop = 1e6, true)");
    await page.eval(FRAMES);
    const last = Math.max(...await page.eval("[...document.querySelectorAll('.node')].map((node) => node.getBoundingClientRect().bottom)"));
    assert.ok(last < (await page.eval(BOX(".zoombar"))).top && last > 320, `the last card ends at ${last}`);

    await page.phone(200, 640);
    assert.deepEqual(await page.eval(TOOLS), {left: ["Scenario", "More graph controls"], scrolls: false, cue: false});
    await page.phone(110, 640);
    assert.deepEqual(await page.eval(TOOLS), {left: ["Scenario", "More graph controls"], scrolls: true, cue: true}, "with no room for these two the row scrolls");
  });

  test("the divider: neither view closes under a drag or a key, 15 presses cross the range, and its buttons are outside the separator, whose children a screen reader skips", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-divider");
    await page.size(1400, 900);
    await page.eval(PICK("Graph | Source"));
    const SHARE = "[document.querySelector('.vdivide').getAttribute('aria-valuenow'), document.querySelector('.vgraph').clientWidth > 200, document.querySelector('.vsource').clientWidth > 200]";
    const y = 500, edge = async () => (await page.eval(BOX(".vdivide"))).left + 1;
    for (const [to, share] of [[2, "20"], [1398, "80"]]) {
      await page.mouse("mousePressed", await edge(), y);
      await page.mouse("mouseMoved", to, y);
      await page.mouse("mouseReleased", to, y);
      assert.deepEqual(await page.eval(SHARE), [share, true, true]);
    }
    assert.deepEqual(await page.eval("['aria-valuemin', 'aria-valuemax'].map((name) => document.querySelector('.vdivide').getAttribute(name))"), ["20", "80"]);
    const PRESS = (key) => `(document.querySelector('.vdivide').dispatchEvent(new KeyboardEvent('keydown', {key: '${key}', bubbles: true, cancelable: true})), ${SHARE}[0])`;
    assert.equal(await page.eval(PRESS("Home")), "20");
    const right = [], left = [];
    for (let press = 1; press <= 16; press++) right.push(await page.eval(PRESS("ArrowRight")));
    for (let press = 1; press <= 16; press++) left.push(await page.eval(PRESS("ArrowLeft")));
    assert.deepEqual([right[13], right[14], right[15], left[13], left[14], left[15]], ["76", "80", "80", "24", "20", "20"]);
    assert.deepEqual(await page.eval("[...document.querySelectorAll('[role=separator] button')].length"), 0);

    await page.eval("(document.querySelector('.vdivide').dispatchEvent(new MouseEvent('dblclick', {bubbles: true})), true)");
    const grabbed = await edge();
    await page.mouse("mousePressed", grabbed, y);
    await page.mouse("mouseMoved", grabbed + 100, y);
    assert.ok(Math.abs(await edge() - (grabbed + 100)) < 0.1, "the divider does not jump to the pointer");
    await page.eval("(document.querySelector('.dturn').click(), true)");
    await page.mouse("mouseMoved", grabbed, 400);
    assert.ok(Math.abs(middle(await page.eval(BOX(".vdivide")))[1] - 400) < 0.1, "turned under the drag: the old place on the divider says nothing about the new direction");
    await page.mouse("mouseReleased", grabbed, 400);
  });

  test("editor: a redraw under a drag of the divider ends the drag, and no wrong place is kept", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, close} = await editor("vs-drag-redraw");
    try {
      const page = await (await fresh()).open(at, DRAWN);
      await page.size(1400, 900);
      const RATIO = "document.querySelector('main').style.getPropertyValue('--ratio')", KEPT = "document.cookie", RENDERS = "Number(document.documentElement.dataset.renders)";
      await page.eval(PICK("Graph | Source"));
      const {left} = await page.eval(BOX(".vdivide")), y = 500, renders = await page.eval(RENDERS);
      await page.mouse("mousePressed", left + 2, y);
      await page.mouse("mouseMoved", left + 102, y);
      const kept = await page.eval(KEPT);
      assert.match(kept, /^skillflow-editor=/);
      assert.equal(await page.eval("document.querySelector('main').classList.contains('dragging')"), true);
      await page.eval(TYPE(EXAMPLE + "// redraw\n"));
      await page.until(`${RENDERS} > ${renders}`);
      const ratio = await page.eval(RATIO);
      assert.ok(parseFloat(ratio) > 55, "the new graph has the place of the drag so far");
      await page.mouse("mouseMoved", left + 202, y);
      await page.mouse("mouseReleased", left + 202, y);
      assert.deepEqual([await page.eval(RATIO), await page.eval(KEPT), await page.eval("document.querySelector('main').classList.contains('dragging')")], [ratio, kept, false]);
    } finally { await close(); }
  });

  test("Help keeps the split of Graph and Source to come back to; a view tab ends it; a page that opens with both hides the details until the reader's own choice", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-split");
    await page.size(1400, 900);
    const SPLIT = "document.querySelector('main').dataset.split ?? null", DETAILS = "!document.querySelector('.vgraph').classList.contains('nopanel')";
    await page.eval(COMMENT_NODE("draft", "for Review"));
    await page.eval(PICK("Graph | Source"));
    await page.eval(CLICK("vt-help"));
    assert.equal(await page.eval(SPLIT), null);
    await page.eval("(document.querySelector('.rvx').click(), true)");
    assert.equal(await page.eval(SPLIT), "cols", "Review leaves Help");
    await page.eval(CLICK("vt-graph"));
    await page.eval(CLICK("vt-help"));
    await page.eval("(document.querySelector('.rvx').click(), true)");
    assert.equal(await page.eval(SPLIT), null);
    await page.reload();
    assert.equal(await page.eval(DETAILS), true);
    await page.eval(PICK("Graph | Source"));
    await page.reload();
    assert.deepEqual([await page.eval(SPLIT), await page.eval(DETAILS)], ["cols", false]);
    await page.eval("(document.querySelector('.panel-show button').click(), true)");
    await page.reload();
    assert.deepEqual([await page.eval(SPLIT), await page.eval(DETAILS)], ["cols", true]);
  });

  test("the graph: a highlight takes no room from the toolbar, a sample of the legend looks like its edge, and Tab goes from the toolbar to Show details, then to the graph", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const flow = 'skillflow 1.0\ncontext {\n    input tag "The tag."\n}\nstep a by=llm "Read the tag."\nstep b by=code "B." {\n    catch "Stop."\n}\ndecide mode "More?" by=llm {\n    when yes {\n        step c by=llm "C."\n    }\n}\nstep d by=llm "D."\n';
    const page = await openPage("vs-graph", {flow});
    await page.size(1400, 900);
    const FAILURES = "[...document.querySelectorAll('.tools .tb')].find((button) => button.textContent.startsWith('Failures'))";
    await page.eval(`(${FAILURES}.click(), true)`);
    const LOOK = (sample, edge) => `[['.legend .e', ${JSON.stringify(sample)}], ['.edges .e', ${JSON.stringify(edge)}]].map(([lines, kind]) => { const edge = [...document.querySelectorAll(lines)].find((line) => line.getAttribute('class') === 'e ' + kind), style = edge && getComputedStyle(edge); return style ? [style.stroke, style.strokeDasharray] : null; })`;
    const looks = [];
    for (const [name, kind] of [["", "main"], ["fail", "fail"], ["implied", "implied"]]) {
      const [sample, edge] = await page.eval(LOOK(name, kind));
      assert.ok(edge, `the graph has an edge "${kind}"`);
      assert.deepEqual(sample, edge, kind);
      looks.push(JSON.stringify(sample));
    }
    assert.equal(new Set(looks).size, 3);
    assert.equal(await page.eval("document.querySelectorAll('.legend path').length"), 0, "a search for the paths of the graph finds none here");

    const tools = await page.eval(BOX(".tools"));
    await page.eval("(document.querySelector('[data-hl=\"data:tag\"]').click(), true)");
    const highlight = await page.eval(BOX(".hl"));
    assert.deepEqual([await page.eval(BOX(".tools")), highlight.top >= tools.bottom, highlight.width > 0], [tools, true, true]);
    await page.eval("(document.querySelector('[aria-label=\"Clear highlight\"]').click(), document.querySelector('.panel-hide').click(), true)");
    const theToolbarFitsTheWiderGraph = () => page.eval(FRAMES);
    await theToolbarFitsTheWiderGraph();
    await page.eval("([...document.querySelectorAll('.tools button')].filter((button) => button.getClientRects().length).at(-1).focus(), true)");
    await page.press("Tab");
    assert.equal(await page.eval("document.activeElement.getAttribute('aria-label')"), "Show details");
    await page.press("Tab");
    assert.equal(await page.eval("document.querySelector('.viewport').contains(document.activeElement)"), true);
  });

  test("More: a press outside closes it, and Escape gives the focus back to its button", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-more");
    await page.size(800, 700);
    const MORE = ".tmore button", OPEN = "document.getElementById('sf-more').matches(':popover-open')";
    const press = async ([x, y]) => { await page.mouse("mousePressed", x, y); await page.mouse("mouseReleased", x, y); };
    await press(middle(await page.eval(BOX(MORE))));
    assert.equal(await page.eval(OPEN), true);
    await press([300, 600]);
    assert.equal(await page.eval(OPEN), false);
    await page.eval(`(document.querySelector('${MORE}').focus(), true)`);
    await page.press("Enter");
    await page.press("Tab");
    assert.deepEqual([await page.eval(OPEN), await page.eval("document.getElementById('sf-more').contains(document.activeElement)")], [true, true]);
    await page.press("Escape");
    assert.deepEqual([await page.eval(OPEN), await page.eval(`document.activeElement === document.querySelector('${MORE}')`)], [false, true]);
  });

  test("a theme switch: a colour with a transition has its new value at once, like the rest", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-theme");
    const rounds = await page.eval(`(async () => { for (const time of ['5s', '0s']) document.querySelector('.app').insertAdjacentHTML('beforeend', '<i class="probe" style="background-color:var(--surface);transition:background-color ' + time + '"></i>');
      const outsideOfAFrame = () => new Promise((done) => setTimeout(done, 25)), rounds = [];
      for (let round = 0; round < 9; round++) { await outsideOfAFrame(); document.querySelector('.themebtn').click(); await outsideOfAFrame();
        rounds.push([document.documentElement.dataset.theme, ...[...document.querySelectorAll('.probe')].map((probe) => getComputedStyle(probe).backgroundColor)]); }
      return rounds; })()`);
    assert.equal(new Set(rounds.map(([theme]) => theme)).size, 2);
    for (const [theme, slow, fast] of rounds) assert.equal(slow, fast, theme);
  });

  test("a page inside another page, with no address of its own, leaves Help as usual", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-frame"), html = fs.readFileSync(pageFile("vs-framed"), "utf8");
    const got = await page.eval(`(async () => { const frame = document.createElement('iframe'); frame.srcdoc = ${JSON.stringify(html).replaceAll("</", "<\\/")};
      const loaded = new Promise((done) => { frame.onload = done; }); document.body.append(frame); await loaded;
      const inner = frame.contentWindow, errors = []; inner.addEventListener('error', (event) => errors.push(event.message));
      inner.location.hash = '#help'; await new Promise((done) => setTimeout(done, 100));
      const inHelp = !inner.document.getElementById('v-help').hidden;
      let refused = null; try { inner.history.replaceState(null, '', inner.location.pathname); } catch (error) { refused = error.name; }
      inner.document.getElementById('vt-graph').click();
      return {inHelp, refused, errors, address: inner.location.hash, graph: !inner.document.getElementById('v-graph').hidden, scale: inner.document.querySelector('.canvas').style.transform !== ''}; })()`);
    assert.deepEqual(got, {inHelp: true, refused: "SecurityError", errors: [], address: "#help", graph: true, scale: true});
  });

  test("Scenario: one live region stays in the page and says each new run", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-live");
    const LIVE = "[...document.body.children].find((element) => element.getAttribute('role') === 'status' && element.classList.contains('vh'))";
    await page.eval(`(window.__live = ${LIVE}, document.querySelector('.scnbtn').click(), true)`);
    const PICK_ANSWER = (text) => `([...document.querySelectorAll('.sc-fork .opt')].find((option) => option.querySelector('.on').textContent === '${text}').click(), window.__live === ${LIVE} && window.__live.textContent)`;
    const rejected = await page.eval(PICK_ANSWER("rejected")), approved = await page.eval(PICK_ANSWER("approved"));
    assert.match(rejected, /^\d+ steps?, 1 asks you, /);
    assert.match(approved, /^\d+ steps?, 1 asks you, /);
    assert.notEqual(rejected, approved);
  });

  const TIP = "(() => { const tip = document.getElementById('sf-tip'); return tip.matches(':popover-open') ? tip.textContent : null; })()";
  const POINTER_ON = (selector, more = "") => `(document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType: 'mouse'${more}})), true)`;
  const LONGER_THAN_ANY_WAIT_FOR_A_TIP_MS = 700;

  test("a tip: the pointer can go onto it; none comes on touch, under a drag, or on the control that was just pressed, also when the press moves the focus; it goes on Escape and a scroll", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const page = await openPage("vs-tips");
    await page.size(1400, 900);
    const shown = async (selector, more) => { await page.eval(POINTER_ON(selector, more)); await sleep(LONGER_THAN_ANY_WAIT_FOR_A_TIP_MS); return page.eval(TIP); };
    const save = await shown(".savebtn");
    assert.match(save, /^Write this page and its comments/);
    await page.eval(`(async () => { ${POINTER_ON("body")}; await new Promise((done) => setTimeout(done, 40)); return ${POINTER_ON("#sf-tip")}; })()`);
    await sleep(LONGER_THAN_ANY_WAIT_FOR_A_TIP_MS);
    assert.equal(await page.eval(TIP), save, "across the gap and onto the tip");
    assert.equal(await shown("body"), null);
    assert.equal(await shown(".savebtn", ", buttons: 1"), null, "a button is held");
    assert.equal(await shown(".savebtn", ", pointerType: 'touch'"), null);

    assert.match(await shown(".binfo"), /^About this page/);
    const [x, y] = middle(await page.eval(BOX(".binfo")));
    for (const type of ["mousePressed", "mouseReleased", "mousePressed", "mouseReleased"]) await page.mouse(type, x, y);
    assert.equal(await page.eval(TIP), null, "a press");
    assert.equal(await shown(".binfo svg"), null, "a small move on the pressed control");
    assert.equal(await shown(".savebtn"), save, "another control");
    await page.eval("(document.querySelector('.panel h2').focus({focusVisible: false}), true)");
    assert.equal(await page.eval(TIP), save, "a focus that brought no tip takes none away");
    await page.press("Escape");
    assert.deepEqual([await page.eval(TIP), await shown(".savebtn .lbl")], [null, null]);
    assert.match(await shown(".binfo"), /^About this page/);
    await page.eval("(document.querySelector('.viewport').scrollTop += 40, true)");
    await page.until(`${TIP} === null`, 2000);

    await page.eval("(document.querySelector('.binfo').focus(), true)");
    const LONGER_THAN_THE_TIME_IN_WHICH_ANY_NEXT_TIP_COMES_AT_ONCE_MS = 500;
    await sleep(LONGER_THAN_THE_TIME_IN_WHICH_ANY_NEXT_TIP_COMES_AT_ONCE_MS);
    await page.press("Tab");
    await page.eval(FRAMES);
    assert.equal(await page.eval(TIP), await page.eval("document.activeElement.dataset.tip ?? document.activeElement.getAttribute('aria-label')"), "at once on the focus of the keyboard");
    const MORE = "[aria-label='More graph controls']", more = middle(await page.eval(BOX(MORE)));
    await shown(MORE);
    for (const type of ["mousePressed", "mouseReleased", "mousePressed", "mouseReleased"]) await page.mouse(type, ...more);
    await page.press("Tab");
    assert.equal(await page.eval(TIP), null, "the next stop has no tip");
    await page.press("Tab", MODIFIER.Shift);
    await page.eval(FRAMES);
    assert.equal(await page.eval(TIP), "More graph controls", "the keyboard comes back to a pressed control over a stop with no tip");
    await page.eval("(document.body.insertAdjacentHTML('beforeend', '<dialog id=\"over\"><button data-tip=\"over the dialog\">x</button></dialog>'), document.getElementById('over').showModal(), true)");
    const REAL_POINTER_WITH_NO_BUTTON_HELD = "mouseReleased";
    await page.mouse(REAL_POINTER_WITH_NO_BUTTON_HELD, ...middle(await page.eval(BOX("#over button"))));
    await sleep(LONGER_THAN_ANY_WAIT_FOR_A_TIP_MS);
    assert.equal(await page.eval(TIP), "over the dialog", "an open popover is in the top layer, over a dialog that opened before it");
  });

  test("a toast: a note stays under the pointer and goes after it; a note is there for 4 s, an error and a long note with no check mark for 8 s; one with a button stays, until the next toast", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const TEN_TIMES_FASTER = "{ const real = window.setTimeout; window.__waits = []; window.setTimeout = (run, wait, ...more) => { if (wait >= 4000) window.__waits.push(wait); return real(run, wait >= 1000 ? wait / 10 : wait, ...more); }; }";
    const page = await openPage("vs-toast", {script: TEN_TIMES_FASTER});
    const ICON = "document.querySelector('.toast svg').outerHTML", BAD = "document.querySelector('.toast').classList.contains('bad')";
    const NOTE = "(window.__waits.length = 0, document.querySelector('.rvx').click(), true)";
    await page.eval(NOTE);
    assert.deepEqual([await page.eval("window.__waits"), await page.eval(BAD), (await page.eval(TOAST)).length > 0], [[4000], false, true]);
    const check = await page.eval(ICON), PAST_ITS_TIME_MS = 900, WITH_NO_BUTTON_HELD = "mouseReleased";
    await page.mouse(WITH_NO_BUTTON_HELD, ...middle(await page.eval(BOX(".toast"))));
    await sleep(PAST_ITS_TIME_MS);
    assert.notEqual(await page.eval(TOAST), null, "under the pointer");
    await page.mouse(WITH_NO_BUTTON_HELD, 5, 300);
    await page.until(`${TOAST} === null`, 3000);
    await page.eval("(window.__waits.length = 0, window.showSaveFilePicker = undefined, URL.createObjectURL = () => { throw new Error('blocked'); }, document.querySelector('.savebtn').click(), true)");
    assert.deepEqual([await page.eval("window.__waits"), await page.eval(BAD), await page.eval(ICON) !== check], [[8000], true, true]);
    await page.eval(COMMENT_NODE("draft", "one"));
    await page.eval(DELETE_ON("draft", "one"));
    await sleep(1200);
    assert.match(await page.eval(TOAST), /^Comment deleted\./);
    await page.eval(NOTE);
    assert.deepEqual([await page.eval("document.querySelectorAll('.toast .tbtn').length"), await page.eval("window.__waits")], [0, [4000]]);
    const error = await page.eval(`(${NOTE}, window.skillflow.boot(JSON.parse(document.getElementById('flow-model').textContent), {booted(viewer) { window.__viewer = viewer; }}), window.__viewer.toast('It failed.', true), ${ICON})`);
    await page.eval("(window.__waits.length = 0, window.__viewer.toast('Comments wait.', 'info'), true)");
    const info = await page.eval(ICON);
    assert.deepEqual([await page.eval("window.__waits"), await page.eval(BAD), info === check, info === error], [[8000], false, false, false]);
  });
});
