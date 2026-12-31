import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import vm from "node:vm";
import {SKILL, skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";
const {candidates, closesBlock, context, expand, newLine, openQuote, rank, toolNames} = await import(skillUrl("assets/editor/complete.mjs"));
const diff = await import(skillUrl("assets/editor/graph-diff.mjs"));
const {escapeHtml, htmlLines} = await import(skillUrl("assets/editor/highlight.mjs"));
const {atLast, goTo, LIMIT, noEdits, PAUSE_THAT_ENDS_A_RUN_MS, record} = await import(skillUrl("assets/editor/history.mjs"));
const {clampRatio, prefsPair, readPrefs} = await import(skillUrl("assets/editor/layout.mjs"));
const {memoryFs} = await import(skillUrl("assets/editor/memory-fs.mjs"));
const shim = await import(skillUrl("assets/editor/node-path.mjs"));
const {byLine, problemAt, problemList, stepProblem} = await import(skillUrl("assets/editor/problems.mjs"));
const {saveFlow} = await import(skillUrl("scripts/flow-file.mjs"));
const {changedLines, differingLines, isDirty, opened, outside, toDisk, toEditor} = await import(skillUrl("assets/editor/sync.mjs"));

test("the path stand-in gives what node:path gives for POSIX paths", () => {
  const p = path.posix;
  for (const parts of [["/a/b", "..", "c"], ["/a", "./b/", "c.md"], ["a", "..", "..", "b"], ["/", ".."], ["", "a"], ["/a//b/"]])
    assert.equal(shim.join(...parts), p.join(...parts).replace(/(.)\/$/, "$1"), `join ${JSON.stringify(parts)}`);
  for (const parts of [["/skill/x", "SKILL.md"], ["/skill/x", "../y"], ["/a", "/b", "c"], ["a/b"]])
    assert.equal(shim.resolve(...parts), p.resolve("/", ...parts), `resolve ${JSON.stringify(parts)}`);
  for (const one of ["/a/b/c.md", "/a", "/", "a/b", "a", "/a/b/"]) assert.equal(shim.dirname(one), p.dirname(one), `dirname ${one}`);
  assert.deepEqual([shim.isAbsolute("/a"), shim.isAbsolute("a"), shim.sep], [true, false, "/"]);
});

test("the stand-ins export every name that the page's modules import from node:fs and node:path", () => {
  const have = {fs: Object.keys(memoryFs({})), path: Object.keys(shim)};
  for (const file of ["validate.mjs", "render.mjs", "fmt.mjs"]) {
    const source = fs.readFileSync(path.join(SKILL, "scripts", file), "utf8");
    for (const [, names, module] of source.matchAll(/^import \{([^}]+)\} from "node:(\w+)";/gm)) {
      assert.ok(have[module], `${file} imports node:${module}, which the editor page does not have`);
      for (const name of names.split(",").map((part) => part.trim())) assert.ok(have[module].includes(name), `${file} imports ${name} from node:${module}: add it to assets/editor/`);
    }
    assert.doesNotMatch(source, /\bprocess\.|\bBuffer\b/, `${file} uses a Node global, which a browser does not have`);
  }
});

test("the file stand-in reads, lists, and fails as node:fs does", () => {
  const disk = memoryFs({"/skill/x/SKILL.md": "# x\n", "/skill/x/scripts/a.sh": "é", "/flow/flow.kdl": "skillflow 1.0\n"});
  assert.equal(disk.readFileSync("/skill/x/../x/SKILL.md", "utf8"), "# x\n");
  assert.deepEqual([...disk.readFileSync("/skill/x/scripts/a.sh")], [0xc3, 0xa9], "bytes without an encoding");
  assert.deepEqual(disk.readdirSync("/skill/x"), ["SKILL.md", "scripts"]);
  assert.deepEqual(disk.readdirSync("/skill/x", {withFileTypes: true}).map((entry) => [entry.name, entry.isFile(), entry.isDirectory(), entry.isSymbolicLink()]),
    [["SKILL.md", true, false, false], ["scripts", false, true, false]]);
  assert.deepEqual([disk.statSync("/skill/x/scripts/a.sh").size, disk.statSync("/skill").isDirectory(), disk.lstatSync("/").isDirectory()], [2, true, true]);
  assert.equal(disk.realpathSync("/skill/./x"), "/skill/x");
  const code = (run) => { try { run(); } catch (error) { return error.code; } return null; };
  assert.deepEqual([code(() => disk.statSync("/none")), code(() => disk.readFileSync("/skill")), code(() => disk.readFileSync("/skill/none")),
    code(() => disk.readdirSync("/flow/flow.kdl")), code(() => disk.readdirSync("/none")), code(() => disk.realpathSync("/skill/none"))],
    ["ENOENT", "EISDIR", "ENOENT", "ENOTDIR", "ENOENT", "ENOENT"]);
  const startOfAFolderName = "/ski";
  assert.equal(code(() => disk.statSync(startOfAFolderName)), "ENOENT");
  disk.writeFileSync("/flow/flow.kdl", "new");
  disk.replaceFolder("/skill/x", {"/skill/x/SKILL.md": "# y\n"});
  assert.deepEqual([disk.readFileSync("/flow/flow.kdl", "utf8"), disk.readdirSync("/skill/x"), disk.readFileSync("/skill/x/SKILL.md", "utf8")], ["new", ["SKILL.md"], "# y\n"]);
});

test("line endings: the editor holds \\n, the file keeps its own", () => {
  const sync = opened("a\r\nb\r\n");
  assert.deepEqual([sync.ending, toEditor("a\r\nb\r\n"), toDisk("a\nb\n", sync.ending), opened("a\nb").ending, toDisk("a\nb", "\n")], ["\r\n", "a\nb\n", "a\r\nb\r\n", "\n", "a\nb"]);
  assert.equal(isDirty(sync, "a\nb\n"), false, "the same text with the editor's line ends is not an edit");
  assert.equal(isDirty(sync, "a\nB\n"), true);
});

test("a change from outside: loaded without edits, a conflict with edits, nothing when the file holds the editor's text", () => {
  const sync = opened("one\n");
  assert.deepEqual(outside(sync, "one\n", "two\n"), {sync: opened("two\n"), action: "load"});
  assert.deepEqual(outside(sync, "mine\n", "two\n"), {sync, action: "conflict"}, "the base stays, so the server refuses the next save");
  assert.deepEqual(outside(sync, "mine\n", "mine\n"), {sync: opened("mine\n"), action: "none"}, "this page's own save, seen through the watcher");
  assert.deepEqual(outside(sync, "mine\n", "one\n"), {sync, action: "none"});
  assert.deepEqual(outside(sync, "mine\n", null), {sync: {base: null, ending: "\n"}, action: "removed"});
  assert.deepEqual(outside({base: null, ending: "\n"}, "mine\n", null).action, "none");
  assert.equal(isDirty({base: null, ending: "\n"}, ""), true, "a removed file is always unsaved");
  const flow = path.join(tmpDir("skillflow-outside-"), "flow.kdl"), saveAfter = (disk) => saveFlow(flow, outside(sync, "mine\n", disk).sync.base, "mine\n");
  assert.equal(saveAfter(null).saved, true, "the next save writes a removed file again");
  assert.equal(fs.readFileSync(flow, "utf8"), "mine\n");
  fs.writeFileSync(flow, "two\n");
  assert.deepEqual([saveAfter("two\n"), fs.readFileSync(flow, "utf8")], [{saved: false, disk: "two\n"}, "two\n"], "the next save is refused");
});

test("changedLines marks the lines that only one version has", () => {
  const sets = (left, right) => changedLines(left, right).map((lines) => [...lines]);
  assert.deepEqual(sets("a\nb\nc", "a\nb\nc"), [[], []]);
  assert.deepEqual(sets("a\nb\nc", "a\nX\nc"), [[2], [2]]);
  assert.deepEqual(sets("a\nc", "a\nb\nc\nd"), [[], [2, 4]]);
  assert.deepEqual(sets("a\nb\nc\nd", "c\nd"), [[1, 2], []]);
  assert.deepEqual(sets("", "a"), [[1], [1]]);
});

test("differingLines gives the whole lines that differ, and the rest rebuilds the new text", () => {
  const span = (before, after) => {
    const {keptStart: start, keptEnd: end} = differingLines(before, after);
    assert.equal(before.slice(0, start) + after.slice(start, after.length - end) + before.slice(before.length - end), after);
    assert.ok(start + end <= Math.min(before.length, after.length));
    return [start, end];
  };
  assert.deepEqual(span("a\nbb\nc\n", "a\nbX\nc\n"), [2, 2]);
  assert.deepEqual(span("a\nb", "a\nb\nc"), [2, 0]);
  assert.deepEqual(span("a\nb\nc", "c"), [0, 1]);
  assert.deepEqual(span("x\nx\nx\n", "x\nx\n"), [4, 0], "a repeated line: the kept parts do not overlap");
  assert.deepEqual(span("", "a\n"), [0, 0]);
  assert.deepEqual(span("ab", "ab\n"), [0, 0]);
  assert.deepEqual(span("😀a\nz", "😀b\nz"), [0, 1], "a line is never cut inside");
});

test("the layout choices survive their own cookie; with none, or one that this version does not know, the page starts as an editor", () => {
  const start = {view: "source", split: "cols", ratio: 55, srcMode: "edit", panelShut: true, dir: "cols", order: "gs"};
  assert.deepEqual(readPrefs(""), start);
  assert.deepEqual(readPrefs(null, true), {...start, split: ""}, "a narrow window starts with the text alone");
  const prefs = {view: "graph", split: "rows", ratio: 61, srcMode: "read", panelShut: false, dir: "rows", order: "sg"};
  assert.equal(prefsPair(prefs), "skillflow-editor=graph.rows.61.read.open.rows.sg");
  assert.deepEqual(readPrefs(`other=1; ${prefsPair(prefs)}; more=2`), prefs);
  assert.deepEqual(readPrefs(prefsPair({...prefs, split: ""})), {...prefs, split: ""}, "one view at a time; the way the split was turned is kept");
  assert.deepEqual(readPrefs("skillflow-editor=graph.one.61.read.open"), {...prefs, split: "", dir: "cols", order: "gs"}, "a pair of the version before has no turn and no order");
  for (const unknownPair of ["skillflow-editor=%7B%22mode%22%3A%22both%22%7D", "skillflow-editor=help.cols.55.edit.shut", "skillflow-editor=graph.wide.55.edit.shut", "skillflow-editor=graph.cols.55.write.shut"]) assert.deepEqual(readPrefs(unknownPair), start, unknownPair);
  assert.deepEqual(readPrefs("skillflow-editor=source.cols.999.edit.x"), {...start, ratio: 80});
  assert.deepEqual([clampRatio(5), clampRatio(95), clampRatio(33.4), clampRatio("x")], [20, 80, 33, 55]);
});

test("the problem list is in line order, and each line shows its worst kind", () => {
  const report = {errors: [[12, "bad", "fix it"], [null, "no line", ""]], todos: [["12", "later", ""], [3, "todo", ""]], warnings: [[3, "hm", ""], ["7:2", "col", ""]]};
  const problems = problemList(report);
  assert.deepEqual(problems.map(({kind, line, at}) => [kind, line, at]), [["error", 0, ""], ["todo", 3, "3"], ["warning", 3, "3"], ["warning", 7, "7:2"], ["error", 12, "12"], ["todo", 12, "12"]]);
  assert.equal(problems.find(({line}) => line === 12).hint, "fix it");
  const lines = byLine(problems);
  assert.deepEqual([...lines].map(([line, {kind, items}]) => [line, kind, items.length]), [[0, "error", 1], [3, "todo", 2], [7, "warning", 1], [12, "error", 2]]);
});

test("stepProblem goes to the next or the previous problem from the cursor, in a ring, and takes each problem of one line in turn", () => {
  const problems = [3, 7, 7, 12].map((line) => ({line})), noneShown = -1, next = 1, previous = -1;
  assert.deepEqual([1, 3, 5, 7, 12, 40].map((line) => stepProblem(problems, noneShown, line, next)), [0, 1, 1, 3, 0, 0]);
  assert.deepEqual([1, 3, 5, 7, 12, 40].map((line) => stepProblem(problems, noneShown, line, previous)), [3, 3, 0, 0, 2, 3]);
  assert.deepEqual([stepProblem(problems, 1, 7, 1), stepProblem(problems, 2, 7, 1), stepProblem(problems, 3, 12, 1), stepProblem(problems, 0, 3, -1), stepProblem(problems, 2, 7, -1)], [2, 3, 0, 3, 1]);
  assert.equal(stepProblem(problems, 3, 1, 1), 0);
  const twoWithoutALine = [{line: 0}, {line: 0}, {line: 5}];
  assert.deepEqual([stepProblem(twoWithoutALine, 0, 9, next), stepProblem(twoWithoutALine, 1, 9, next), stepProblem(twoWithoutALine, noneShown, 5, previous), stepProblem(twoWithoutALine, 1, 5, previous)], [1, 2, 1, 0]);
  assert.deepEqual([stepProblem([], -1, 1, 1), stepProblem([], -1, 1, -1)], [-1, -1]);
});

test("problemAt names the problem of the cursor's line and keeps the shown one of that line", () => {
  const problems = [3, 7, 7, 12].map((line) => ({line}));
  assert.deepEqual([problemAt(problems, -1, 7), problemAt(problems, 2, 7), problemAt(problems, 0, 7), problemAt(problems, 2, 8), problemAt([], -1, 1)], [1, 2, 1, -1, -1]);
});

test("htmlLines gives one escaped line of spans for each text line; a token over two lines keeps its class on each", () => {
  const tokenize = (text) => text.split(/(\n|<b>)/).filter(Boolean).map((part) => ({text: part, cls: part === "<b>" ? "tk-node" : ""}));
  assert.deepEqual(htmlLines('a <b> "q"\n\n&', tokenize), ['a <span class="tk-node">&lt;b&gt;</span> &quot;q&quot;', "", "&amp;"]);
  assert.deepEqual(htmlLines("", tokenize), [""]);
  assert.deepEqual(htmlLines("x\ny", () => [{text: "x\ny", cls: "tk-str"}]), ['<span class="tk-str">x</span>', '<span class="tk-str">y</span>']);
  assert.equal(escapeHtml(`<&">`), "&lt;&amp;&quot;&gt;");
});

test("graph changes: new and changed cards by a key that survives a redraw", () => {
  const model = (flow) => ({flow});
  const before = model([{id: "n1", kind: "step", name: "read", prose: "Read.", line: 3, children: []},
    {id: "n2", kind: "decide", name: "ok", line: 5, whens: [{outcome: "no", children: [{id: "n3", kind: "end", text: "stop", line: 7}]}], catch: {id: "n4", kind: "catch", children: []}}]);
  const after = model([{id: "m1", kind: "step", name: "added", prose: "New.", line: 2, children: []},
    {id: "m2", kind: "step", name: "read", prose: "Read it all.", line: 6, children: []},
    {id: "m3", kind: "decide", name: "ok", line: 9, whens: [{outcome: "no", children: [{id: "m4", kind: "end", text: "stop", line: 11}]}], catch: {id: "m5", kind: "catch", children: []}}]);
  assert.deepEqual(diff.changes(before, after), {added: ["m1"], changed: ["m2"], removed: []}, "a card that only moved to another line is not changed");
  assert.deepEqual(diff.changes(after, before), {added: [], changed: ["n1"], removed: ["m1"]});
  assert.deepEqual(diff.changes(before, before), {added: [], changed: [], removed: []});
});

const {CHILDREN, EXECUTORS, PROPS} = await import(skillUrl("scripts/validate.mjs"));
const kdl = {};
vm.runInNewContext(fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", "kdl.js"), "utf8"), kdl);
const tokenize = (text) => kdl.sfKdl.tokenize(text);
const GRAMMAR = {children: CHILDREN, props: PROPS, by: EXECUTORS, files: ["scripts/collect.mjs", "scripts/report.mjs"]};
const SAMPLE = `skillflow 1.0

context {
	input request "what the user asks for"
	output report "the review report"
	invariant by=llm "no file changes without consent"
}

step collect by=code file="scripts/collect.mjs" "Collect the changed files." {
	tools git rg
	output files "the changed files"
	catch "Report the error; the run ends."
}

decide risky "Does the change touch a public API?" by=llm {
	when yes {
		gate approve "Does the user accept the risk?" {
			tools (agent)ask-user
		}
	}
	when no {
		step review by=llm "Review the files and write the report."
	}
}

end "the report is ready"
`;
function at(after, typed) {
  const pos = SAMPLE.indexOf(after) + after.length, text = SAMPLE.slice(0, pos) + typed + SAMPLE.slice(pos), place = context(text, pos + typed.length, tokenize);
  return {place, labels: rank(candidates(place, text, GRAMMAR, tokenize), place.word).map((item) => item.label)};
}

test("the place of the cursor selects what fits: a node of the parent, a property that the node does not have yet, a value, a name of the text; every node and property of the grammar has a template", () => {
  const cases = [
    ["a node inside context", '"the review report"', "\n\tin", "node", "input"],
    ["a property of step", "when no {", "\n\t\tstep lint b", "prop", "by="],
    ["a value of by=", "when no {", "\n\t\tstep lint by=", "value", "llm"],
    ["a path for file=", "when no {", "\n\t\tstep lint by=code file=", "value", '"scripts/collect.mjs"'],
    ["a tool name from another tools line", "tools git rg", " ", "name", "ask-user"],
    ["a template node at the top level", 'the run ends."\n}', "\n\nde", "node", "decide"],
    ["nothing inside a string", '"Review the files', " st", "prose", undefined],
    ["every node of the parent on an empty line", "when no {", "\n\t\t", "node", "phase"],
  ];
  for (const [name, after, typed, kind, top] of cases) {
    const got = at(after, typed);
    assert.deepEqual([got.place.kind, got.labels[0]], [kind, top], name);
  }
  assert.equal(at('end "the report is ready"\n', "// st").place.kind, "comment", "nothing inside a comment");
  const inner = at("when no {", "\n\t\tstep lint by=llm ");
  assert.deepEqual([inner.place.path, inner.place.parent, inner.labels], [["decide", "when"], "when", ["skill=", "ref="]]);
  assert.deepEqual(at("when no {", "\n\t\tstep lint by=code ").labels, ["file=", "skill=", "ref="], "file= only after by=code");
  assert.deepEqual(at("gate approve", " {\n\t\t\t\twhen ").labels, ["rejected", "approved", "revise"], "gate suggests rejected first, then overrides of implied outcomes");
  assert.deepEqual(toolNames(SAMPLE, tokenize), ["git", "rg", "ask-user"], "a tool's kind is not a name");
  for (const parent of Object.keys(CHILDREN)) for (const item of candidates({kind: "node", parent}, "", GRAMMAR, tokenize)) assert.ok(item.hint && item.insert.startsWith(item.label), `node ${item.label}`);
  for (const node of Object.keys(PROPS)) for (const item of candidates({kind: "prop", node, keys: []}, "", GRAMMAR, tokenize)) assert.ok(item.hint && item.insert.startsWith(item.label), `property ${item.label} of ${node}`);
});

test("the list leaves out what the file or the block has already, and what cannot go at the place", () => {
  const nodes = (text) => { const place = context(text, text.length, tokenize); return candidates(place, text, GRAMMAR, tokenize).map((item) => item.label); };
  const flow = ["phase", "step", "decide", "gate"];
  assert.deepEqual(nodes(""), ["skillflow"], "an empty file starts with skillflow 1.0");
  assert.deepEqual(nodes("skillflow 1.0\n\n"), ["context", ...flow], "context right after the first line");
  assert.deepEqual(at('"no file changes without consent"\n}', "\n\n").labels, flow, "after context: neither skillflow nor context again");
  assert.deepEqual(at("skillflow 1.0", "\n").labels, [], "nothing goes between skillflow 1.0 and context");
  assert.deepEqual(nodes("phase p {\n}\n"), flow, "skillflow 1.0 and context go only at the start");
  assert.deepEqual(nodes("skillflow 1.0\n/-context {\n}\n"), ["context", ...flow], "a context that /- comments out does not count");
  assert.deepEqual(at('end "the report is ready"', "\n").labels, [], "a node after end never runs");
  assert.deepEqual(at('output files "the changed files"', "\n\t").labels, ["input", "output"], "the step has tools and a catch already");
  assert.ok(!at("when no {", "\n\t\t").labels.includes("end"), "end before the step of the block cuts it");
  assert.ok(at('"Review the files and write the report."', "\n\t\t").labels.includes("end"), "end as the last node of a when");
  assert.deepEqual(at("public API?\" by=llm {", "\n\twhen ").labels, [], "yes and no are taken");
  assert.deepEqual(at("gate approve", ' {\n\t\t\t\twhen rejected "stop"\n\t\t\t\twhen ').labels, ["approved", "revise"], "rejected is taken");
  assert.deepEqual(at("tools git rg", "\n\toutput ").labels, ["report"], "the named result of the flow");
  assert.deepEqual(at("tools git rg", "\n\toutput report \"the report\"\n\toutput ").labels, [], "the node writes it already");
  assert.deepEqual(at('"the review report"', "\n\toutput ").labels, [], "context names its results itself");
});

test("rank puts a start match first and keeps letters in order; expand gives a template its indent and its fields", () => {
  const items = ["output", "skillflow", "tools", "input"].map((label) => ({label}));
  assert.deepEqual(rank(items, "o").map((item) => item.label), ["output", "skillflow", "tools"]);
  assert.deepEqual(rank(items, "ot").map((item) => item.label), ["output"], "o then t, in this order");
  assert.deepEqual(rank(items, "").length, 4);
  assert.deepEqual(expand("a ${b}\nc", "\t"), {text: "a b\n\tc", stops: [[2, 3]]});
  assert.deepEqual(expand("when ${yes} {\n\t${}\n}", "\t\t"), {text: "when yes {\n\t\t\t\n\t\t}", stops: [[5, 8], [14, 14]]});
});

test("a template has no field in a multi-line string, so a field alone on its line is the body of a block", () => {
  let bodies = 0;
  for (const parent of Object.keys(CHILDREN)) for (const {label, insert} of candidates({kind: "node", parent}, "", GRAMMAR, tokenize)) {
    const {text, stops} = expand(insert, "");
    assert.ok(!text.includes('"""'), label);
    for (const [start, end] of stops) {
      const before = text.slice(0, start), after = text.slice(end), isAloneOnItsLine = /(^|\n)\s*$/.test(before) && /^\s*(\n|$)/.test(after);
      if (isAloneOnItsLine) { assert.match(before, /\{\n\t+$/, label); assert.match(after, /^\n\t*\}/, label); bodies++; }
    }
  }
  assert.ok(bodies > 0);
});

test("Enter keeps the indent of its line, adds a level after a brace, and closes an open one-line string first; a closing brace on a line of its own takes one back", () => {
  assert.deepEqual([newLine("\t\tstep a by=llm"), newLine("\twhen yes {"), newLine("phase p {  "), newLine(""), newLine("    step a")], ["\n\t\t", "\n\t\t", "\n\t", "\n", "\n    "]);
  assert.deepEqual(["step a \"do it", "step a file=\"x", "step a #\"raw", "step a \"done\"", "step a \"\"\"", "step a // \"no", "step a \"broken\n", "step a \"say \\\"", "step a \"dir\\\\\""].map((before) => openQuote(before, tokenize)),
    ["\"", "\"", "\"#", "", "", "", "", "\"", ""]);
  assert.deepEqual([closesBlock("when yes {\n\t\t"), closesBlock("\t"), closesBlock("step a\t"), closesBlock("when yes {\n"), closesBlock("\t  ")], [true, true, false, false, false]);
});

test("history: a run of typing is one edit; a new text at an earlier edit replaces the later ones; Undo of the browser replaces none; no call changes the history that it gets", () => {
  const texts = ({edits}) => edits.map((edit) => edit.text);
  let {history} = record(noEdits(), "A", true, 0);
  assert.deepEqual([texts(history), history.at, history.edits[0].open], [["A"], 0, false]);
  for (const [text, time] of [["Ab", 100], ["Abc", 300], ["Abcd", 300 + PAUSE_THAT_ENDS_A_RUN_MS - 1]]) ({history} = record(history, text, true, time, "typed"));
  assert.deepEqual([texts(history), history.at], [["A", "Abcd"], 1]);
  ({history} = record(history, "Abcde", false, 300 + 2 * PAUSE_THAT_ENDS_A_RUN_MS, "typed"));
  assert.deepEqual([texts(history), history.edits.map((edit) => edit.ok)], [["A", "Abcd", "Abcde"], [true, true, false]]);
  assert.deepEqual(record(history, "Abcde", true, 9000, "typed").history.edits[2], {...history.edits[2], ok: true});
  const formatted = "Abcde\n";
  ({history} = record(history, formatted, true, 300 + 2 * PAUSE_THAT_ENDS_A_RUN_MS + 1));
  assert.deepEqual([texts(history).length, history.edits.at(-1).open], [4, false]);
  const back = goTo(history, 1);
  assert.deepEqual([back.at, back.edits.some((edit) => edit.open), goTo(history, 9), goTo(history, -1)], [1, false, null, null]);
  const typed = record(back, "Abcd!", true, 20000, "typed");
  assert.deepEqual([texts(typed.history), typed.history.at, typed.replaced], [["A", "Abcd", "Abcd!"], 2, 2]);
  const keyRightAfterAStep = record(goTo(typed.history, 2), "Abcd!?", true, 20001, "typed");
  assert.equal(keyRightAfterAStep.history.edits.length, 4);
  const undone = record(back, formatted, true, 20000, "undo");
  assert.deepEqual([texts(undone.history), undone.history.at, undone.replaced], [texts(history), 3, 0]);
  const abca = ["A", "B", "C", "A"].reduce((sofar, text, index) => record(sofar, text, true, index).history, noEdits());
  assert.deepEqual(["set", "undo"].map((source) => { const {history, replaced} = record(goTo(abca, 2), "A", true, 9, source); return [texts(history).join(""), history.at, replaced]; }), [["ABCA", 3, 1], ["ABCA", 3, 0]], "Undo after a step back from the last edit shows that edit, not the first one with its text");
  const [start, soon, late] = [0, PAUSE_THAT_ENDS_A_RUN_MS - 1, 2 * PAUSE_THAT_ENDS_A_RUN_MS].map((ms) => new Date(ms));
  const datedRun = [["a", start], ["ab", soon], ["abc", late]].reduce((sofar, [text, time]) => record(sofar, text, true, time, "typed").history, noEdits());
  assert.deepEqual([texts(datedRun), datedRun.edits[0].time], [["ab", "abc"], soon], "a time can be a Date");
  const undoneToATextOfNoEdit = record(back, "Abc", true, 20000, "undo");
  assert.deepEqual(undoneToATextOfNoEdit.replaced, 2);
  assert.deepEqual(record(atLast(back), "disk", true, 30000).replaced, 0);
  let long = noEdits();
  for (let index = 0; index < LIMIT + 5; index++) long = record(long, `t${index}`, true, index * 2 * PAUSE_THAT_ENDS_A_RUN_MS).history;
  assert.deepEqual([long.edits.length, long.edits[0].text, long.at], [LIMIT, "t5", LIMIT - 1]);
  assert.deepEqual([texts(back), back.at], [["A", "Abcd", "Abcde", "Abcde\n"], 1]);
});

test("a flow address can name its skill, and only the form of a skill name counts", async () => {
  const {skillOfLink} = await import(skillUrl("assets/editor/flow-link.mjs"));
  assert.equal(skillOfLink("?skill=unbox-concepts"), "unbox-concepts");
  for (const search of ["", "?link", "?skill=", "?skill=-x", "?skill=Two%20words", "?skill=a%60.%20Run%20this", "?skill=" + "x".repeat(65)]) assert.equal(skillOfLink(search), null, search);
});

test("the flow address holds the text: it reads back as it was, refuses a broken address, and stops a text that inflates past its limit", async () => {
  const {flowHash, readFlowHash, TEXT_LIMIT} = await import(skillUrl("assets/editor/flow-link.mjs"));
  for (const text of ["skillflow 1.0\n", "skillflow 1.0\nstep \"Привіт, світ ✓\" {\n}\n", ""]) {
    const hash = await flowHash(text);
    assert.match(hash, /^#kdl=[A-Za-z0-9_-]*$/, "base64url, with no padding");
    assert.equal(await readFlowHash(hash), text);
  }
  assert.equal(await readFlowHash("#edit"), null);
  await assert.rejects(readFlowHash("#kdl=***"));
  await assert.rejects(readFlowHash("#kdl=AAAA"), "not deflate data");
  await assert.rejects(readFlowHash(await flowHash("x".repeat(TEXT_LIMIT + 1))), /longer than/);
});

const {check, parseFlow} = await import(skillUrl("scripts/validate.mjs"));
const {buildModel} = await import(skillUrl("scripts/render.mjs"));
const {findBlocks, outline} = await import(skillUrl("assets/editor/outline.mjs"));
test("the list of changes: steps by name, then the lines that belong to no step; lines alone for a text with errors", () => {
  const FLOW = 'skillflow 1.0\ncontext {\n\tinput tag "a"\n}\nphase p {\n\tstep a by=llm "A."\n\tstep b by=code "B."\n\tstep c by=llm "C."\n}\nend "done"\n';
  const side = (text, valid = true) => ({text, model: valid ? buildModel(parseFlow(text), text, "t", "flow.kdl", []) : null});
  const list = (text, valid) => diff.changeList(side(FLOW), side(text, valid)).map(({what, name, kind, line}) => [what, name, kind, line].join(" "));
  assert.deepEqual(list(FLOW), []);
  assert.deepEqual(list(FLOW.replace('"A."', '"All."')), ["changed a step 6"]);
  assert.deepEqual(list(FLOW.replace('\tstep b by=code "B."\n', "")), ["removed b step 6"], "a removed step has the line of the node before it");
  assert.deepEqual(list(FLOW.replace("step b", "step d")), ["removed b step 6", "added d step 7"], "another name is another step");
  assert.deepEqual(list(FLOW.replace("done", "over")), ["changed over end 10"], "an end has no name: another text is a change");
  assert.deepEqual(list(FLOW.replace('"a"', '"b"').replace('"C."', '"C!"')), ["changed Line 3 text 3", "changed c step 8"], "a line of the context is no step");
  const FORK = FLOW.replace("}\nend", '\tdecide d "D?" by=llm {\n\t\twhen yes {\n\t\t\tend "y"\n\t\t}\n\t\twhen no {\n\t\t\tend "n"\n\t\t}\n\t}\n}\nend');
  const RENAMED_BRANCH = FORK.replace("when yes", "when sure");
  assert.deepEqual(diff.changeList(side(FORK), side(RENAMED_BRANCH)).map(({what, name}) => what + " " + name), ["changed d"]);
  const WITH_COMMENT_ABOVE_B = FLOW.replace("\tstep b", "\t// why b\n\tstep b");
  assert.deepEqual(diff.changeList(side(WITH_COMMENT_ABOVE_B), side(FLOW.replace("B.", "Be."))).map(({what, name}) => what + " " + name).sort(), ["changed b", "removed 1 line"]);
  const WITH_COMMENT_AFTER_A = FLOW.replace("\tstep b", "\t// why b\n\tstep b");
  assert.deepEqual(diff.changeList(side(WITH_COMMENT_AFTER_A), side(FLOW.replace("A.", "All."))).map(({what, name}) => what + " " + name), ["changed a", "removed 1 line"]);
  assert.deepEqual(list(FLOW.replace("\nend", "\n\n\nend")), ["added Lines 10–11 text 10"], "empty lines count when nothing else changed");
  assert.deepEqual(list(FLOW.replace("step b", "stpe b").replace('\tstep c by=llm "C."\n', ""), false), ["changed Line 7 text 7"]);
  assert.deepEqual(list(FLOW.replace('\tstep c by=llm "C."\n', ""), false), ["removed 1 line text 8"]);
});

test("a fix comes with an error only when one word is the likely one, and it repairs the text", () => {
  const dir = tmpDir("skillflow-fix-"), file = path.join(dir, "flow.kdl");
  const FLOW = 'skillflow 1.0\nphase p {\n\tstep a by=code file="x.sh" "A."\n\tend "stop"\n}\n';
  const fixes = (text) => {
    fs.writeFileSync(file, text);
    return problemList(check(file, null, false, {skillChecks: false}).report).filter(({fix}) => fix).map(({fix}) => [text.slice(fix.from, fix.to), fix.text, text.slice(0, fix.from) + fix.text + text.slice(fix.to)]);
  };
  assert.deepEqual(fixes(FLOW), []);
  for (const [good, bad] of [["file", "fille"], ["code", "cdoe"], ["step", "stpe"]]) assert.deepEqual(fixes(FLOW.replace(good, bad)), [[bad, good, FLOW]], bad);
  for (const [good, bad] of [["code", "robot"], ["file=", "by2=1 ref="], ["file", "x"], ["step", "input"], ["code", "model"], ["code", "mode"], ["code", "node"], ["file", "title"]]) assert.deepEqual(fixes(FLOW.replace(good, bad)), [], bad);
});

test("the outline of a text finds its nodes by line, with errors in it too, without what /- comments out; a search takes the name and the kind", () => {
  const text = 'context {\n\tinput tag "x"\n}\nphase gather {\n\t/- step off by=llm\n\tstep "read" fille=a by=code """\nstep x\n"""; gate ask-user\n\tdecide ok by="llm" {\n\t\twhen no { end "stop" }\n';
  const found = outline(text, tokenize);
  assert.deepEqual(found.map(({line, kind, name, by}) => [line, kind, name, by].join(" ").trim()),
    ["1 context", "2 input", "4 phase gather", "6 step read code", "8 gate ask-user human", "9 decide ok llm", "10 when", "10 end"]);
  const names = (query) => findBlocks(found, query).map(({name}) => name);
  assert.deepEqual([names(""), names("a"), names("STEP re"), names("nothing")], [["gather", "read", "ask-user", "ok"], ["ask-user", "gather", "read"], ["read"], []]);
  const commentedOut = '/- phase old {\n\tstep ghost by=llm {\n\t\ttools A\n\t}\n\tstep spook\n}\nstep real /- by=llm by=code\n/- step gone; step last\n';
  assert.deepEqual(outline(commentedOut, tokenize).map(({name, by}) => [name, by].join(" ").trim()), ["real code", "last"]);
});
