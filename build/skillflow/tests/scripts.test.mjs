import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {EventEmitter} from "node:events";
import fs from "node:fs";
import http from "node:http";
import {syncBuiltinESMExports} from "node:module";
import path from "node:path";
import {mock, test} from "node:test";
import vm from "node:vm";
import {SKILL, skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";
const {candidates, context, toolNames} = await import(skillUrl("assets/editor/complete.mjs"));
const {findFlows, resolveTarget} = await import(skillUrl("scripts/ctl.mjs"));
const {editorPage, tree} = await import(skillUrl("scripts/edit-page.mjs"));
const {startEditor} = await import(skillUrl("scripts/edit.mjs"));
const {replaceFile} = await import(skillUrl("scripts/flow-file.mjs"));
const {formatFlow, isTheSameFlow} = await import(skillUrl("scripts/fmt.mjs"));
const {buildModel, findMention, VIEWER_LIBS, viewerScript} = await import(skillUrl("scripts/render.mjs"));
const {main} = await import(skillUrl("scripts/skillflow.mjs"));
const {check, CHILDREN, EXECUTORS, findSkillDir, follow, isFile, KDL_LINES, LARGEST_SCANNED_FILE_BYTES, lineOf, parseFlow, PROPS, Report, unclearLines} = await import(skillUrl("scripts/validate.mjs"));

const CLI = path.join(SKILL, "scripts/skillflow.mjs");
const PRINTS_KEYCHAIN_ERRORS_TO_STDERR_IN_A_SANDBOX = "NODE_USE_SYSTEM_CA";
delete process.env[PRINTS_KEYCHAIN_ERRORS_TO_STDERR_IN_A_SANDBOX];
const FLOW = 'skillflow 1.0\n\nstep read by=llm "Read the request."\n';
const NOT_FOR_ROOT = {skip: process.getuid?.() === 0 && "root reads any file"};

function folder(files) {
  const dir = fs.realpathSync(tmpDir("skillflow-scripts-"));
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
    fs.writeFileSync(path.join(dir, file), text);
  }
  return dir;
}
function checked(body, files = {}, skill = null) {
  const dir = folder({"flow.kdl": `skillflow 1.0\n${body}`, ...files});
  return check(path.join(dir, "flow.kdl"), skill && path.join(dir, skill));
}
function printed(argv) {
  const out = [], {log} = console;
  console.log = (line) => out.push(line);
  try { return {code: main(argv), out: out.join("\n")}; } finally { console.log = log; }
}
const modelOf = (body) => { const text = `skillflow 1.0\n${body}`; return buildModel(parseFlow(text), text, "t", "flow.kdl", []); };
const saveAsEditorsDo = (file, text) => { fs.writeFileSync(file + ".swap", text); fs.renameSync(file + ".swap", file); };
const within = (ms, promise, what) => { let timer; return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error(`${what}: nothing in ${ms} ms`)), ms); })]).finally(() => clearTimeout(timer)); };

async function pageOf(url) {
  const stop = new AbortController(), response = await fetch(url + "events", {signal: stop.signal}), seen = [];
  let tell = () => {}, raw = "";
  const reading = (async () => { for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) { raw += chunk; for (let end; (end = raw.indexOf("\n\n")) >= 0; raw = raw.slice(end + 2)) { seen.push(raw.slice(0, end)); tell(); } } })().catch(() => {});
  const got = async (part) => { while (!seen.some((event) => event.includes(part))) await new Promise((done) => { tell = done; }); };
  return {seen, gets: (part, ms = 10000) => within(ms, got(part), part), leave: () => { stop.abort(); return reading; }};
}
async function withFsWatch(replacement, run) {
  const real = fs.watch;
  fs.watch = replacement(real);
  syncBuiltinESMExports();
  try { return await run(); } finally { fs.watch = real; syncBuiltinESMExports(); }
}

test("replaceFile: a process that stops in the middle of the write leaves the whole old file", () => {
  const dir = folder({"flow.kdl": FLOW}), flow = path.join(dir, "flow.kdl");
  const crash = `import fs from "node:fs"; import {syncBuiltinESMExports} from "node:module";
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, text) => { write(file, text.slice(0, text.length / 2)); process.exit(7); };
    syncBuiltinESMExports();
    (await import(${JSON.stringify(skillUrl("scripts/flow-file.mjs"))})).replaceFile(${JSON.stringify(flow)}, "new text of the flow\\n");`;
  assert.equal(spawnSync(process.execPath, ["--input-type=module", "-e", crash]).status, 7);
  assert.equal(fs.readFileSync(flow, "utf8"), FLOW);
});

test("replaceFile: a rename that fails gives its error, keeps the old file and leaves no temporary file", () => {
  const dir = folder({"flow.kdl": FLOW}), flow = path.join(dir, "flow.kdl"), rename = fs.renameSync;
  fs.renameSync = () => { throw Object.assign(new Error("no space"), {code: "ENOSPC"}); };
  syncBuiltinESMExports();
  try { assert.throws(() => replaceFile(flow, "new\n"), {code: "ENOSPC"}); } finally { fs.renameSync = rename; syncBuiltinESMExports(); }
  assert.deepEqual([fs.readFileSync(flow, "utf8"), fs.readdirSync(dir)], [FLOW, ["flow.kdl"]]);
});

test("fmt compares what must stay: comments, order and values, also of a long string in a node that `/-` comments out; the indentation may change", () => {
  const flow = 'skillflow 1.0\n// why\nstep a by=llm\n/- step b by=llm """\n  - One.\n    - Two.\n  """\n';
  const moved = flow.replaceAll("\n  ", "\n\t\t");
  assert.equal(isTheSameFlow(flow, moved), true);
  for (const [what, other] of [["a hidden string", flow.replace("Two", "Tow")], ["its inner indentation", flow.replace("    - Two", "   - Two")], ["a comment", flow.replace("why", "how")],
    ["the order", 'skillflow 1.0\nstep a by=llm\n// why\n' + flow.slice(flow.indexOf("/-"))], ["a node", flow.replace("step a", "step c")]]) {
    assert.notEqual(other, flow, what);
    assert.equal(isTheSameFlow(flow, other), false, what);
  }
});

test("fmt empties a row of a long string that holds only spaces, whatever its length, and the value stays", () => {
  const flow = (row) => `skillflow 1.0\n\nstep a by=llm """\n    One.\n${row}\n    Two.\n    """\n`;
  for (const row of [" ", "    ", "          ", "\t"]) {
    const out = formatFlow(flow(row));
    assert.equal(out, 'skillflow 1.0\n\nstep a by=llm """\n\tOne.\n\n\tTwo.\n\t"""\n', JSON.stringify(row));
    assert.equal(parseFlow(out).nodes[1].getArgument(1), parseFlow(flow(row)).nodes[1].getArgument(1));
  }
});

test("a file in a locked folder is no file", NOT_FOR_ROOT, () => {
  const dir = folder({"locked/a.sh": "echo\n"}), locked = path.join(dir, "locked");
  assert.equal(isFile(path.join(locked, "a.sh")), true);
  fs.chmodSync(locked, 0);
  try { assert.equal(isFile(path.join(locked, "a.sh")), false); } finally { fs.chmodSync(locked, 0o755); }
});

test("a flow that does not parse: findSkillDir still looks beside it; validate and render without --skill and -o name the place of the error and write nothing", () => {
  const dir = folder({"sk/SKILL.md": "# sk\n", "sk/flow.kdl": 'skillflow 1.0\nstep a by=llm "open\n'}), flow = path.join(dir, "sk/flow.kdl");
  assert.equal(findSkillDir(flow), path.join(dir, "sk"));
  for (const command of ["validate", "render"]) {
    const {code, out} = printed([command, flow]);
    assert.equal(code, 1, command);
    assert.match(out, /flow\.kdl:3:1: error: /, command);
  }
  assert.deepEqual([fs.readdirSync(dir), fs.readdirSync(path.join(dir, "sk")).sort()], [["sk"], ["SKILL.md", "flow.kdl"]]);
});

test("KDL_LINES breaks a text at the places where the parser counts a line", () => {
  for (const lineBreak of ["\n", "\r", "\r\n", "\v", "\f", "\x85", "\u2028", "\u2029"]) {
    const above = `a${lineBreak}${lineBreak}`;
    assert.equal(above.split(KDL_LINES).length, lineOf(parseFlow(above + "b").nodes[1]), JSON.stringify(lineBreak));
  }
});

test("a `// ?` mark counts after any string with three quotes in it, and never inside a string or a block comment", () => {
  const MARK = "// ? open (SKILL.md:1)", counted = (text) => unclearLines(text).map(([line, note]) => `${line} ${note}`);
  for (const above of ['step a by=llm #"say """ once"#', 'step a by=llm // write """ here', 'step a by=llm """\n  x\n  """', "/* a\n*/"])
    assert.deepEqual(counted(`skillflow 1.0\n${above}\n\t${MARK}\nstep b by=llm\n`), [`${above.split("\n").length + 2} open (SKILL.md:1)`], above);
  for (const around of [['step a by=llm """', '"""'], ['step a by=llm #"""', '"""#'], ["/*", "*/"]]) assert.deepEqual(counted(`${around[0]}\n${MARK}\n${around[1]}\n`), [], around[0]);
  assert.deepEqual([counted(""), counted(`\ufeff${MARK}`), counted(`${MARK}\r\n${MARK}\r\n`)], [[], ["1 open (SKILL.md:1)"], ["1 open (SKILL.md:1)", "2 open (SKILL.md:1)"]]);
});

test("a `// ?` mark that shares its line warns at every place, also before a `{` on the next line and after a last node that `/-` comments out", () => {
  const warned = (body) => { const {report, stats} = checked(body); return [report.warnings.filter(([, message]) => message.includes("mark after a node")).map(([line]) => line), stats.unclear]; };
  assert.deepEqual(warned('step a by=llm \\ // ? m\n{\n\tinput x "X."\n}\n'), [[2], 0]);
  assert.deepEqual(warned("step a by=llm\n/- step b by=llm // ? m\n"), [[3], 0]);
  assert.deepEqual(warned("step a by=llm { // ? m\n} // ? n\n// ? own line\n"), [[2, 3], 1]);
});

test("the marks of a flow of 3000 lines take only a part of the time of its check", () => {
  const text = "skillflow 1.0\n" + Array.from({length: 1500}, (_, index) => `// ? open ${index}\nstep s${index} by=llm "Do it."\n`).join(""), flow = path.join(folder({"flow.kdl": text}), "flow.kdl");
  const best = (run) => Math.min(...Array.from({length: 5}, () => { const start = performance.now(); run(); return performance.now() - start; }));
  assert.equal(unclearLines(text).length, 1500);
  assert.ok(best(() => unclearLines(text)) < best(() => check(flow, null)));
});

test("an invariant with by=code: a product name that ends like a script, such as Node.js, counts as its script", () => {
  const warned = (sentence) => checked(`context {\n\tinvariant by=code "${sentence}"\n}\nstep a by=llm\n`).report.warnings.some(([, message]) => message.includes("names no script"));
  assert.deepEqual([warned("Node.js refuses it."), warned("scripts/check.py refuses it."), warned("Node refuses it.")], [false, false, true]);
});

test("a row that the page draws as a list item is an item for the prose limit", () => {
  const sfText = vm.runInNewContext(`${fs.readFileSync(path.join(SKILL, "assets/viewer-lib/text.js"), "utf8")}; sfText`);
  for (const [mark, isList] of [["-", true], ["*", true], ["+", true], ["1.", true], ["12)", true], ["a.", false], ["•", false], ["1", false], ["--", false]]) {
    const prose = Array.from({length: 6}, () => `${mark} Do this part.`).join("\n");
    assert.equal(sfText.parseProse(prose)[0].type !== "p", isList, `${mark} on the page`);
    const {report} = checked(`step a by=llm """\n${prose}\n"""\n`);
    assert.equal(report.warnings.some(([, message]) => message.includes("is long (6 items)")), isList, `${mark} in the check`);
  }
});

test("a short ref still finds its label after the tail of the label is reworded; the whole label as a ref does not", () => {
  const label = "S3 — ask the owner of the release for an approval in writing", reworded = label.replace("in writing", "by mail");
  const body = `step a by=llm ref="S3"\nstep b by=llm ref="${label}"\n`;
  const missing = (heading) => checked(body, {"SKILL.md": `# sk\n\n## ${heading}\n`}, ".").report.warnings.filter(([, message]) => message.includes("no defining place")).map(([line]) => line);
  assert.deepEqual([missing(label), missing(reworded)], [[], [3]]);
});

test("follow: null for a block that always ends; a catch that continues loses no data, but a flow output from its step warns and names the step, until a later step makes the output again", () => {
  const nodes = (body) => parseFlow(body).nodes, after = (body) => follow(nodes(body), new Set(["in"]), new Report("")), names = (body) => [...after(body)].sort();
  assert.equal(after('step a by=llm\nend "x"\n'), null);
  assert.equal(after('decide d "Q?" by=llm {\n\twhen yes {\n\t\tend "x"\n\t}\n\twhen no {\n\t\tend "y"\n\t}\n}\n'), null);
  assert.deepEqual(names('step a by=llm {\n\toutput notes\n\tcatch "Go on."\n}\n'), ["in", "notes"]);
  const lost = (more) => checked(`context {\n\toutput notes "the notes"\n}\ndecide d "Q?" by=llm {\n\twhen yes {\n\t\tstep fetch by=llm {\n\t\t\toutput notes\n\t\t\tcatch "Go on."\n\t\t}\n\t}\n\twhen no {\n\t\tstep write by=llm {\n\t\t\toutput notes\n\t\t}\n\t}\n}\n${more}`).report.warnings.map(([, message]) => message).filter((message) => message.includes("succeeds"));
  assert.deepEqual(lost(""), ["flow output `notes` exists only when step `fetch` succeeds: its `catch` continues without it"]);
  assert.deepEqual(lost("step again by=llm {\n\toutput notes\n}\n"), []);
});

test("render: each step asks for a name in its own words, and the first words stay the description of the name", () => {
  const model = modelOf('step a by=llm {\n\tinput tag "the tag to describe"\n}\nstep b by=llm {\n\tinput tag "the tag to publish"\n}\n');
  assert.deepEqual([model.flow.map(({asks}) => asks.tag), model.data.tag.about], [["the tag to describe", "the tag to publish"], "the tag to describe"]);
});

test("render: the implied outcome of a decide with one when never has the written word", () => {
  const implied = (word) => modelOf(`decide d "Q?" by=llm {\n\twhen ${word} {\n\t\tend "x"\n\t}\n}\nstep a by=llm\n`).flow[0].implied.map(({outcome}) => outcome);
  assert.deepEqual(["yes", "no", "other", "else", "stale"].map((word) => implied(word)[0]), ["no", "yes", "else", "other", "other"]);
});

test("render: a data name that spans the question and the prose of a node is no mention", () => {
  const mentions = (question, prose) => modelOf(`context "x" {\n\tinput release-plan "p"\n}\ndecide d "${question}" "${prose}" by=llm {\n\twhen yes {\n\t\tend "done"\n\t}\n}\n`).data["release-plan"].mentionOf.length;
  assert.deepEqual([mentions("Is it a release", "plan or a draft?"), mentions("Is it a release plan", "or a draft?")], [0, 1]);
});

test("render: the quote of a mention is its own line without the list mark, cut between words on both sides", () => {
  assert.deepEqual(findMention("First line.\nRead the plan now.\nLast line.", "plan"), {before: "Read the ", word: "plan", after: " now."});
  for (const mark of ["-", "*", "+", "2.", "2)"]) assert.equal(findMention(`${mark} Read the plan.`, "plan").before, "Read the ", mark);
  const words = "alpha beta gamma delta epsilon zeta eta theta iota kappa lambda".split(" "), whole = (part) => part.trim().split(" ").every((word) => words.includes(word));
  for (let extra = 0; extra < 12; extra++) {
    const {before, after} = findMention(`${words.join(" ")} ${"x".repeat(extra)} plan ${"x".repeat(extra)} ${words.join(" ")}`, "plan"), kept = (part) => part.replace("…", "").replace(/x+/, "alpha");
    assert.deepEqual([before[0], after.at(-1), whole(kept(before)), whole(kept(after))], ["…", "…", true, true], `${before}|${after}`);
  }
});

test("each viewer lib runs alone, without a page, declares one constant, which starts with sf, and adds nothing to the global object", () => {
  for (const name of VIEWER_LIBS) {
    const globals = {};
    const code = fs.readFileSync(path.join(SKILL, "assets/viewer-lib", name), "utf8");
    vm.runInNewContext(code, globals);
    assert.deepEqual([Object.keys(globals), code.match(/^(?:const|let|var|function|class) \w{2}/gm)], [[], ["const sf"]], name);
  }
});

test("an edit page of a flow with a syntax error holds that text for the editor, and its own script starts no viewer", () => {
  const broken = 'skillflow 1.0\nstep a by=llm "open\n', dir = folder({"sk/SKILL.md": "# sk\n", "sk/flow.kdl": broken});
  const html = editorPage(path.join(dir, "sk/flow.kdl"), path.join(dir, "sk")), json = (id) => new RegExp(`id="${id}">([\\s\\S]*?)</script>`).exec(html)[1];
  assert.equal(JSON.parse(json("sf-editor")).files["/skill/sk/flow.kdl"], broken);
  const pageThatHoldsOnlyTheModel = (model) => ({window: {}, document: {getElementById: (id) => (id === "flow-model" ? {textContent: model} : null)}});
  const page = pageThatHoldsOnlyTheModel(json("flow-model"));
  vm.runInNewContext(viewerScript(), page);
  assert.equal(typeof page.window.skillflow.boot, "function");
  const rendered = pageThatHoldsOnlyTheModel(JSON.stringify({...JSON.parse(json("flow-model")), edit: undefined}));
  assert.throws(() => vm.runInNewContext(viewerScript(), rendered), "a rendered page starts its viewer");
});

test("tree: a binary, a too large, and an unreadable file are there without a text, which is enough for a file= path", NOT_FOR_ROOT, () => {
  const dir = folder({"SKILL.md": "# sk\n", "logo.png": Buffer.from([0x89, 0x50, 0xff]), "large.txt": "x".repeat(LARGEST_SCANNED_FILE_BYTES + 1), "largest.txt": "x".repeat(LARGEST_SCANNED_FILE_BYTES), "shut.sh": "echo\n"});
  fs.chmodSync(path.join(dir, "shut.sh"), 0);
  const files = tree(dir, "/skill/sk");
  assert.deepEqual(Object.entries(files).map(([file, text]) => [file, text.length]),
    [["/skill/sk/SKILL.md", 5], ["/skill/sk/large.txt", 0], ["/skill/sk/largest.txt", LARGEST_SCANNED_FILE_BYTES], ["/skill/sk/logo.png", 0], ["/skill/sk/shut.sh", 0]]);
});

test("the server reads a skill folder of 500 files again in less than half a second", () => {
  const dir = folder(Object.fromEntries(Array.from({length: 500}, (_, index) => [`references/${index}.md`, "A line of text.\n".repeat(100)])));
  const times = Array.from({length: 5}, () => { const start = performance.now(); assert.equal(Object.keys(tree(dir, "/skill/sk")).length, 500); return performance.now() - start; });
  assert.ok(Math.min(...times) < 500, `best of five: ${Math.min(...times)} ms`);
});

test("a save takes two texts of the largest size, also when half of their characters need an escape; a longer body is refused with 413", async () => {
  const row = 'a"b\\c\n', largest = row.repeat(Math.floor(LARGEST_SCANNED_FILE_BYTES / row.length)), dir = folder({"flow.kdl": largest}), flow = path.join(dir, "flow.kdl"), {url, close} = await startEditor(flow, null);
  try {
    const text = largest.replace("a", "z"), saved = await fetch(url + "flow", {method: "PUT", body: JSON.stringify({base: largest, text})});
    assert.equal(saved.status, 200);
    assert.ok(fs.readFileSync(flow, "utf8") === text);
    const refused = await fetch(url + "flow", {method: "PUT", body: "x".repeat(4 * LARGEST_SCANNED_FILE_BYTES + 1)}).then(({status}) => status, () => "closed");
    assert.ok([413, "closed"].includes(refused), String(refused));
    assert.ok(fs.readFileSync(flow, "utf8") === text);
  } finally { await close(); }
});

test("every save that the file watchers miss still reaches the page, not only one while they start", async () => {
  await withFsWatch(() => () => Object.assign(new EventEmitter(), {close() {}}), async () => {
    const flow = path.join(folder({"flow.kdl": FLOW}), "flow.kdl"), {url, close} = await startEditor(flow, null), page = await pageOf(url);
    try {
      for (const word of ["first", "second"]) {
        saveAsEditorsDo(flow, `${FLOW}// ${word}\n`);
        await page.gets(word);
      }
    } finally { await page.leave(); await close(); }
  });
});

test("a flow outside its skill folder: every save by rename reaches the page, not only the first one", async () => {
  const dir = folder({"flow.kdl": FLOW}), flow = path.join(dir, "flow.kdl"), {url, close} = await startEditor(flow, null), page = await pageOf(url);
  try {
    for (const word of ["first", "second", "third"]) {
      saveAsEditorsDo(flow, `${FLOW}// ${word}\n`);
      await page.gets(word);
    }
  } finally { await page.leave(); await close(); }
});

test("a flow file that cannot be read for a moment does not stop the server: the page gets the next change", NOT_FOR_ROOT, async () => {
  const listeners = [];
  await withFsWatch(() => (at, options, listener) => { listeners.push(listener); return Object.assign(new EventEmitter(), {close() {}}); }, async () => {
    const dir = folder({"flow.kdl": FLOW}), flow = path.join(dir, "flow.kdl"), {url, close} = await startEditor(flow, null), page = await pageOf(url);
    try {
      fs.chmodSync(flow, 0);
      listeners[0]();
      await new Promise((done) => setTimeout(done, 200));
      fs.chmodSync(flow, 0o644);
      fs.writeFileSync(flow, FLOW + "// after\n");
      listeners[0]();
      await page.gets("after");
    } finally { await page.leave(); await close(); }
  });
});

test("a system that cannot watch files: the page still gets a change, by a look once a second", async () => {
  const watchers = [];
  await withFsWatch(() => () => { const watcher = Object.assign(new EventEmitter(), {close() {}}); watchers.push(watcher); return watcher; }, async () => {
    const dir = folder({"sk/SKILL.md": "# sk\n", "sk/flow.kdl": FLOW}), flow = path.join(dir, "sk/flow.kdl"), {url, close} = await startEditor(flow, path.join(dir, "sk")), page = await pageOf(url);
    try {
      for (const watcher of watchers) watcher.emit("error", Object.assign(new Error("too many open files"), {code: "EMFILE"}));
      fs.writeFileSync(flow, FLOW + "// polled\n");
      await page.gets("polled");
    } finally { await page.leave(); await close(); }
  });
  assert.equal(watchers.length, 2);
});

test("close ends the streams of the open pages; a page is told to connect again after one second", async () => {
  const flow = path.join(folder({"flow.kdl": FLOW}), "flow.kdl"), {url, close} = await startEditor(flow, null), page = await pageOf(url);
  try {
    await page.gets("event: flow");
    assert.equal(page.seen[0], "retry: 1000");
  } finally { try { await within(5000, close(), "close"); } finally { await page.leave(); } }
});

test("a server that cannot listen gives its error and closes its watchers, so the process can end", async () => {
  const watchers = [], listen = mock.method(http.Server.prototype, "listen", function () { process.nextTick(() => this.emit("error", Object.assign(new Error("no address"), {code: "EADDRNOTAVAIL"}))); return this; });
  try {
    await withFsWatch(() => () => { const watcher = Object.assign(new EventEmitter(), {open: true, close() { watcher.open = false; }}); watchers.push(watcher); return watcher; }, async () => {
      const dir = folder({"sk/SKILL.md": "# sk\n", "sk/flow.kdl": FLOW});
      await assert.rejects(startEditor(path.join(dir, "sk/flow.kdl"), path.join(dir, "sk")), {code: "EADDRNOTAVAIL"});
    });
  } finally { listen.mock.restore(); }
  assert.deepEqual(watchers.map(({open}) => open), [false, false]);
});

test("outside git, a flow six folders down has a name; one folder deeper it needs its path", () => {
  const dir = folder({"1/2/3/4/5/near/flow.kdl": FLOW, "1/2/3/4/5/6/far/flow.kdl": FLOW});
  assert.deepEqual(findFlows(dir).flows, [path.join(dir, "1/2/3/4/5/near/flow.kdl")]);
  assert.throws(() => resolveTarget("far", dir), /no flow named far/);
  assert.equal(resolveTarget("1/2/3/4/5/6/far", dir).flow, "1/2/3/4/5/6/far/flow.kdl");
});

test("in a repository with more than 1 MB of flow paths, the flows still come from git", () => {
  const dir = folder({".only-git-looks-here/x/flow.kdl": FLOW}), git = (args, input) => spawnSync("git", args, {cwd: dir, input, encoding: "utf8"});
  assert.equal(git(["init", "-q"]).status, 0);
  const blob = git(["hash-object", "-w", "--stdin"], "").stdout.trim(), NODE_DEFAULT_MAX_BUFFER = 1024 * 1024;
  const paths = Array.from({length: 6000}, (_, index) => `${"long-folder-name/".repeat(11)}${index}.kdl`);
  assert.ok(paths.join("\0").length > NODE_DEFAULT_MAX_BUFFER);
  assert.equal(git(["update-index", "--index-info"], paths.map((file) => `100644 ${blob}\t${file}\n`).join("")).status, 0);
  assert.deepEqual(findFlows(dir).flows, [path.join(dir, ".only-git-looks-here/x/flow.kdl")]);
});

test("rules keeps a rule sentence of 240 characters whole and cuts a minified line there", () => {
  const rule = "Never publish. ".repeat(16).trim().padEnd(240, "!"), dir = folder({"SKILL.md": `# sk\n${rule}\n`, "scripts/min.js": `throw new Error("x");${"a();".repeat(500)}\n`});
  const lines = printed(["rules", dir]).out.split("\n");
  assert.equal(rule.length, 240);
  assert.equal(lines[0], `SKILL.md:2: ${rule}`);
  assert.equal(lines[1].length, "scripts/min.js:1: ".length + 240);
});

const {tokenize} = vm.runInNewContext(`${fs.readFileSync(path.join(SKILL, "assets/viewer-lib/kdl.js"), "utf8")}; sfKdl`);
const GRAMMAR = {children: CHILDREN, props: PROPS, by: EXECUTORS, files: ["scripts/collect.mjs"]};
const at = (textWithCursor) => {
  const pos = textWithCursor.indexOf("|"), text = textWithCursor.slice(0, pos) + textWithCursor.slice(pos + 1), place = context(text, pos, tokenize);
  return {place, labels: candidates(place, text, GRAMMAR, tokenize).map(({label}) => label)};
};

test("each template of a node is what the validator takes: no error but a missing part", () => {
  const fields = /\$\{([^}]*)\}/g, filled = (template) => template.replace(fields, (_, name) => (/^\w[\w-]*$/.test(name) ? name : name ? "x" : ""));
  const inParent = {"": (text) => text, context: (text) => `context {\n${text}\n}`, step: (text) => `step s by=llm {\n${text}\n}`, gate: (text) => `gate g "Q?" {\n${text}\n}`, when: (text) => `decide d "Q?" by=llm {\nwhen no {\n${text}\n}\n}`};
  for (const [parent, around] of Object.entries(inParent)) for (const name of CHILDREN[parent]) {
    const {insert} = candidates({kind: "node", parent, above: parent === "" && name !== "skillflow" ? [{name: "skillflow"}] : []}, "", GRAMMAR, tokenize).find(({label}) => label === name) ?? {};
    if (!insert) { assert.deepEqual([parent, name], ["", "end"], "only end has no place at the top level"); continue; }
    const text = name === "skillflow" ? `${filled(insert)}\n` : `skillflow 1.0\n${around(filled(insert))}\n`, flow = path.join(folder({"flow.kdl": text}), "flow.kdl");
    assert.deepEqual(check(flow, null, true).report.errors, [], text);
  }
});

test("completion offers one skillflow and one context in a file, and one tools line and one catch in a node, although the validator takes a second tools line", () => {
  assert.ok(!at("|\nstep a by=llm\nskillflow 1.0\n").labels.includes("skillflow"));
  assert.ok(!at("skillflow 1.0\n|\nstep a by=llm\ncontext {\n}\n").labels.includes("context"));
  const errors = (inside) => checked(`step a by=llm {\n${inside}}\n`).report.errors.map(([, message]) => message);
  assert.deepEqual(errors("\ttools git\n\ttools rg\n"), []);
  assert.deepEqual(errors('\tcatch "A."\n\tcatch "B."\n'), ["`step` has more than one `catch`"]);
  assert.deepEqual(at('step a by=llm {\n\ttools git\n\tcatch "A."\n\t|\n}\n').labels, ["input", "output"]);
});

test("completion: the node of the cursor's own line is none of its siblings, so its own word stays in the list", () => {
  assert.deepEqual(at("step a by=llm {\n\tinput x\n\ttools|\n\toutput y\n}\n").labels, ["tools", "input", "output", "catch"]);
  const {place} = at("phase p {\n\tstep a by=llm\n\tgate b|\n\tend\n}\n"), names = (nodes) => nodes.map(({name}) => name);
  assert.deepEqual([place.path, names(place.above), names(place.below), names(place.nodes), place.nodes[0].children.length], [["phase"], ["step"], ["end"], ["phase"], 3]);
});

test("completion: `/-` after the name of a node comments out no node: the next one still counts", () => {
  assert.ok(!at('skillflow 1.0 /-skill="x"\ncontext {\n}\n|').labels.includes("context"));
  assert.ok(at("skillflow 1.0\n/-context {\n}\n|").labels.includes("context"));
});

test("completion: a node that `\\` continues on the next line is one node: its properties, its by=, its first name and its tools", () => {
  assert.deepEqual(at("step a by=llm \\\n\t|\n").labels, ["skill=", "ref="]);
  assert.deepEqual(at("step a by=code \\ // why\n\tref=\"S1\" |\n").labels, ["file=", "skill="]);
  const typed = at("step a \\\n\tb|\n").place;
  assert.deepEqual([typed.kind, typed.node, typed.word, typed.from], ["prop", "step", "b", 10]);
  assert.deepEqual(at("step a \\\n\tby=l|\n").place.kind, "value");
  assert.deepEqual(at('step a \\\n\t"Do |\n').place.kind, "prose");
  assert.deepEqual(at('step a \\\n\t"Do it."\n|\n').place.kind, "node", "the line after the last one is a new node");
  assert.deepEqual(at("step a \\\n\n|").place.kind, "node", "an empty line ends the node");
  assert.deepEqual(at("decide d {\n\twhen \\\n\t\tyes\n\twhen |\n}\n").labels, ["no"]);
  assert.deepEqual(toolNames("step a {\n\ttools git \\\n\t\t(agent)helper rg\n}\n", tokenize), ["git", "helper", "rg"]);
  assert.deepEqual(at("step a \\\n\tby=llm {\n\t|\n}\n").place.parent, "step");
  assert.deepEqual(at("step a \\\n\tby=llm; step b |").place.node, "step");
  assert.deepEqual(at("step \\|").place.node, "step");
});
