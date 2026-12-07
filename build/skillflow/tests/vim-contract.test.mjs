// The CodeMirror contract of the Vim mode, offline: vendor-vim.mjs --contract fails when vim.js reads a name of cm or CM that the stand-in
// of vim-adapter.mjs does not give and that vim.js does not test first.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {SKILL} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";

const SCRIPT = path.join(import.meta.dirname, "..", "vendor-vim.mjs");
const VIM = fs.readFileSync(path.join(SKILL, "scripts/_vendor/codemirror-vim-core/vim.js"), "utf8");
/** vendor-vim.mjs --contract on vim.js with `extra` at its end. */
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

test("vim contract: a test in another function, a test in a comment, an inherited name, and an unknown command do not pass", () => {
  for (const [extra, name] of [["\nfunction p(cm) { if (cm.zzz) {} }\nfunction q(cm) { return cm.zzz(); }\n", "cm.zzz"],
    ["\n// if (cm.yyy) is fine\nfunction q(cm) { return cm.yyy(); }\n", "cm.yyy"], ["\nfunction q(cm) { return cm.toString(); }\n", "cm.toString"],
    // a read after the branch of a positive test, after a negative test that does not leave, and in the other branch of `?`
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
