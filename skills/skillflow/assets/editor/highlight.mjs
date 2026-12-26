// Flow text as HTML lines: the tokens of the page's KDL highlighter, each in a span with its class.
export const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[char]);

export const plain = (message) => { const text = message.replaceAll("`", ""); return text.charAt(0).toUpperCase() + text.slice(1); };

export function htmlLines(text, tokenize, pieceToHtml = escapeHtml) {
  const lines = [""];
  for (const token of tokenize(text)) token.text.split("\n").forEach((part, index) => {
    if (index) lines.push("");
    if (part) lines[lines.length - 1] += token.cls ? `<span class="${token.cls}">${pieceToHtml(part)}</span>` : pieceToHtml(part);
  });
  return lines;
}
