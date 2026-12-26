// The nodes of a flow text by line, from the page's KDL highlighter alone: the marks beside the line numbers and the search need them in a text with errors too.
const NAMED = new Set(["phase", "step", "decide", "gate"]);
const KINDS = new Set([...NAMED, "when", "end", "catch", "context", "invariant", "input", "output"]);

export function outline(text, tokenize) {
  const found = [];
  let line = 1, node = null, key = "", commentsOutNext = false, restOfLineCommentedOut = false, commentedBlockDepth = 0;
  for (const {text: part, cls} of tokenize(text)) {
    if (part === "\n" || /^[{};]$/.test(part)) {
      if (part === "{" && (commentedBlockDepth || restOfLineCommentedOut || commentsOutNext)) { commentedBlockDepth++; commentsOutNext = false; } else if (part === "}" && commentedBlockDepth) commentedBlockDepth--;
      node = null; restOfLineCommentedOut = false;
    } else if (cls === "tk-sd") commentsOutNext = true;
    else if (cls === "tk-node") {
      restOfLineCommentedOut = commentsOutNext;
      node = !commentsOutNext && !commentedBlockDepth && KINDS.has(part) ? {line, kind: part, name: "", by: part === "gate" ? "human" : ""} : null;
      if (node) found.push(node);
      commentsOutNext = false;
    } else if (node && cls === "tk-key") key = part;
    else if (commentsOutNext && /^tk-(val|arg|str|num|kw)/.test(cls)) commentsOutNext = false;
    else if (node && cls.startsWith("tk-val")) { if (key === "by") node.by = part.replace(/^"|"$/g, ""); }
    else if (node && NAMED.has(node.kind) && !node.name && /^tk-(arg|str)$/.test(cls)) node.name = part.replace(/^"|"$/g, "");
    line += part.split("\n").length - 1;
  }
  return found;
}

export function findBlocks(blocks, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean), starts = (block) => block.name.toLowerCase().startsWith(words[0] ?? "");
  return blocks.filter(({name, kind}) => name && words.every((word) => `${kind} ${name}`.toLowerCase().includes(word))).sort((a, b) => starts(b) - starts(a));
}
