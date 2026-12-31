import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import vm from "node:vm";
import {SKILL, skillUrl} from "./skill-path.mjs";
const {parse} = await import(skillUrl("scripts/_vendor/bgotink-kdl/index.js"));

const lib = (file, name) => vm.runInNewContext(`${fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", file), "utf8")}; ${name}`);
const sfText = lib("text.js", "sfText"), sfComments = lib("comments.js", "sfComments"), sfKdl = lib("kdl.js", "sfKdl");
const J = (x) => JSON.parse(JSON.stringify(x));
const classed = (text) => J(sfKdl.tokenize(text)).filter((token) => token.cls).map((token) => [token.text, token.cls]);

test("kdl: a comment inside a comment ends at its own end, as in the parser", () => {
  const nested = "/* a /* b */ step no */";
  assert.deepEqual(parse(`${nested}\nstep yes`).nodes.map((node) => node.getName()), ["step"], "the parser nests comments");
  assert.deepEqual(classed(`${nested} step yes`), [[nested, "tk-com"], ["step", "tk-node"], ["yes", "tk-arg"]]);
  assert.deepEqual(classed("/**/step /*/ a */ b"), [["/**/", "tk-com"], ["step", "tk-node"], ["/*/ a */", "tk-com"], ["b", "tk-arg"]]);
  for (const open of ["/* never closed\nstep a", "/* a /* b */\nstep a", "/*"]) assert.deepEqual(classed(open), [[open, "tk-com"]]);
});

test("kdl: a raw string has any number of # marks, as in the parser", () => {
  for (const count of [1, 38, 40, 45, 500]) {
    const raw = `${"#".repeat(count)}"say "hi""${"#".repeat(count)}`;
    assert.equal(parse(`step ${raw}`).nodes[0].getArgument(0), 'say "hi"');
    assert.deepEqual(classed(`step ${raw} b`), [["step", "tk-node"], [raw, "tk-str"], ["b", "tk-arg"]], `${count} marks`);
  }
});

test("kdl: the time to tokenize grows with the text, not with its square", () => {
  const block = 'step a by=llm "Do it." {\n\toutput b "c" /* d /* e */ f */\n}\n';
  const bestOfFive = (text) => Math.min(...Array.from({length: 5}, () => { const start = performance.now(); sfKdl.tokenize(text); return performance.now() - start; }));
  const small = bestOfFive(block.repeat(300)), large = bestOfFive(block.repeat(3000));
  assert.ok(large < 40 * small, `10 times the text took ${(large / small).toFixed(1)} times as long`);
});

test("text: the prose of a card takes each Markdown form that authoring.md names, and no other", () => {
  const guide = fs.readFileSync(path.join(SKILL, "references", "authoring.md"), "utf8"), rule = /takes a small Markdown subset that the page shows: ([^\n]*)/.exec(guide)[1];
  const marks = [.../list items that start with ([^;]*);/.exec(rule)[1].matchAll(/`([^`]+)`/g)].map((match) => match[1]);
  assert.deepEqual(marks, ["-", "*", "+", "1.", "1)"]);
  for (const mark of marks) assert.deepEqual(J(sfText.parseProse(`${mark} one\n   ${mark} inside`)).map((block) => [block.items, block.subs?.[0].items]), [[["one"], ["inside"]]], mark);
  assert.deepEqual(J(sfText.parseProse("one\n\ntwo\n \t\nthree")).map((block) => block.text), ["one", "two", "three"], "a blank line splits paragraphs");
  for (const other of ["# heading", "[a](b)", "| a | b |"]) assert.deepEqual([J(sfText.parseProse(other)), J(sfText.parseInline(other))], [[{type: "p", text: other}], [{t: "text", text: other}]], other);
});

test("text: a first sentence of 140 characters stands apart, a longer one does not", () => {
  const sentence = (length) => `A${"a".repeat(length - 2)}.`;
  assert.deepEqual(J(sfText.leadSentence(`${sentence(140)} Next.`)), [sentence(140), "Next."]);
  assert.equal(sfText.leadSentence(`${sentence(141)} Next.`), null);
  assert.deepEqual(["Wait… Then", "Stop! 2 more", "Why? `code` runs"].map((text) => J(sfText.leadSentence(text))[0]), ["Wait…", "Stop!", "Why?"]);
});

test("comments: a comment from a file keeps a short plain id and text fields only", () => {
  const read = (record) => J(sfComments.cleanComments([{on: "node", anchor: "step:a", words: "w", ...record}]))[0];
  for (const id of ["a", "A-b_9", "x".repeat(64)]) assert.equal(read({id}).id, id);
  for (const id of ["", "x".repeat(65), "a b", "a\nb", "é", '"><b>', 7, null, undefined]) assert.match(read({id}).id, /^c[a-z0-9]{8,20}$/, JSON.stringify(id));
  const onLines = {on: "lines", from: 2, to: 3, quote: "a\nb"};
  assert.ok(read(onLines), "a comment on lines");
  for (const broken of [{quote: null}, {from: 0}, {to: "3"}, {from: 4}, {anchor: 7}]) assert.equal(read({...onLines, ...broken}), undefined, JSON.stringify(broken));
  const twice = J(sfComments.cleanComments([{id: "same", words: "1", anchor: "a"}, {id: "same", words: "2", anchor: "a"}]));
  assert.notEqual(twice[0].id, twice[1].id);
  for (const field of ["kind", "name", "text"]) for (const foreign of [7, {}, ["<b>"], null, true]) assert.equal(read({[field]: foreign})[field], "", field);
  for (const words of [7, {}, ["<b>"], null, undefined]) assert.equal(read({words, intents: ["Wrong"]}), undefined, "no comment without words as text");
});

test("comments: a copy or base key has at most 80 plain characters", () => {
  const read = (key) => { const {copy, base} = sfComments.readEnvelope({copy: key, base: key}); return [copy, base]; };
  for (const key of ["fresh:abc", "k".repeat(80)]) assert.deepEqual(read(key), [key, key]);
  for (const key of ["k".repeat(81), "", "a b", "<img>", 7, {}]) assert.deepEqual(read(key), [null, null], JSON.stringify(key));
});

test("comments: the colour of each intent is a colour of the page", () => {
  const css = fs.readFileSync(path.join(SKILL, "assets", "viewer.css"), "utf8");
  for (const [name, , colour] of sfComments.INTENTS) assert.match(css, new RegExp(`--${colour}:`), name);
});
