// The vendored libraries, offline: the files on disk are the pinned ones, and what vendor-outdated.mjs reports.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {findings, pins} from "../vendor-outdated.mjs";

test("each vendored library holds exactly the files of its PIN.json, unchanged", () => {
  assert.deepEqual(pins().map(({pin}) => pin.package).sort(), ["@bgotink/kdl", "@replit/codemirror-vim-core"]);
  for (const {dir, pin} of pins()) {
    assert.match(pin.integrity, /^sha512-/);
    const onDisk = fs.readdirSync(dir, {recursive: true, withFileTypes: true}).filter((e) => e.isFile())
      .map((e) => path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/")).filter((name) => name !== "PIN.json");
    const sums = Object.fromEntries(onDisk.map((name) => [name, createHash("sha256").update(fs.readFileSync(path.join(dir, name))).digest("hex")]));
    assert.deepEqual(sums, pin.files, pin.package);
    assert.ok(onDisk.some((name) => /^LICENSE/.test(name)), `${pin.package}: no license file`);
  }
});

test("vendor-outdated reports a new version, a changed or deprecated package, and a vulnerability; else nothing", () => {
  const pin = {package: "p", version: "1.0.0", integrity: "sha512-a"};
  const meta = (latest, version) => ({"dist-tags": {latest, next: "9.0.0"}, versions: {"1.0.0": version}});
  const same = {dist: {integrity: "sha512-a"}};
  assert.deepEqual(findings(pin, meta("1.0.0", same)), []);
  assert.deepEqual(findings(pin, meta("1.1.0", same)), ["the latest version is 1.1.0"]);
  assert.deepEqual(findings(pin, meta("1.0.0", {dist: {integrity: "sha512-b"}})), ["the registry no longer has the pinned package file"]);
  assert.deepEqual(findings(pin, meta("1.0.0", undefined)), ["the registry no longer has the pinned package file"]);
  assert.deepEqual(findings(pin, meta("1.0.0", {...same, deprecated: "use q"})), ["deprecated: use q"]);
  assert.deepEqual(findings(pin, meta("1.0.0", same), [{severity: "high", title: "T", url: "U"}]), ["high vulnerability: T U"]);
  assert.throws(() => findings(pin, {}), /names no latest version/);
});
