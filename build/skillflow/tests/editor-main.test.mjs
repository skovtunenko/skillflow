import assert from "node:assert/strict";
import fs from "node:fs";
import {test} from "node:test";
import {skillUrl} from "./skill-path.mjs";
const {changeList} = await import(skillUrl("assets/editor/graph-diff.mjs"));
const {readPrefs} = await import(skillUrl("assets/editor/layout.mjs"));
const {memoryFs} = await import(skillUrl("assets/editor/memory-fs.mjs"));
const {buildModel} = await import(skillUrl("scripts/render.mjs"));
const {parseFlow} = await import(skillUrl("scripts/validate.mjs"));

const side = (text) => ({text, model: buildModel(parseFlow(text), text, "t", "flow.kdl", [])});
const FLOW = 'skillflow 1.0\nstep a by=llm "A."\nstep b by=code "B."\nstep c by=llm "C."\n';
const list = (before, after) => changeList(side(before), side(after)).map(({what, name, line}) => `${what} ${name} ${line}`);

test("the list of changes goes by line, with a removed step at the place where it was", () => {
  assert.deepEqual(list(FLOW, FLOW.replace('step a by=llm "A."\n', "").replace('"C."', '"C!"') + "// a note\n"), ["removed a 1", "changed c 3", "changed Line 4 4"]);
});

test("a comment after a changed step is a change of its own, also with an empty line after it", () => {
  const commented = FLOW.replace("step b", "// why b\n\nstep b");
  assert.deepEqual(list(FLOW, commented.replace('"A."', '"All."')), ["changed a 2", "changed Line 3 3"]);
});

test("a layout pair of the version before keeps the way that its split was turned", () => {
  assert.deepEqual(["rows", "cols", "one"].map((split) => readPrefs(`skillflow-editor=graph.${split}.61.read.open`).dir), ["rows", "cols", "cols"]);
});

test("replaceFolder is the one function of the file stand-in that node:fs does not have", () => {
  assert.deepEqual(Object.keys(memoryFs({})).filter((name) => !(name in fs)), ["replaceFolder"]);
});
