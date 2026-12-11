// The flow address: `#kdl=` and the flow's text, compressed with deflate-raw and written in base64url. A rendered page opens it in its
// sandbox editor. The browser keeps the part after # to itself, so the text never goes to a server.

/** Characters: a longer link breaks in some browsers and chats, so Copy link refuses it. */
export const LINK_LIMIT = 32_000;
/** Characters of the opened text: a small link can inflate to much more, so a larger text is refused. */
export const TEXT_LIMIT = 5_000_000;
const PREFIX = "#kdl=";

/** The `#kdl=` part of the address that holds `text`. */
export async function flowHash(text) {
  const bytes = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer();
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return PREFIX + btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The text of a `#kdl=` address; null for any other address. Throws when the address holds no text. */
export async function readFlowHash(hash) {
  if (!hash.startsWith(PREFIX)) return null;
  const binary = atob(decodeURIComponent(hash.slice(PREFIX.length)).replace(/-/g, "+").replace(/_/g, "/"));
  const reader = new Blob([Uint8Array.from(binary, (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const decoder = new TextDecoder("utf-8", {fatal: true});
  let text = "";
  for (;;) {
    const {done, value} = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, {stream: true});
    if (text.length > TEXT_LIMIT) { await reader.cancel(); throw new Error(`the text is longer than ${TEXT_LIMIT} characters`); }
  }
}
