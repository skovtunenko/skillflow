// Vendors the Vim engine of the editor's Vim mode into the SkillFlow skill: published files, copied unchanged, no bundler.
// Node built-ins only, like vendor-kdl.mjs.
//
//   node build/productivity/skillflow/vendor-vim.mjs --check             vendored files = pinned package files, and the contract below
//   node build/productivity/skillflow/vendor-vim.mjs --update [VERSION]  vendor VERSION (default: latest), report the upstream change of
//                                                                        cm_adapter.ts and of the contract; then run the SkillFlow tests
//   node build/productivity/skillflow/vendor-vim.mjs --contract [FILE]   offline: the stand-in of vim-adapter.mjs gives every name of
//                                                                        CodeMirror that FILE (default: the vendored vim.js) reads
//
// The contract: each cm.NAME and CM.NAME that vim.js reads is a member of the stand-in, or vim.js tests it before use (`if (cm.NAME)`).
// --check and --update need the network (registry.npmjs.org, api.github.com, raw.githubusercontent.com). Behind an HTTP proxy, set
// NODE_USE_ENV_PROXY=1.
import {createHash} from "node:crypto";
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {dirname, join, relative} from "node:path";
import {parseArgs} from "node:util";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {gunzipSync} from "node:zlib";
import {ROOT, SKILL} from "./tests/skill-path.mjs";

const PACKAGE = "@replit/codemirror-vim-core";
// the module, the files that it imports (none: vim.js is one ES module that takes CodeMirror as an argument), and the license
const FILES = ["vim.js", "LICENSE"];
const VENDOR = join(SKILL, "scripts/_vendor/codemirror-vim-core");
const PIN_FILE = join(VENDOR, "PIN.json");
// the source of the package: vim.js is packages/codemirror-vim-core/vim.js; cm_adapter.ts is upstream's own stand-in, over CodeMirror 6
const REPO = "replit/codemirror-vim", VIM_PATH = "packages/codemirror-vim-core/vim.js", ADAPTER_PATH = "packages/codemirror-vim/src/cm_adapter.ts";

const sha = (algorithm, data, encoding = "hex") => createHash(algorithm).update(data).digest(encoding);
const fail = (message) => { console.error(`error: ${message}`); process.exit(1); };
async function get(url) {
  const response = await fetch(url, {headers: {"user-agent": "skillflow-vendor-vim"}, signal: AbortSignal.timeout(30_000)}).catch((error) => fail(`${url}: ${error.cause?.code ?? error.name}`));
  return response.ok ? Buffer.from(await response.arrayBuffer()) : fail(`${url}: HTTP ${response.status}`);
}

/** Regular files of an npm .tar.gz as path -> bytes, "package/" removed. Same reader as vendor-kdl.mjs. */
function untar(gz) {
  const data = gunzipSync(gz), files = new Map();
  for (let at = 0; at + 512 <= data.length;) {
    const header = data.subarray(at, at + 512);
    if (header.every((byte) => byte === 0)) break;
    const field = (start, end) => header.subarray(start, end).toString("utf8").replace(/\0[\s\S]*$/, "");
    const size = parseInt(field(124, 136).trim() || "0", 8), type = header[156] === 0 ? "0" : String.fromCharCode(header[156]);
    const path = field(345, 500) ? `${field(345, 500)}/${field(0, 100)}` : field(0, 100);
    if (type === "0") files.set(path.replace(/^[^/]*\//, ""), Buffer.from(data.subarray(at + 512, at + 512 + size)));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

async function wanted(pin) {
  const gz = await get(pin.tarball), actual = `sha512-${sha("sha512", gz, "base64")}`;
  if (actual !== pin.integrity) fail(`${pin.tarball}: integrity ${actual} does not match ${pin.integrity}`);
  const files = untar(gz), out = new Map();
  for (const path of FILES) out.set(path, files.get(path) ?? fail(`${PACKAGE}: ${path} is not in the package`));
  // vim.js must stay one module: an import would need a file that is not vendored
  if (/^\s*import\b|^\s*export\b[^;]*\bfrom\b/m.test(out.get("vim.js").toString("utf8"))) fail(`${PACKAGE}: vim.js imports another module`);
  return out;
}

// ---------- the CodeMirror contract ----------
/**
 * What vim.js reads of its editor (cm.NAME) and of CodeMirror (CM.NAME), outside comments: the names, the names that it reads only
 * after a test (`if (cm.X) cm.X()`, `if (!cm.X) return; cm.X()`), and the command names that it gives cm.execCommand.
 */
export function reads(source) {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""), at = new Map(), tests = new Map();
  const add = (map, name, index) => map.set(name, [...(map.get(name) ?? []), index]);
  for (const found of code.matchAll(/\b(cm|CM)\.([\w$]+)/g)) add(at, `${found[1]}.${found[2]}`, found.index);
  // the brackets of the code without the text of its strings, at the same places
  const flat = code.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1/g, (text) => text[0] + " ".repeat(text.length - 2) + text[0]);
  // the place of the first bracket after `from` that closes one opened before `from`, or of the first `stop` outside brackets
  const end = (from, stops = "") => {
    let depth = 0;
    for (let i = from; i < flat.length; i++) if ("({[".includes(flat[i])) depth++; else if (")}]".includes(flat[i]) ? --depth < 0 : !depth && stops.includes(flat[i])) return i;
    return flat.length;
  };
  // the place of the bracket that is open at `to`
  const opener = (to) => { let depth = 0; for (let i = to - 1; i >= 0; i--) if (")}]".includes(flat[i])) depth++; else if ("({[".includes(flat[i]) && --depth < 0) return i; return -1; };
  // a test and the text that it guards:
  // `if (cm.X) A`, `if (a && cm.X) {A}`: A; `if (!cm.X) return;`, `if (!cm.X || b) { return; }`: the rest of the block; `cm.X ? A : b`, `cm.X && A`: A.
  // Not optional chaining (`cm.X?.y`) or `??`, and not the branch of a negative test that does not leave
  const spans = new Map();
  for (const found of code.matchAll(/(?:\bif\s*\(|\|\||&&)\s*(!?)\s*\b(cm|CM)\.([\w$]+)\s*(?=\)|&&|\|\|)|\b(cm|CM)\.([\w$]+)\s*\?(?![.?])/g)) {
    const name = `${found[2] ?? found[4]}.${found[3] ?? found[5]}`, test = found.index + found[0].indexOf(name), open = opener(test);
    add(tests, name, test);
    let span = null;
    if (open >= 0 && flat[open] === "(" && /\bif\s*$/.test(flat.slice(Math.max(0, open - 8), open))) {
      const body = flat.slice(end(open + 1) + 1).match(/^\s*/)[0].length + end(open + 1) + 1;
      if (found[1]) span = /^(?:\{\s*)?(?:return|throw)\b/.test(flat.slice(body)) ? end(body) : null;
      else span = flat[body] === "{" ? end(body + 1) : end(body, ";");
    } else if (!found[1]) span = end(test, found[4] ? ":;," : ";,");
    if (span !== null) spans.set(test, span);
  }
  const guarded = new Set([...tests].filter(([name, places]) => at.get(name).every((index) => places.includes(index) || places.some((test) => test < index && index < (spans.get(test) ?? -1)))).map(([name]) => name));
  return {used: new Set(at.keys()), guarded, commands: new Set([...code.matchAll(/\bexecCommand\(\s*["']([\w$]+)["']/g)].map((found) => found[1]))};
}

/** The stand-in of vim-adapter.mjs: the CM object that it gives initVim, and the cm editor that it gives enterVimMode, over fake elements. */
async function standIn() {
  const vimUrl = pathToFileURL(join(VENDOR, "vim.js")).href, seen = {};
  // vim-adapter.mjs imports the vendored vim.js; this hook puts a wrapper in its place that keeps both objects
  registerHooks({load(url, context, next) {
    if (url !== vimUrl) return next(url, context);
    return {format: "module", shortCircuit: true, source: `import {initVim as real} from ${JSON.stringify(vimUrl + "?real")};
      export function initVim(CM) { globalThis.__vimStandIn = {CM}; const api = real(CM); return {...api, enterVimMode(cm) { globalThis.__vimStandIn.cm = cm; }}; }`};
  }});
  const {vimMode} = await import(pathToFileURL(join(SKILL, "assets/editor/vim-adapter.mjs")).href);
  const area = {value: "", selectionStart: 0, selectionEnd: 0, dataset: {}, setSelectionRange() {}, addEventListener() {}};
  globalThis.document ??= {addEventListener() {}};
  vimMode({area, setText(text) { area.value = text; }, reveal() {}, decorate() {}}, {save() {}, status: {dataset: {}}, line: {querySelector: () => null}, bar: {}}).toggle(true);
  Object.assign(seen, globalThis.__vimStandIn);
  if (!seen.CM || !seen.cm) fail("vim-adapter.mjs did not give initVim a CM object and enterVimMode an editor");
  return seen;
}

/** Fails when vim.js reads a name that the stand-in does not give, outside a test of it, or runs a command that the stand-in does not have. */
function contract(source, stand, label) {
  const {used, guarded, commands} = reads(source), has = (name) => { const [object, member] = name.split("."); return Object.hasOwn(stand[object], member); };
  const absent = [...used].filter((name) => !has(name)).sort(), missing = absent.filter((name) => !guarded.has(name));
  // the stand-in's execCommand throws "the editor has no command NAME" for a command that it does not have
  const unknown = [...commands].filter((name) => { try { stand.cm.execCommand(name); return false; } catch (error) { return /has no command/.test(error.message); } }).sort();
  if (missing.length) fail(`${label} reads ${missing.join(", ")} without a test first, and vim-adapter.mjs does not give them: add them to the stand-in`);
  if (unknown.length) fail(`${label} runs the commands ${unknown.join(", ")}, and the execCommand of vim-adapter.mjs does not have them`);
  console.log(`OK contract of ${label}: ${used.size} names of cm and CM, ${used.size - absent.length} in the stand-in, and the commands ${[...commands].sort().join(", ")}; vim.js tests the others first: ${absent.join(", ")}`);
  return used;
}

/** The git blob id of `bytes`, which GitHub's contents API gives for a file at a commit. */
const blob = (bytes) => sha("sha1", Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]));
/** The newest commit of the repository whose vim.js is `bytes`: the source of the npm package, which names no commit itself. */
async function sourceCommit(bytes) {
  const want = blob(bytes);
  // the newest 20 changes of vim.js: GitHub gives 60 calls an hour without a token
  for (const {sha: commit} of JSON.parse(await get(`https://api.github.com/repos/${REPO}/commits?path=${VIM_PATH}&per_page=20`))) {
    if (JSON.parse(await get(`https://api.github.com/repos/${REPO}/contents/${VIM_PATH}?ref=${commit}`)).sha === want) return commit;
  }
  return null;
}
/** cm_adapter.ts as name -> text: its top-level declarations, and the members of its classes as Class.member. */
export function units(source) {
  const units = new Map();
  let name = "(head)", owner = "";
  for (const line of source.split("\n")) {
    const top = /^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:function|class|interface|type|const|let|var)\s+([\w$]+)/.exec(line);
    // a method `  name(`, or a field `  static name =`, `  curOp: Operation | null = null`: CodeMirror.Pos, CodeMirror.curOp
    const member = owner && (/^ {2}(?:static\s+|get\s+|set\s+|async\s+)*([\w$]+)\s*[(<]/.exec(line) ?? /^ {2}(?:static\s+|readonly\s+|private\s+|public\s+|declare\s+)*([\w$]+)[?!]?\s*[:=]/.exec(line));
    if (top) [name, owner] = [top[1], /\bclass\b/.test(line) ? top[1] : ""];
    else if (member) name = `${owner}.${member[1]}`;
    units.set(name, (units.get(name) ?? "") + line.trim() + "\n");
  }
  return units;
}
/** What changed in upstream's cm_adapter.ts between two commits; a * marks a name that vim-adapter.mjs also gives. */
async function adapterChange(from, to, stand) {
  if (!from || !to) return console.log(`cm_adapter.ts: no change to show: ${!from ? "PIN.json names no source commit yet" : "no commit of the repository has the new vim.js"}`);
  if (from === to) return console.log(`cm_adapter.ts: the source commit stays ${to.slice(0, 10)}`);
  const [before, after] = (await Promise.all([from, to].map((commit) => get(`https://raw.githubusercontent.com/${REPO}/${commit}/${ADAPTER_PATH}`)))).map((bytes) => units(bytes.toString("utf8")));
  const star = (name) => name + (Object.hasOwn(stand.cm, name.split(".").at(-1)) || Object.hasOwn(stand.CM, name.split(".").at(-1)) ? "*" : "");
  const list = (names) => names.map(star).join(", ") || "none";
  console.log(`cm_adapter.ts ${from.slice(0, 10)} -> ${to.slice(0, 10)} (* = vim-adapter.mjs gives this name too: read its upstream change)`);
  console.log(`  added: ${list([...after.keys()].filter((name) => !before.has(name)))}`);
  console.log(`  removed: ${list([...before.keys()].filter((name) => !after.has(name)))}`);
  console.log(`  changed: ${list([...after.keys()].filter((name) => before.has(name) && before.get(name) !== after.get(name)))}`);
}

async function check() {
  const pin = JSON.parse(readFileSync(PIN_FILE, "utf8")), files = await wanted(pin), problems = [];
  if (JSON.stringify([...files.keys()].sort()) !== JSON.stringify(Object.keys(pin.files).sort())) problems.push("the file list in PIN.json does not match");
  for (const [path, bytes] of files) {
    if (sha("sha256", bytes) !== pin.files[path]) problems.push(`${path}: package file does not match PIN.json`);
    else if (!existsSync(join(VENDOR, path)) || !readFileSync(join(VENDOR, path)).equals(bytes)) problems.push(`${path}: vendored file differs from the package`);
  }
  if (pin.source && blob(files.get("vim.js")) !== JSON.parse(await get(`https://api.github.com/repos/${REPO}/contents/${VIM_PATH}?ref=${pin.source.commit}`)).sha) {
    problems.push(`vim.js: the source commit ${pin.source.commit} in PIN.json has another vim.js`);
  }
  if (problems.length) fail(problems.join("\n  "));
  console.log(`OK ${PACKAGE} ${pin.version}: ${files.size} files match the pinned package${pin.source ? `, built from ${REPO}@${pin.source.commit.slice(0, 10)}` : ""}`);
  contract(files.get("vim.js").toString("utf8"), await standIn(), `vim.js ${pin.version}`);
}

async function update(requested) {
  const old = existsSync(PIN_FILE) ? JSON.parse(readFileSync(PIN_FILE, "utf8")) : {}, oldVim = existsSync(join(VENDOR, "vim.js")) ? readFileSync(join(VENDOR, "vim.js"), "utf8") : "";
  const stand = await standIn();
  const meta = JSON.parse(await get(`https://registry.npmjs.org/${PACKAGE.replace("/", "%2f")}`));
  const version = requested ?? meta["dist-tags"].latest, dist = meta.versions[version]?.dist ?? fail(`${PACKAGE}@${version} is not in the registry`);
  const pin = {package: PACKAGE, version, tarball: dist.tarball, integrity: dist.integrity, repository: "https://github.com/replit/codemirror-vim/tree/master/packages/codemirror-vim-core", files: {}};
  const files = await wanted(pin), commit = await sourceCommit(files.get("vim.js"));
  if (commit) pin.source = {commit};
  rmSync(VENDOR, {recursive: true, force: true});
  for (const [path, bytes] of files) { mkdirSync(dirname(join(VENDOR, path)), {recursive: true}); writeFileSync(join(VENDOR, path), bytes); pin.files[path] = sha("sha256", bytes); }
  writeFileSync(PIN_FILE, JSON.stringify(pin, null, 2) + "\n");
  console.log(`OK vendored ${PACKAGE} ${version}: ${files.size} files into ${relative(ROOT, VENDOR)}${commit ? `, built from ${REPO}@${commit.slice(0, 10)}` : ""}`);
  await adapterChange(old.source?.commit, commit, stand);
  const before = reads(oldVim).used, after = contract(files.get("vim.js").toString("utf8"), stand, `vim.js ${version}`);
  console.log(`  names that vim.js reads now and did not before: ${[...after].filter((name) => !before.has(name)).join(", ") || "none"}; no longer: ${[...before].filter((name) => !after.has(name)).join(", ") || "none"}`);
  console.log("Run the SkillFlow tests next");
}

if (import.meta.main) {
const {values, positionals} = parseArgs({allowPositionals: true, options: {check: {type: "boolean"}, update: {type: "boolean"}, contract: {type: "boolean"}}});
if (values.check) await check();
else if (values.update) await update(positionals[0]);
else if (values.contract) contract(readFileSync(positionals[0] ?? join(VENDOR, "vim.js"), "utf8"), await standIn(), positionals[0] ?? "the vendored vim.js");
else fail("use --check, --update [VERSION], or --contract [FILE]");
}
