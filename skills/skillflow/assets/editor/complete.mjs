// What fits at the cursor of a flow text: pure functions of the text, the cursor, the page's KDL tokenizer, and the validator's tables.
const TEMPLATE_AND_HINT_OF_NODE = {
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
const TEMPLATE_AND_HINT_OF_PROPERTY = {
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
const TOP_LEVEL = "";
const ONE_IN_ITS_BLOCK = new Set(["skillflow", "context", "catch", "tools"]);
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

const NOT_A_WORD = /^(tk-(com|ask))?$/, BEFORE_THE_FIRST_WORD = /^(tk-(com|ask|op|sd))?$/;
function joinLinesThatABackslashContinues(tokens) {
  if (!tokens.some(({text}) => text === "\\")) return tokens;
  const joined = [];
  let backslashAt = -1, continuesANode = false;
  for (const token of tokens) {
    if (token.text === "\n" && backslashAt >= 0) {
      joined.push({text: joined.splice(backslashAt).map(({text}) => text).join("") + "\n", cls: "tk-op"});
      backslashAt = -1;
      continuesANode = true;
      continue;
    }
    const isAnArgument = continuesANode && token.cls === "tk-node";
    joined.push(isAnArgument ? {text: token.text, cls: /^#*"/.test(token.text) ? "tk-str" : "tk-arg"} : token);
    if (!NOT_A_WORD.test(token.cls)) backslashAt = token.text === "\\" ? joined.length - 1 : -1;
    if (token.text === "\n" || !BEFORE_THE_FIRST_WORD.test(token.cls)) continuesANode = false;
  }
  return joined;
}

function treeAndPlaceOf(text, tokenize, pos) {
  const nodes = [], blocks = [nodes], path = [];
  let offset = 0, node = null, hidden = false, prev = "", cursor = null;
  for (const token of joinLinesThatABackslashContinues(tokenize(text))) {
    if (!cursor && offset >= pos) cursor = {pathToCursor: [...path], blockOfCursor: blocks.at(-1), nodeOfCursorLine: node};
    const nameStart = offset;
    offset += token.text.length;
    if (token.text === "\n" || token.text === ";") node = null;
    else if (token.text === "{") { path.push(node?.name ?? "?"); blocks.push(node ? (node.children = []) : []); node = null; }
    else if (token.text === "}") { if (blocks.length > 1) { path.pop(); blocks.pop(); } node = null; }
    else if (token.cls === "tk-sd") hidden = !node;
    else if (token.cls === "tk-node") { node = {name: token.text, args: [], nameStart, children: null}; if (!hidden) blocks.at(-1).push(node); hidden = false; }
    else if (node && ARG.test(token.cls) && !opensKindOfTool(prev)) node.args.push(token.text);
    if (token.cls) prev = token.text;
  }
  return {nodes, ...(cursor ?? {pathToCursor: path, blockOfCursor: blocks.at(-1), nodeOfCursorLine: node})};
}

function fitsBetweenSiblings(name, parent, above, below) {
  if (ONE_IN_ITS_BLOCK.has(name) && [...above, ...below].some((other) => other.name === name)) return false;
  if (above.some((other) => other.name === "end")) return false;
  if (name === "end") return parent !== TOP_LEVEL && !below.length;
  if (parent !== TOP_LEVEL) return true;
  const prev = above.at(-1)?.name, next = below[0]?.name;
  if (name === "skillflow") return !prev;
  if (next === "skillflow" || next === "context") return false;
  return name === "context" ? prev === "skillflow" : Boolean(prev);
}

const namedFlowOutputs = (nodes) => (nodes.find((node) => node.name === "context")?.children ?? [])
  .filter((node) => node.name === "output" && node.args.length > 1 && !/^#*"/.test(node.args[0])).map((node) => node.args[0]);

export function context(text, pos, tokenize) {
  const before = text.slice(0, pos), tokens = joinLinesThatABackslashContinues(tokenize(before)), {nodes, pathToCursor, blockOfCursor, nodeOfCursorLine} = treeAndPlaceOf(text, tokenize, pos);
  let node = null, keys = [], argv = [], prev = "", by = null;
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
  const siblings = blockOfCursor.filter((other) => other !== nodeOfCursorLine);
  return {path: pathToCursor, parent: pathToCursor.at(-1) ?? TOP_LEVEL, node: kind === "node" ? null : node, kind, key, word, keys, argv, by, from: pos - word.length,
    nodes, above: siblings.filter((other) => other.nameStart < pos), below: siblings.filter((other) => other.nameStart >= pos)};
}

export function toolNames(text, tokenize) {
  const names = new Set();
  let node = null, prev = "";
  for (const token of joinLinesThatABackslashContinues(tokenize(text))) {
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
  if (at.kind === "node") return (grammar.children[at.parent] ?? []).filter((name) => fitsBetweenSiblings(name, at.parent, above, below)).map((name) => item(name, TEMPLATE_AND_HINT_OF_NODE[name]?.[1] ?? "", TEMPLATE_AND_HINT_OF_NODE[name]?.[0] ?? name));
  if (at.kind === "prop") return (grammar.props[at.node] ?? []).filter((key) => !at.keys.includes(key) && !(key === "file" && at.by && at.by !== "code")).map((key) => item(key + "=", TEMPLATE_AND_HINT_OF_PROPERTY[key]?.[1] ?? "", TEMPLATE_AND_HINT_OF_PROPERTY[key]?.[0] ?? key + "="));
  if (at.kind === "value" && at.key === "by") return grammar.by.map((value) => item(value, BY[value] ?? ""));
  if (at.kind === "value" && at.key === "file") return grammar.files.map((file) => item(`"${file}"`, "a file of the skill"));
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
