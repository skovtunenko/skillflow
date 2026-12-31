import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {SKILL} from "./skill-path.mjs";

const css = fs.readFileSync(path.join(SKILL, "assets", "viewer.css"), "utf8");

test("each soft fill is defined in the first :root block, the one that the build of the website copies", () => {
  const names = (text) => [...new Set([...text.matchAll(/--([\w-]+-soft):/g)].map(([, name]) => name))].sort();
  const all = names(css);
  assert.ok(all.length >= 8, all.join());
  assert.deepEqual(names(/:root\{([^}]*)\}/.exec(css)[1]), all);
});

test("each text size of the viewer is a step of the type scale, a share of the text around it, or 0", () => {
  const sizes = [...css.matchAll(/[;{]font(?:-size)?:([^;}]+)/g)].map(([, value]) => value);
  const STEP = String.raw`var\(--(?:fs-\w+|size-that-ios-does-not-zoom)\)`, SIZE = new RegExp(String.raw`(?:^|\s)(?:${STEP}|calc\(${STEP} \* var\(--k\)\)|inherit|[\d.]+em|0)(?:/|\s|$)`);
  assert.ok(sizes.length > 150, `${sizes.length} sizes`);
  assert.deepEqual(sizes.filter((value) => !SIZE.test(value)), []);
});
