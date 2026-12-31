import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {tmpDir} from "./tmp.mjs";
import {SKILL, skillUrl} from "./skill-path.mjs";
const {ask, flowNames, menuRows, resolveTarget, stateLines, suggestCommand} = await import(skillUrl("scripts/ctl.mjs"));

const CTL = path.join(SKILL, "skillflowctl");
const PRINTS_KEYCHAIN_ERRORS_TO_STDERR_IN_A_SANDBOX = "NODE_USE_SYSTEM_CA";
delete process.env[PRINTS_KEYCHAIN_ERRORS_TO_STDERR_IN_A_SANDBOX];

const FLOW = "skillflow 1.0\n\nstep a by=llm\n";

function tree(files, git = false) {
  const dir = tmpDir("sf-ctl-");
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
    fs.writeFileSync(path.join(dir, file), text);
  }
  if (git) {
    fs.writeFileSync(path.join(dir, ".gitignore"), "ignored/\n");
    assert.equal(spawnSync("git", ["init", "-q"], {cwd: dir}).status, 0);
  }
  return dir;
}
const ctl = (cwd, ...args) => spawnSync(CTL, args, {cwd, encoding: "utf8", env: {...process.env, NO_COLOR: ""}});

test("skillflowctl is executable and names itself in the usage", () => {
  assert.ok(fs.statSync(CTL).mode & 0o111);
  const result = ctl(SKILL, "--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^usage: skillflowctl <command>/);
  assert.match(result.stdout, /\nexamples:\n {2}skillflowctl page \S+/);
});

test("skillflowctl takes Bun, and Node.js when Bun does not start", () => {
  const bin = tmpDir("sf-runtimes-"), called = () => spawnSync(CTL, ["help"], {encoding: "utf8", env: {PATH: `${bin}:/usr/bin:/bin`}}).stdout;
  const fake = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, {mode: 0o755});
  fake("node", "echo node");
  assert.equal(called(), "node\n");
  fake("bun", "echo bun");
  assert.equal(called(), "bun\n");
  fs.rmSync(path.join(bin, "bun"));
  fake("bun", "exit 1");
  assert.equal(called(), "node\n");
});

test("skillflowctl runs no code that the current folder names in its Bun settings, and reads no .env there", () => {
  const dir = tree({"bunfig.toml": 'preload = ["./pre.mjs"]\n', "pre.mjs": 'console.log("ran");\n', ".env": "SKILLFLOW_PROG=other\nNODE_OPTIONS=--none\n"});
  const result = ctl(dir, "map", "--help");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^usage: skillflowctl map SKILL_DIR/);
});

test("skillflowctl.cmd runs the same script with the same program name, with CRLF line ends", () => {
  const text = fs.readFileSync(path.join(SKILL, "skillflowctl.cmd"), "utf8");
  assert.match(text, /^@echo off\r\n/);
  assert.doesNotMatch(text.replaceAll("\r\n", ""), /\n/);
  assert.match(text, /\r\nset "SKILLFLOW_PROG=skillflowctl"\r\nset "SKILLFLOW_RUNTIME=node"\r\ncall bun --version >nul 2>nul && set SKILLFLOW_RUNTIME=bun --config="%~dp0scripts\/bunfig\.toml" --no-env-file\r\n%SKILLFLOW_RUNTIME% "%~dp0scripts\/skillflow\.mjs" %\*\r\nexit \/b %ERRORLEVEL%\r\n$/);
});

test("a flow file is found by its folder name, its file name, that name without a version, or its folder; a .kdl file that is not a flow does not count", () => {
  assert.deepEqual(flowNames("/r/build/x/flow.kdl"), ["x", "flow"]);
  assert.deepEqual(flowNames("/r/build/y/x-2026.11.20.kdl"), ["y", "x-2026.11.20", "x"]);
  const dir = tree({"build/x/x-2026.11.20.kdl": FLOW, "skills/b/x/SKILL.md": "# x\n", "build/x/notes.kdl": "node 1\n"}, true);
  assert.deepEqual(resolveTarget("x", dir), {flow: "build/x/x-2026.11.20.kdl", skill: "skills/b/x"});
  assert.deepEqual(resolveTarget("build/x", dir), {flow: "build/x/x-2026.11.20.kdl", skill: "skills/b/x"});
});

test("a name of two flows lists both and exits 2; ignored files do not count", () => {
  const dir = tree({"a/x/flow.kdl": FLOW, "b/x/flow.kdl": FLOW, "ignored/x/flow.kdl": FLOW}, true);
  const result = ctl(dir, "page", "x");
  assert.equal(result.status, 2);
  assert.equal(result.stderr, "error: x names 2 flows; pass one path:\n  a/x/flow.kdl\n  b/x/flow.kdl\n");
  assert.match(ctl(dir, "lint", "nope").stderr, /^error: no flow named nope; flows here: x\n/);
});

test("outside git, the lookup searches the current folder without dot folders", () => {
  const dir = tree({"x/flow.kdl": FLOW, ".hidden/x/flow.kdl": FLOW});
  assert.deepEqual(resolveTarget("x", dir), {flow: "x/flow.kdl", skill: null});
});

test("lint names the first line that differs, exits 1, and changes no file", () => {
  const dir = tree({"x/SKILL.md": "# x\n", "x/flow.kdl": "skillflow 1.0\nstep a by=llm\n"}, true);
  const before = fs.readFileSync(path.join(dir, "x/flow.kdl"), "utf8");
  const result = ctl(dir, "lint", "x");
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /^not formatted x\/flow\.kdl · first difference at line 2\n/);
  assert.deepEqual(fs.readdirSync(path.join(dir, "x")).sort(), ["SKILL.md", "flow.kdl"]);
  assert.equal(fs.readFileSync(path.join(dir, "x/flow.kdl"), "utf8"), before);
});

test("page formats, validates, and writes the page outside the skill folder", () => {
  const dir = tree({"skills/x/SKILL.md": "# x\n", "build/x/flow.kdl": "skillflow 1.0\nstep a by=llm\n"}, true);
  const result = ctl(dir, "page", "x");
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /^formatted build\/x\/flow\.kdl\nOK build\/x\/flow\.kdl -> build\/x\/x\.html\n/);
  assert.ok(fs.existsSync(path.join(dir, "build/x/x.html")));
});

test("validate resolves a mirrored skill folder automatically without --skill or skill=; a wrong skill= still fails, also after a comment and as a raw string", () => {
  const dir = tree({
    "skills/b/x/SKILL.md": "---\nname: x\nmetadata:\n  version: \"1.0\"\n---\n# x\n## Step 1\n",
    "build/b/x/flow.kdl": 'skillflow 1.0 skill-version="1.0"\n\nstep a ref="Step 1" by=llm\n',
  }, true);
  const result = spawnSync(process.execPath, [path.join(SKILL, "scripts", "skillflow.mjs"), "validate", "build/b/x/flow.kdl"], {cwd: dir, encoding: "utf8"});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.doesNotMatch(result.stdout, /warning/);
  assert.match(result.stdout, /refs 1\/1/);
  for (const header of ['// note\nskillflow 1.0 skill="../nope"\n', 'skillflow 1.0 skill=#"../nope"#\n']) {
    fs.writeFileSync(path.join(dir, "build/b/x/flow.kdl"), `${header}\nstep a by=llm\n`);
    const bad = spawnSync(process.execPath, [path.join(SKILL, "scripts", "skillflow.mjs"), "validate", "build/b/x/flow.kdl"], {cwd: dir, encoding: "utf8"});
    assert.equal(bad.status, 1, header + bad.stdout);
    assert.match(bad.stdout, /names no folder with SKILL\.md/);
  }
});

test("without arguments and without a terminal: the number of flows, only the broken ones, the next command, no color, exit 0", () => {
  const {NO_COLOR: nodeWarnsOnStderrThatForceColorWins, ...env} = process.env;
  const state = (dir) => {
    const {status, stdout, stderr} = spawnSync(CTL, [], {cwd: dir, encoding: "utf8", env: {...env, FORCE_COLOR: "1"}});
    assert.deepEqual([status, stderr], [0, ""]);
    return stdout;
  };
  const skill = "---\nname: x\nmetadata:\n  version: \"1.0\"\n---\n# x\n## Step 1\n", good = 'skillflow 1.0 skill-version="1.0"\n\nstep a ref="Step 1" by=llm\n';
  const dir = tree({"good/SKILL.md": skill, "good/flow.kdl": good, "a bad/SKILL.md": skill, "a bad/flow.kdl": 'skillflow 1.0 skill-version="1.0"\n\nstep a ref="Step 1" by=robot\n'}, true);
  assert.equal(state(dir), "2 flows · 1 with errors\n  a bad  1 error  a bad/flow.kdl\nnext: skillflowctl validate 'a bad/flow.kdl'\n");
  fs.writeFileSync(path.join(dir, "a bad/flow.kdl"), good);
  assert.equal(state(dir), "2 flows · 0 with errors\nnext: skillflowctl --help\n");
  assert.equal(state(tree({"a.md": "x\n"}, true)), "no flow files here; a flow file is a .kdl file whose first line starts with skillflow\nnext: skillflowctl --help\n");
});

test("a flow file that the user may not read is counted and listed, and a deleted one is not", {skip: process.getuid?.() === 0 && "root reads every file"}, () => {
  const dir = tree({"x/flow.kdl": FLOW, "gone/flow.kdl": FLOW}, true);
  assert.equal(spawnSync("git", ["add", "."], {cwd: dir}).status, 0);
  fs.rmSync(path.join(dir, "gone/flow.kdl"));
  fs.chmodSync(path.join(dir, "x/flow.kdl"), 0o000);
  const {status, stdout} = ctl(dir);
  assert.equal(status, 0);
  assert.equal(stdout, "1 flow · 0 with errors · 1 unreadable\n  x  unreadable  x/flow.kdl\nnext: skillflowctl validate x/flow.kdl\n");
});

test("the next command takes a file name that starts with a dash", () => {
  assert.equal(stateLines([{name: "x", flow: "-x.kdl", errors: 1}], "skillflowctl").at(-1), "next: skillflowctl validate ./-x.kdl");
});

test("a flow that cannot be read is listed apart from the flows with errors", () => {
  const lines = stateLines([{name: "x", flow: "x/flow.kdl", errors: 2}, {name: "ok", flow: "ok.kdl", errors: 0}, {name: "long", flow: "y.kdl", errors: null}], "skillflowctl");
  assert.deepEqual(lines, ["3 flows · 1 with errors · 1 unreadable", "  x     2 errors    x/flow.kdl", "  long  unreadable  y.kdl", "next: skillflowctl validate x/flow.kdl"]);
});

test("a typo names the nearest command", () => {
  assert.equal(suggestCommand("pgae", ["page", "lint", "help"]), "page");
  assert.equal(suggestCommand("lnit", ["page", "lint"]), "lint");
  assert.equal(suggestCommand("zzzz", ["page", "lint"]), null);
  const result = ctl(SKILL, "pgae", "x");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /^error: unknown command pgae; did you mean page\? /);
});

test("menu rows: number, name, status, path; › marks the last choice", () => {
  const rows = menuRows([{name: "release", flow: "b/release/flow.kdl", errors: 0}, {name: "x", flow: "x/flow.kdl", errors: 2}, {name: "y", flow: "y.kdl", errors: null}], "x/flow.kdl");
  assert.deepEqual(rows, [
    "   1  release  ok          b/release/flow.kdl",
    "›  2  x        2 errors    x/flow.kdl",
    "   3  y        unreadable  y.kdl",
  ]);
});

test("menu answer: text is trimmed; q and Ctrl+D quit with 0, Ctrl+C with 130, and no stack", async () => {
  const {EventEmitter} = await import("node:events");
  const prompt = (question) => Object.assign(new EventEmitter(), {question});
  assert.equal(await ask(prompt(async () => " 2 "), ""), "2");
  assert.equal(await ask(prompt(async () => "Q"), ""), 0);
  const eof = prompt(() => new Promise(() => {}));
  setImmediate(() => eof.emit("close"));
  assert.equal(await ask(eof, ""), 0);
  assert.equal(await ask(prompt(async () => { throw Object.assign(new Error("Aborted with Ctrl+C"), {code: "ABORT_ERR"}); }), ""), 130);
});
