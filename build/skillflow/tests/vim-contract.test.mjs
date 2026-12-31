import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {registerHooks} from "node:module";
import path from "node:path";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {SKILL, skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";

const SCRIPT = path.join(import.meta.dirname, "..", "vendor-vim.mjs");
const VIM = fs.readFileSync(path.join(SKILL, "scripts/_vendor/codemirror-vim-core/vim.js"), "utf8");
function contract(extra) {
  const file = path.join(tmpDir("vim-contract-"), "vim.js");
  fs.writeFileSync(file, VIM + extra);
  return spawnSync(process.execPath, [SCRIPT, "--contract", file], {encoding: "utf8"});
}

test("vim contract: the stand-in gives every name that the vendored vim.js reads without a test", () => {
  const run = contract("");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^OK contract/);
});

test("vim contract: a new name that vim.js reads without a test fails and is named; a tested one passes", () => {
  const missing = contract("\nfunction later(cm) { return cm.notInStandIn(1) + CM.alsoMissing; }\n");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /CM\.alsoMissing, cm\.notInStandIn without a test first/);
  const tested = contract("\nfunction later(cm) { if (cm.notInStandIn) cm.notInStandIn(1); return CM.alsoMissing ? 1 : 0; }\n");
  assert.equal(tested.status, 0, tested.stderr);
  const early = contract("\nfunction later(cm) { if (!cm.notInStandIn) return; return cm.notInStandIn(1); }\n");
  assert.equal(early.status, 0, early.stderr);
});

test("vim contract: a test in another function, in a comment, or of a branch that does not hold the read, an inherited name, and an unknown command do not pass", () => {
  for (const [extra, name] of [["\nfunction p(cm) { if (cm.zzz) {} }\nfunction q(cm) { return cm.zzz(); }\n", "cm.zzz"],
    ["\n// if (cm.yyy) is fine\nfunction q(cm) { return cm.yyy(); }\n", "cm.yyy"], ["\nfunction q(cm) { return cm.toString(); }\n", "cm.toString"],
    ["\nfunction q(cm) { if (cm.xxx) {} return cm.xxx(); }\n", "cm.xxx"], ["\nfunction q(cm) { if (!cm.www) { log(); } return cm.www(); }\n", "cm.www"],
    ["\nfunction q(cm) { if (cm.vvv) go(); cm.vvv(); }\n", "cm.vvv"], ["\nfunction q(cm) { return cm.uuu ? 1 : cm.uuu(); }\n", "cm.uuu"]]) {
    const run = contract(extra);
    assert.equal(run.status, 1, extra);
    assert.match(run.stderr, new RegExp(`reads ${name.replace(".", "\\.")} without a test first`));
  }
  const command = contract('\nfunction q(cm) { cm.execCommand("deleteLine"); }\n');
  assert.equal(command.status, 1);
  assert.match(command.stderr, /runs the commands deleteLine, and the execCommand of vim-adapter\.mjs does not have them/);
});

test("vim contract: cm_adapter.ts splits into declarations and class members, so --update names what changed upstream", async () => {
  const {units} = await import(SCRIPT);
  const adapter = (body) => `import x from "y"\nfunction indexFromPos(doc, pos) {\n  return 0\n}\nexport class CodeMirror {\n  static Pos = Pos;\n  static keyName?: Function = undefined\n  curOp: Op | null = null\n  getLineNumber(handle) {\n    ${body}\n  }\n  get state() { return {} }\n}\n`;
  const before = units(adapter("return 1;")), after = units(adapter("return 2;"));
  assert.deepEqual([...before.keys()], ["(head)", "indexFromPos", "CodeMirror", "CodeMirror.Pos", "CodeMirror.keyName", "CodeMirror.curOp", "CodeMirror.getLineNumber", "CodeMirror.state"]);
  assert.deepEqual([...after.keys()].filter((name) => before.get(name) !== after.get(name)), ["CodeMirror.getLineNumber"]);
});

test("vim contract: a test guards the read after it in each of its forms, and optional chaining, ?? and a negative test that goes on guard nothing", async () => {
  const {reads} = await import(SCRIPT);
  const isGuarded = (body) => reads(`function f(cm, a) { ${body} }`).readAfterATest.has("cm.x");
  for (const body of ["if (cm.x) cm.x();", "if (a && cm.x) { a(); cm.x(); }", "if (!cm.x) return; cm.x();", "if (!cm.x) throw a; cm.x();", "if (!cm.x || a) { return; } cm.x();", "return cm.x ? cm.x() : a;", "return cm.x && cm.x();", "cm.x && a && cm.x();", "a = cm.x && cm.x();"])
    assert.equal(isGuarded(body), true, body);
  for (const body of ["return cm.x?.y(cm.x());", "return cm.x ?? cm.x();", "if (!cm.x) a(); cm.x();", "if (!cm.x) cm.x();", "return cm.x ? a : cm.x();", "if (a && cm.x) { a(); } cm.x();", "return !cm.x && cm.x();", "cm.x && a(); cm.x();", "return (cm.x && a) || cm.x();",
    "return cm.x && a || cm.x();", "return cm.x && a ? b : cm.x();", "return a === cm.x && cm.x();", "if (a != cm.x && b) b();", "return typeof cm.x && cm.x();", "a && cm.x && b || cm.x();", "a || cm.x || cm.x();", "cm.x && a()\ncm.x();"])
    assert.equal(isGuarded(body), false, body);
});

test("vim contract: --update leaves the vendored files as they are when the new version fails a check, and replaces them when it passes", () => {
  const root = fs.realpathSync(tmpDir("vim-update-")), build = path.join(root, "build", "skillflow"), skill = path.join(root, "skills", "skillflow"), vendor = path.join(skill, "scripts/_vendor/codemirror-vim-core");
  fs.cpSync(SKILL, skill, {recursive: true});
  fs.mkdirSync(path.join(build, "tests"), {recursive: true});
  fs.copyFileSync(SCRIPT, path.join(build, "vendor-vim.mjs"));
  fs.copyFileSync(path.join(import.meta.dirname, "skill-path.mjs"), path.join(build, "tests", "skill-path.mjs"));
  const vendored = () => Object.fromEntries(fs.readdirSync(vendor, {withFileTypes: true}).filter((entry) => entry.isFile()).map(({name: file}) => [file, fs.readFileSync(path.join(vendor, file), "utf8")]));
  const update = (vim) => {
    const npm = fs.mkdtempSync(path.join(root, "npm-")), tarball = path.join(npm, "core.tgz"), offline = path.join(npm, "offline.mjs");
    fs.mkdirSync(path.join(npm, "package"));
    fs.writeFileSync(path.join(npm, "package", "vim.js"), vim);
    fs.writeFileSync(path.join(npm, "package", "LICENSE"), "MIT");
    assert.equal(spawnSync("tar", ["-czf", tarball, "-C", npm, "package"]).status, 0);
    const integrity = `sha512-${createHash("sha512").update(fs.readFileSync(tarball)).digest("base64")}`;
    const answers = {"registry.npmjs.org": {"dist-tags": {latest: "99.0.0"}, versions: {"99.0.0": {dist: {tarball: "https://npm.test/core.tgz", integrity}}}}, "api.github.com": []};
    fs.writeFileSync(offline, `import {readFileSync} from "node:fs";
      globalThis.fetch = async (url) => new URL(url).host === "npm.test" ? new Response(readFileSync(${JSON.stringify(tarball)})) : Response.json(${JSON.stringify(answers)}[new URL(url).host]);`);
    return spawnSync(process.execPath, ["--import", pathToFileURL(offline).href, path.join(build, "vendor-vim.mjs"), "--update"], {encoding: "utf8"});
  };
  const before = vendored();
  for (const [vim, reason] of [[VIM + "\nfunction later(cm) { return cm.notInStandIn(1); }\n", /reads cm\.notInStandIn without a test first/], [VIM + '\nimport "another";\n', /vim\.js imports another module/]]) {
    const run = update(vim);
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, reason);
    assert.deepEqual(vendored(), before);
  }
  const run = update(VIM + "\n");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual([vendored()["vim.js"], vendored().LICENSE, JSON.parse(vendored()["PIN.json"]).version], [VIM + "\n", "MIT", "99.0.0"]);
});

const vimUrl = skillUrl("scripts/_vendor/codemirror-vim-core/vim.js");
const wrapperThatShowsTheStandIn = `import {initVim as real} from ${JSON.stringify(vimUrl + "?real")};
  export const initVim = (CM) => { const api = real(CM); return {...api, enterVimMode(cm) { globalThis.standInUnderTest = cm; api.enterVimMode(cm); }}; };`;
registerHooks({load: (url, context, next) => (url === vimUrl ? {format: "module", shortCircuit: true, source: wrapperThatShowsTheStandIn} : next(url, context))});
const {vimMode} = await import(skillUrl("assets/editor/vim-adapter.mjs"));
function vimOver(text, at = 0) {
  const area = Object.assign(new EventTarget(), {value: text, selectionStart: at, selectionEnd: at, dataset: {}, focus() {}, setSelectionRange(start, end, way) { Object.assign(this, {selectionStart: start, selectionEnd: end, selectionDirection: way}); }});
  const pane = {area, reveals: 0, reveal() { pane.reveals++; }, decorate() {}, setText(next) { area.value = next; area.setSelectionRange(next.length, next.length); area.dispatchEvent(new Event("input")); }};
  globalThis.document = Object.assign(new EventTarget(), {activeElement: area});
  vimMode(pane, {save() {}, status: {dataset: {}}, line: {querySelector: () => null}, bar: {}}).toggle(true);
  const press = (keys) => { for (const key of keys) area.dispatchEvent(Object.assign(new Event("keydown", {cancelable: true}), {key})); };
  return {area, pane, press, cm: globalThis.standInUnderTest};
}

test("vim stand-in: a place before the text is its start and a place after it its end", () => {
  const {cm} = vimOver("ab\ncd\nef");
  assert.deepEqual([{line: -1, ch: 2}, {line: 3, ch: 0}, {line: 1, ch: 9}, {line: 1}].map(cm.indexFromPos), [0, 8, 5, 5]);
});

test("vim stand-in: gj and gk keep the column that a person sees, with a tab as far as the next stop of 4", () => {
  for (const [text, at, keys, want] of [["\tx\n    abc", 1, "gj", 7], ["a\tx\nabcdef", 2, "gj", 8], ["abcdef\n\tx", 5, "gj", 8], ["\tx\nabcdef", 7, "gk", 1]]) {
    const {area, press} = vimOver(text, at);
    press(keys);
    assert.equal(area.selectionStart, want, JSON.stringify([text, keys]));
  }
});

test("vim stand-in: an indent leaves out the line where the range ends at its start", () => {
  for (const [head, want] of [[{line: 2, ch: 0}, "\ta\n\tb\nc"], [{line: 2, ch: 1}, "\ta\n\tb\n\tc"]]) {
    const {area, cm} = vimOver("a\nb\nc");
    cm.setSelection({line: 0, ch: 0}, head);
    cm.indentMore();
    assert.equal(area.value, want);
    cm.setSelection({line: 0, ch: 0}, head);
    cm.indentLess();
    assert.equal(area.value, "a\nb\nc");
  }
});

test("vim stand-in: a mark follows the changes: gone in deleted text, at the start of a replaced range, after it at its end; insertLeft moves it past text typed at it", () => {
  const markAfter = (at, change, options) => { const {cm} = vimOver("abcdef"), mark = cm.setBookmark({line: 0, ch: at}, options); change(cm); return mark.find()?.ch ?? null; };
  const replaceBtoD = (cm) => cm.replaceRange("XY", {line: 0, ch: 1}, {line: 0, ch: 4}), typeAtC = (cm) => cm.replaceRange("XY", {line: 0, ch: 2});
  assert.deepEqual([0, 1, 2, 4, 5].map((at) => markAfter(at, replaceBtoD)), [0, 1, null, 3, 4]);
  assert.deepEqual([markAfter(2, typeAtC), markAfter(2, typeAtC, {insertLeft: true})], [2, 4]);
});

test("vim stand-in: vim.js hears the changes and then the cursor at the end of an operation, while it is still open; a handler added after the first change hears none of them", () => {
  const {cm, area, pane} = vimOver("ab"), heard = [];
  cm.on("change", (_, change) => { for (let one = change; one; one = one.next) heard.push([one.text.join("\n"), area.value, Boolean(cm.curOp)]); });
  cm.on("cursorActivity", () => heard.push(["cursor", area.value, Boolean(cm.curOp)]));
  cm.operation(() => {
    cm.replaceRange("X", {line: 0, ch: 0});
    cm.on("change", () => heard.push("late"));
    cm.replaceRange("Y", {line: 0, ch: 1});
    pane.reveals = 0;
    cm.scrollIntoView();
    assert.deepEqual([heard, area.value, pane.reveals], [[], "ab", 0]);
  });
  assert.deepEqual([heard, pane.reveals, cm.curOp], [[["X", "XYab", true], ["Y", "XYab", true], ["cursor", "XYab", true]], 1, null]);
  cm.scrollIntoView();
  assert.equal(pane.reveals, 2, "outside an operation it scrolls at once");
});

test("vim stand-in: an edit of several ranges leaves the cursor at the end of the first and keeps one in each", () => {
  const {cm, area} = vimOver("abc\ndef\nghi");
  cm.setSelections([0, 1, 2].map((line) => ({anchor: {line, ch: 0}, head: {line, ch: 2}})));
  cm.replaceSelections(["1", "23", ""]);
  assert.deepEqual([area.value, area.selectionStart, cm.listSelections().map(({head}) => [head.line, head.ch])], ["1c\n23f\ni", 1, [[0, 1], [1, 2], [2, 0]]]);
});

test("vim stand-in: the selection that vim.js sets is no cursor move of the reader; another one is", () => {
  const {cm, area} = vimOver("abc def");
  let moves = 0;
  cm.on("cursorActivity", () => moves++);
  cm.setCursor(0, 4);
  assert.equal(moves, 1);
  document.dispatchEvent(new Event("selectionchange"));
  assert.equal(moves, 1);
  area.setSelectionRange(2, 2);
  document.dispatchEvent(new Event("selectionchange"));
  assert.equal(moves, 2);
});

test("vim contract: a quote motion after an open quote with many escaped spaces takes less than half a second", () => {
  const {press} = vimOver('a "b" "' + "\\ ".repeat(28), 4), start = performance.now();
  press('di"');
  assert.ok(performance.now() - start < 500);
});

test("vim contract: vim.js asks for the type of a character to tell an opening quote from a closing one, and % still goes to a bracket in a string", () => {
  for (const [text, at, want] of [['a "b" c "d"', 8, 'a "b" c ""'], ['a "b" c "d"', 4, 'a "" c "d"'], ['a "b" c "d"', 10, 'a "b" c ""'], ['a "b\\" x" "d"', 10, 'a "b\\" x" ""'], ['a "" "d"', 5, 'a "" ""'], ['"b" c', 0, '"" c'], ["a 'b' \"c\"", 6, "a 'b' \"\""]]) {
    const {area, press} = vimOver(text, at);
    press('di"');
    assert.equal(area.value, want, `${text} at ${at}`);
  }
  const CLOSING_QUOTES_AFTER_AN_ODD_COUNT = [['step a """\n  text\n  """ by="llm" file="x"', 'by="llm', 'by=""'], ['a #"C:\\dir\\"# by="llm" "z"', 'by="llm', 'by=""'], ['a #"the "What\'s new" section"# {', 'new', '"" section'],
    ['/* 5" */ a "b" "c"', 'a "b', 'a ""'], ['a "cut \\\n  e" by="llm" "z"', 'by="llm', 'by=""'], ['a "open\nb "c" "d"', 'b "c', 'b ""'], ['/* /* 5" */ */ a "b" "c"', 'a "b', 'a ""']];
  for (const [text, before, want] of CLOSING_QUOTES_AFTER_AN_ODD_COUNT) {
    const {area, press} = vimOver(text, text.indexOf(before) + before.length);
    press('di"');
    assert.ok(area.value.includes(want), `${text}: ${area.value}`);
  }
  const {area, press} = vimOver('a "(b)" {c}');
  press("%");
  assert.equal(area.selectionStart, 5);
});

test("vim stand-in: the line starts are found once for a draw, so 2,000 marks of a search in 3,000 lines cost less than 80 draws of one", () => {
  const {cm, pane} = vimOver(Array.from({length: 3000}, (_, line) => `step a${line} by=llm "beta"`).join("\n"));
  let marks = 0;
  pane.decorate = (drawn) => { marks = drawn.length; };
  const bestOfFive = (query) => Math.min(...Array.from({length: 5}, () => { const start = performance.now(); cm.addOverlay({query}); return performance.now() - start; }));
  const one = bestOfFive(/a2999/);
  assert.equal(marks, 1);
  const many = bestOfFive(/beta/);
  assert.ok(marks >= 2000, `${marks} marks`);
  assert.ok(many < 80 * one, `one mark in ${one} ms, ${marks} marks in ${many} ms`);
});
