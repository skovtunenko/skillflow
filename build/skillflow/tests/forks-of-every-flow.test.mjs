import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import {ROOT, SKILL, skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";
const {check} = await import(skillUrl("scripts/validate.mjs"));

const flows = fs.globSync("{skills,build,publishing,site}/**/*.kdl", {cwd: ROOT})
  .filter((file) => !/\/(\.|node_modules\/|fixtures\/)/.test(file));

test("no decide or gate of a flow file leads all its answers to the same node", () => {
  assert.ok(flows.length);
  const same = flows.flatMap((file) => { const {errors, warnings} = check(path.join(ROOT, file), null).report; return [...errors, ...warnings]
    .filter(([, message]) => message.includes(" forks no path: ")).map(([line, message, hint]) => `${file}:${line}: ${message} (${hint})`); });
  assert.deepEqual(same, []);
});

test("no gate in an example of the docs leads approved and another answer to the same node", () => {
  const read = (file) => fs.readFileSync(path.join(SKILL, file), "utf8");
  const markdown = ["SKILL.md", ...fs.readdirSync(path.join(SKILL, "references")).filter((name) => name.endsWith(".md")).map((name) => `references/${name}`)];
  const examples = [
    ...markdown.flatMap((file) => [...read(file).matchAll(/```kdl\n([\s\S]*?)```/g)].map((match) => [file, match[1]])),
    ...[...read("assets/help.html").matchAll(/<pre class="kdl">([\s\S]*?)<\/pre>/g)].map((match) => ["assets/help.html", match[1].replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")]),
  ].filter(([, text]) => /^\s*gate /m.test(text));
  const flow = path.join(tmpDir("sf-forks-"), "flow.kdl");
  const messages = examples.map(([file, text]) => {
    fs.writeFileSync(flow, /^\s*skillflow /.test(text) ? text : `skillflow 1.0\n${text}`);
    const {report, stats} = check(flow, null);
    return [file, text, stats, report.errors.map(([, message]) => message)];
  });
  assert.deepEqual([...new Set(examples.map(([file]) => file))].sort(), ["assets/help.html", "references/example.md", "references/grammar.md", "references/help.md"]);
  for (const [file, text, stats, errors] of messages) {
    assert.ok(stats, `${file}: the example is not valid KDL: ${errors}\n${text}`);
    assert.deepEqual(errors.filter((message) => message.startsWith("`gate` forks no path: ")), [], `${file}:\n${text}`);
  }
});
