// What changed between two models of a flow, as render.mjs builds them, and between two texts of it.
import {changedLines} from "./sync.mjs";

const keyAcrossRenders = (node, parent) => (node.name ? `${node.kind}:${node.name}` : `${node.kind}:${parent}:${node.text ?? node.prose ?? ""}`);
export function* walk(nodes, parent = "") {
  for (const node of nodes) {
    yield [keyAcrossRenders(node, parent), node];
    yield* walk(node.children ?? [], node.name ?? parent);
    if (node.catch) { yield [`catch:${node.name}`, node.catch]; yield* walk(node.catch.children, node.name); }
    for (const branch of node.whens ?? []) yield* walk(branch.children, `${node.name}/${branch.outcome}`);
  }
}

const PLACE_AND_CHILDREN = ["id", "line", "children", "step", "ends"];
const ownContent = (node) => JSON.stringify(node, (key, value) => (PLACE_AND_CHILDREN.includes(key) ? undefined : value));

export function changes(before, after) {
  const was = new Map(walk(before.flow)), now = new Map(walk(after.flow)), added = [], changed = [];
  for (const [key, node] of now) {
    if (!was.has(key)) added.push(node.id);
    else if (ownContent(was.get(key)) !== ownContent(node)) changed.push(node.id);
  }
  return {added, changed, removed: [...was].filter(([key]) => !now.has(key)).map(([, node]) => node.id)};
}

const lineWords = (from, to) => (from === to ? `Line ${from}` : `Lines ${from}–${to}`);
const spacesAndBracesOnly = /^[\s{}]*$/;

function differingRuns(before, after) {
  const [left, right] = changedLines(before, after), found = [], most = [before, after].map((text) => text.split("\n").length);
  for (let was = 1, from = 1; was <= most[0] || from <= most[1];) {
    const run = {from, count: 0, was, wasCount: 0};
    while (left.has(was)) { was++; run.wasCount++; }
    while (right.has(from)) { from++; run.count++; }
    if (run.count || run.wasCount) found.push(run); else { was++; from++; }
  }
  return found;
}

/**
 * What a save writes: [{what, name, kind, line}] in line order. `what` is "added", "changed" or "removed"; `line` is a line of the new text,
 * for a removed step the place where it was. `before` and `after` are {text, model}; with a model of each, the rows are the steps, and
 * the lines that belong to no changed step. A text with errors has no model: then the rows are lines alone.
 */
export function changeList(before, after) {
  if (before.text === after.text) return [];
  const rows = [], covered = [new Set(), new Set()], lines = differingRuns(before.text, after.text);
  if (before.model && after.model) {
    const sides = [before.model, after.model].map((model) => [...walk(model.flow)].map(([, node]) => node).sort((a, b) => a.line - b.line));
    const {added, changed, removed} = changes(before.model, after.model), keys = new Map(walk(after.model.flow));
    // the lines of a listed node, up to the next node, are said with it; the comments and empty lines after its end are not its own
    const cover = (side, node) => {
      const all = [before, after][side].text.split("\n");
      let end = (sides[side].find((other) => other.line > node.line)?.line ?? all.length + 1) - 1;
      while (end > node.line && /^[\s{}]*(\/\/.*)?$/.test(all[end - 1])) end--;
      for (let line = node.line; line <= end; line++) covered[side].add(line);
    };
    const row = (what, node, line = node.line) => ({what, name: node.name || node.text || node.prose || node.kind, kind: node.kind, line});
    const place = (key) => key.split(":", 2).join(":"), gone = [];
    let last = 1;
    for (const [key, node] of walk(before.model.flow)) {
      if (keys.has(key)) last = keys.get(key).line;
      if (changed.includes(keys.get(key)?.id)) cover(0, node);
      if (removed.includes(node.id)) { cover(0, node); gone.push({key, node, line: last}); }
    }
    const kept = new Set();
    for (const [, node] of keys) {
      if (node.name || !added.includes(node.id)) continue;
      const same = gone.findIndex((other) => !other.node.name && other.node.kind === node.kind && ownContent(other.node) === ownContent(node));
      if (same >= 0) { gone.splice(same, 1); kept.add(node); }
    }
    for (const [key, node] of keys) {
      const isNew = added.includes(node.id);
      if ((!isNew && !changed.includes(node.id)) || kept.has(node)) continue;
      cover(1, node);
      const same = isNew && !node.name ? gone.findIndex((other) => !other.node.name && place(other.key) === place(key)) : -1;
      if (same >= 0) gone.splice(same, 1);
      rows.push(row(isNew && same < 0 ? "added" : "changed", node));
    }
    rows.push(...gone.map(({node, line}) => row("removed", node, line)));
  }
  const texts = [before.text.split("\n"), after.text.split("\n")];
  const loose = (all) => {
    for (const {from, count, was, wasCount} of lines) {
      const open = (side, start, size) => Array.from({length: size}, (_, at) => start + at).filter((line) => !covered[side].has(line) && (all || !spacesAndBracesOnly.test(texts[side][line - 1])));
      const mine = open(1, from, count), theirs = open(0, was, wasCount);
      if (mine.length) rows.push({what: wasCount ? "changed" : "added", name: lineWords(mine[0], mine.at(-1)), kind: "text", line: mine[0]});
      else if (theirs.length) rows.push({what: "removed", name: theirs.length === 1 ? "1 line" : `${theirs.length} lines`, kind: "text", line: Math.min(from, texts[1].length)});
    }
  };
  loose(false);
  if (!rows.length) loose(true);
  return rows.sort((a, b) => a.line - b.line);
}
