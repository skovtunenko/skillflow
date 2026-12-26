// What fits at the cursor of a flow text: pure functions of the text, the cursor, the page's KDL tokenizer, and the validator's tables.
// node -> [template, hint]; ${text} is a field that Tab stops at. The forms are those of references/grammar.md
const NODES = {
  skillflow: ["skillflow 1.0", "the format version, the first line"],
  context: ["context {\n\t${}\n}", "facts about the whole skill"],
  input: ['input ${name} "${description}"', "what the skill gets or asks for"],
  output: ['output ${name} "${description}"', "what is produced"],
  invariant: ['invariant by=${llm} "${rule}"', "a rule for the whole flow"],
  phase: ["phase ${name} {\n\t${}\n}", "a group of steps"],
  step: ['step ${name} by=${llm} "${what the step does}"', "one action"],
  decide: ['decide ${name} "${question?}" by=${llm} {\n\twhen ${yes} {\n\t\t${}\n\t}\n}', "a fork with a when for each answer"],
  gate: ['gate ${name} "${question?}"', "an approval by the user"],
  when: ["when ${outcome} {\n\t${}\n}", "one answer of the fork"],
  "catch": ['catch "${what happens}"', "what happens when the step fails"],
  end: ['end "${reason}"', "the flow ends here"],
  tools: ["tools ${tool}", "the tools of the node"],
};
const KEYS = {
  by: ["by=", "who acts: llm, code, human"],
  file: ["file=", "the path of the script, for by=code"],
  ref: ['ref="${label}"', "a label from the skill's text"],
  skill: ['skill="${name}"', "another skill, or the path of the skill"],
  "skill-version": ['skill-version="${version}"', "the skill's version at the last check"],
  "skillflow-version": ['skillflow-version="${version}"', "the SkillFlow version at the last check"],
};
const BY = {llm: "the model acts", code: "a script acts", human: "the person acts"};
const WHEN_OUTCOMES_BY_FORK = {
  gate: [["rejected", "the person refuses"], ["approved", "override implied continue"], ["revise", "override implied repeat"]],
  decide: [["yes", "a usual answer"], ["no", "a usual answer"]],
};
const FIRST_ARG_IS_A_NAME = new Set(["skillflow", "phase", "step", "decide", "gate", "when", "input", "output"]);
// one of each in a block: skillflow and context live only at the top level, so one in the file; a step has one catch (an error
// in the validator), and one tools line holds every tool of its node (the validator takes more lines, but they say nothing new)
const ONCE = new Set(["skillflow", "context", "catch", "tools"]);
const opensKindOfTool = (text) => text === "(";
const ARG = /^tk-(arg|str|num|kw)$/;
const SAME_WORD_CHARS_AS_TOKENIZER = /[^\s{}()\[\];="\\\/]*$/;
const endsWithUnescapedQuote = (text) => /(^|[^\\])(\\\\)*"$/.test(text);
const closed = (text) => {
  const open = /^(#*)("""|")/.exec(text), end = open[2] + open[1];
  if (text.length < open[0].length + end.length || !text.endsWith(end)) return false;
  const isRawString = Boolean(open[1]);
  return isRawString || open[2] !== '"' || endsWithUnescapedQuote(text.slice(1));
};

/**
 * The nodes of a flow text as a tree, read with the page's tokenizer, so a text that does not parse yet has one too: {nodes, path, block, node}.
 * `nodes` are [{name, args, from, children}]: `from` is where the name starts, and `children` is null for a node without a block.
 * The rest says where `pos` is: `path` the names of the nodes whose blocks hold it, `block` the nodes of the innermost of these blocks,
 * and `node` the node of the cursor's line, or null. A node that `/-` comments out is left out.
 */
function outline(text, tokenize, pos) {
  const nodes = [], blocks = [nodes], path = [];
  let offset = 0, node = null, hidden = false, prev = "", here = null;
  for (const token of tokenize(text)) {
    if (!here && offset >= pos) here = {path: [...path], block: blocks.at(-1), node};
    const from = offset;
    offset += token.text.length;
    if (token.text === "\n" || token.text === ";") node = null;
    else if (token.text === "{") { path.push(node?.name ?? "?"); blocks.push(node ? (node.children = []) : []); node = null; }
    else if (token.text === "}") { if (blocks.length > 1) { path.pop(); blocks.pop(); } node = null; }
    else if (token.cls === "tk-sd") hidden = !node; // `/-` before a node comments out the node; after a node's name, only the next value
    else if (token.cls === "tk-node") { node = {name: token.text, args: [], from, children: null}; if (!hidden) blocks.at(-1).push(node); hidden = false; }
    else if (node && ARG.test(token.cls) && !opensKindOfTool(prev)) node.args.push(token.text);
    if (token.cls) prev = token.text;
  }
  return {nodes, ...(here ?? {path, block: blocks.at(-1), node})};
}

/**
 * True when a new node `name` fits between the sibling nodes `above` and `below` the cursor, in the block of `parent` ("" at the top level).
 * CHILDREN says which parent may hold the node; these are the other rules of references/grammar.md on where it may go.
 */
function fits(name, parent, above, below) {
  if (ONCE.has(name) && [...above, ...below].some((other) => other.name === name)) return false;
  if (above.some((other) => other.name === "end")) return false;
  // rule 3: `end` is an early exit; before a sibling that sibling never runs, and at the top level it cuts the flow or closes it for nothing
  if (name === "end") return parent !== "" && !below.length;
  if (parent) return true;
  const prev = above.at(-1)?.name, next = below[0]?.name;
  if (name === "skillflow") return !prev;
  if (next === "skillflow" || next === "context") return false;
  return name === "context" ? prev === "skillflow" : Boolean(prev);
}

const namedFlowOutputs = (nodes) => (nodes.find((node) => node.name === "context")?.children ?? [])
  .filter((node) => node.name === "output" && node.args.length > 1 && !/^#*"/.test(node.args[0])).map((node) => node.args[0]);

/**
 * Where the cursor is: {path, parent, node, kind, key, word, keys, argv, by, from, nodes, above, below}. `kind` is the place: node (a line's first word), prop, value
 * (after `key=`), name (an argument that is a name), prose (in a string), or comment. `from` is where `word`, the text to complete, starts.
 * `nodes` is the whole text as a tree (see outline); `above` and `below` are the sibling nodes of the cursor's block, without the node of its line.
 */
export function context(text, pos, tokenize) {
  const before = text.slice(0, pos), tokens = tokenize(before), {nodes, path, block, node: own} = outline(text, tokenize, pos);
  let node = null, keys = [], argv = [], prev = "", by = null;
  // shortcut: a node that goes on after `\` is read line by line; rare in flow files, upgrade if authors write it
  for (const token of tokens) {
    if (token.text === "\n" || token.cls === "tk-br") {
      node = null; keys = []; argv = []; by = null;
    } else if (token.cls === "tk-node") node = token.text;
    else if (token.cls === "tk-key") keys.push(token.text);
    else if (/^tk-val( |$)/.test(token.cls) && keys.at(-1) === "by") by = token.text;
    else if (ARG.test(token.cls) && !opensKindOfTool(prev)) argv.push(token.text);
    if (token.cls) prev = token.text;
  }
  const last = tokens.at(-1) ?? {text: "", cls: ""}, inOpenString = /^#*"/.test(last.text) && !closed(last.text), inOpenValue = inOpenString && last.cls.includes("tk-val");
  let word = SAME_WORD_CHARS_AS_TOKENIZER.exec(before)[0], kind, key = null;
  if (/tk-(com|ask)/.test(last.cls)) kind = "comment";
  else if (inOpenValue) { kind = "value"; key = keys.at(-1); word = last.text; }
  else if (inOpenString) kind = "prose";
  else if (!node || (last.cls === "tk-node" && word)) kind = "node";
  else if (keys.length && before.endsWith("=" + word)) { kind = "value"; key = keys.at(-1); }
  else {
    if (word && argv.at(-1) === word) argv.pop();
    kind = node === "tools" || (FIRST_ARG_IS_A_NAME.has(node) && !argv.length) ? "name" : "prop";
  }
  const siblings = block.filter((other) => other !== own);
  return {path, parent: path.at(-1) ?? "", node: kind === "node" ? null : node, kind, key, word, keys, argv, by, from: pos - word.length,
    nodes, above: siblings.filter((other) => other.from < pos), below: siblings.filter((other) => other.from >= pos)};
}

export function toolNames(text, tokenize) {
  const names = new Set();
  let node = null, prev = "";
  for (const token of tokenize(text)) {
    if (token.text === "\n" || token.cls === "tk-br") node = null;
    else if (token.cls === "tk-node") node = token.text;
    else if (node === "tools" && token.cls === "tk-arg" && !opensKindOfTool(prev)) names.add(token.text);
    if (token.cls) prev = token.text;
  }
  return [...names];
}

export function candidates(at, text, grammar, tokenize) {
  const item = (label, hint, insert = label) => ({label, hint, insert});
  const {above = [], below = []} = at, taken = (name) => new Set([...above, ...below].filter((other) => other.name === name).map((other) => other.args[0]));
  if (at.kind === "node") return (grammar.children[at.parent] ?? []).filter((name) => fits(name, at.parent, above, below)).map((name) => item(name, NODES[name]?.[1] ?? "", NODES[name]?.[0] ?? name));
  if (at.kind === "prop") return (grammar.props[at.node] ?? []).filter((key) => !at.keys.includes(key) && !(key === "file" && at.by && at.by !== "code")).map((key) => item(key + "=", KEYS[key]?.[1] ?? "", KEYS[key]?.[0] ?? key + "="));
  if (at.kind === "value" && at.key === "by") return grammar.by.map((value) => item(value, BY[value] ?? ""));
  if (at.kind === "value" && at.key === "file") return grammar.files.map((file) => item(`"${file}"`, "a file of the skill"));
  // an outcome word is one `when` of its node (an error twice); a result of the flow is written where a node makes it, once in that node
  if (at.kind === "name" && at.node === "when") return WHEN_OUTCOMES_BY_FORK[at.parent === "gate" ? "gate" : "decide"].filter(([word]) => !taken("when").has(word)).map(([word, hint]) => item(word, hint));
  if (at.kind === "name" && at.node === "output" && at.parent !== "context") return namedFlowOutputs(at.nodes ?? []).filter((name) => !taken("output").has(name)).map((name) => item(name, "a result of the flow, from context"));
  if (at.kind === "name" && at.node === "tools") return toolNames(text.slice(0, at.from) + text.slice(at.from + at.word.length), tokenize).filter((name) => !at.argv.includes(name)).map((name) => item(name, "already in this file"));
  return [];
}

const STARTS_WITH_WORD = 0, HAS_ITS_LETTERS_IN_ORDER = 1, NO_FIT = -1;
export function rank(items, word) {
  const typed = word.toLowerCase();
  const score = (label) => {
    const text = label.toLowerCase();
    if (text.startsWith(typed)) return STARTS_WITH_WORD;
    let lettersFound = 0;
    for (const char of text) if (char === typed[lettersFound]) lettersFound++;
    return lettersFound === typed.length ? HAS_ITS_LETTERS_IN_ORDER : NO_FIT;
  };
  return items.map((item) => [score(item.label), item]).filter(([points]) => points >= 0).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
}

export function expand(template, indent) {
  let text = "";
  const stops = [];
  template.replaceAll("\n", "\n" + indent).split(/\$\{([^}]*)\}/).forEach((part, index) => {
    if (index % 2) stops.push([text.length, text.length + part.length]);
    text += part;
  });
  return {text, stops};
}

export const newLine = (lineBeforeCursor) => "\n" + /^[\t ]*/.exec(lineBeforeCursor)[0] + (/\{\s*$/.test(lineBeforeCursor) ? "\t" : "");

export function openQuote(before, tokenize) {
  const last = tokenize(before).at(-1), open = last && /^(#*)("""|")/.exec(last.text);
  return open && open[2] === '"' && !closed(last.text) && !last.text.includes("\n") ? '"' + open[1] : "";
}

export const closesBlock = (textBeforeCursor) => /(^|\n)[\t ]*\t$/.test(textBeforeCursor);
