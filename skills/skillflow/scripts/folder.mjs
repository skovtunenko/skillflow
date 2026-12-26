// Folder commands: map and rules (port of skill_files, condition, run_rules, run_map).
import fs from "node:fs";
import path from "node:path";
import { InputError, FAILURE, LARGEST_SCANNED_FILE_BYTES, UNICODE_WORD, cutChars, isFile, skillFiles, squash } from "./validate.mjs";

export { skillFiles };

const MOST_BYTES_REVERSE_READS_IN_FULL = 50_000;
const RULE_WORDS = new RegExp(`(?<![${UNICODE_WORD}])(never|only|before|until|unless|except|defer[${UNICODE_WORD}]*|do not|don't|unavailable|task list)(?![${UNICODE_WORD}])`, "iu");
const WRITES = new RegExp(
  `\\.write_(text|bytes)\\(|(?<![${UNICODE_WORD}])open\\([^)]*['"][wax]b?\\+?['"]|\\.open\\(\\s*['"][wax]|\\.mkdir\\(|(?<![${UNICODE_WORD}])os\\.(makedirs|replace|rename|remove|unlink)\\(|\\.unlink\\(|\\.touch\\(|\\.save\\(|(?<![${UNICODE_WORD}])ZipFile\\([^)]*['"][wax]['"]|(?<![${UNICODE_WORD}])shutil\\.(copy[${UNICODE_WORD}]*|move|rmtree|make_archive|unpack_archive)\\(|(?<![${UNICODE_WORD}])(NamedTemporaryFile|mkstemp|mkdtemp)\\(|(?<![${UNICODE_WORD}])(writeFile|appendFile|mkdir|rm|rename|copyFile)(Sync)?\\(`,
  "u",
);
const SHELL_FILE_COMMAND = `(?:^|[;&|({!]|(?<![${UNICODE_WORD}])(?:then|do|else|sudo|exec|command))\\s*(?:mkdir|install|cp|mv|rm|rmdir|touch|ln|tee|mktemp|truncate)(?=\\s|$)`;
const SED_IN_PLACE = `(?<![${UNICODE_WORD}])sed\\s+(?:-[${UNICODE_WORD}]*\\s+)*-[${UNICODE_WORD}]*i`;
const REDIRECT_INTO_FILE = `(?<=^|\\s|\\d)>>?\\s*(?![&>]|/dev/(?:null|stderr|stdout|tty))[^\\s&>]`;
const SHELL_WRITES = new RegExp(`${SHELL_FILE_COMMAND}|${SED_IN_PLACE}|${REDIRECT_INTO_FILE}`, "u");
const QUOTED = /"(?:\\.|[^"\\])*"|'[^']*'/g;
const isShell = (relative, lines) => /\.(sh|bash|zsh)$/.test(relative) || /^#!.*(?<![a-z])(ba|z|da|k)?sh(?![a-z])/.test(lines[0] ?? "");
const BRANCH = new RegExp(`^(if|elif|else|except|while|for|with)(?![${UNICODE_WORD}])|^\\}?\\s*(else|catch)(?![${UNICODE_WORD}])`, "u");
const LINK = new RegExp(`(?<![${UNICODE_WORD}.-])((?:scripts|references|assets)/[${UNICODE_WORD}./-]*[${UNICODE_WORD}])(?![${UNICODE_WORD}./-]*[*{])`, "gu");

const splitLines = (text) => text.split(/\r\n|\r|\n/);
const textLines = (text) => {
  const lines = splitLines(text);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};
const lstripLen = (s) => s.length - s.trimStart().length;

function showRoot(dir) {
  const p = path.normalize(dir);
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

function skillRoot(dir) {
  const root = showRoot(dir);
  if (!isFile(path.join(root, "SKILL.md"))) throw new InputError(`${root}: no SKILL.md here; pass the skill folder that holds SKILL.md`);
  return root;
}

const LINES_OF_A_USUAL_BLOCK = 40, CHARS_THAT_SHOW_A_CONDITION = 120;

export function enclosingBranch(lines, index) {
  let indent = lstripLen(lines[index]);
  for (const line of lines.slice(Math.max(0, index - LINES_OF_A_USUAL_BLOCK), index).reverse()) {
    const text = line.trim();
    if (!text || text.startsWith("#")) continue;
    const level = lstripLen(line);
    if (level < indent) {
      if (text.includes("__name__")) return "";
      if (BRANCH.test(text)) return cutChars(squash(text), CHARS_THAT_SHOW_A_CONDITION);
      if (text.startsWith("def ") || text.startsWith("function ") || text.startsWith("async def ") || level === 0) return "";
      indent = level;
    }
  }
  return "";
}

const decoder = () => new TextDecoder("utf-8", { fatal: true });

export function runRules(args) {
  const root = skillRoot(args.skillDir);
  const counts = { rule: 0, failure: 0, write: 0 };
  for (const relative of skillFiles(root)) {
    const full = path.join(root, relative);
    if (fs.lstatSync(full).isSymbolicLink() || relative.startsWith("assets/")) continue;
    let text;
    try {
      if (fs.statSync(full).size > LARGEST_SCANNED_FILE_BYTES) continue;
      text = decoder().decode(fs.readFileSync(full));
    } catch { continue; }
    const lines = textLines(text);
    const md = path.extname(relative) === ".md";
    const shell = !md && isShell(relative, lines);
    const writes = (line) => WRITES.test(line) || (shell && SHELL_WRITES.test(line.replace(QUOTED, '"_"')));
    lines.forEach((line, i) => {
      const rule = md && RULE_WORDS.test(line), failure = !md && FAILURE.test(line), write = !md && writes(line);
      if (!rule && !failure && !write) return;
      if (rule) counts.rule++;
      if (failure) counts.failure++;
      if (write) counts.write++;
      // 240 characters keep a long rule sentence whole and cut a minified line
      let out = `${relative}:${i + 1}: ${cutChars(squash(line), 240)}`;
      if (!rule) {
        const when = enclosingBranch(lines, i);
        out += (write ? "  [write]" : "") + (when ? `  [under: ${when}]` : "");
      }
      console.log(out);
    });
  }
  console.log(`${counts.rule} rule lines, ${counts.failure} failure lines, ${counts.write} write lines`);
  return 0;
}

export function runMap(args) {
  const root = skillRoot(args.skillDir);
  const links = [];
  console.log(`${root}/`);
  for (const relative of skillFiles(root)) {
    const full = path.join(root, relative);
    if (fs.lstatSync(full).isSymbolicLink()) {
      console.log(`  ${relative}  symlink, not read`);
      continue;
    }
    let size, text;
    try {
      size = fs.statSync(full).size;
      if (size > LARGEST_SCANNED_FILE_BYTES) {
        console.log(`  ${relative}  ${size} bytes  [name and purpose only]`);
        continue;
      }
      const bytes = fs.readFileSync(full);
      try { text = decoder().decode(bytes); } catch {
        console.log(`  ${relative}  ${size} bytes, binary  [name and purpose only]`);
        continue;
      }
    } catch (exc) {
      console.log(`  ${relative}  cannot read: ${exc.code === "EACCES" ? "Permission denied" : exc.message}`);
      continue;
    }
    const isMd = path.extname(relative) === ".md";
    const large = relative.startsWith("assets/") || (size > MOST_BYTES_REVERSE_READS_IN_FULL && !isMd);
    const lines = textLines(text);
    console.log(`  ${relative}  ${lines.length} lines` + (large ? "  [name and purpose only]" : ""));
    if (!isMd) continue;
    let fence = null;
    lines.forEach((line, i) => {
      const number = i + 1;
      const opening = /^\s*(`{3,}|~{3,})/u.exec(line);
      if (fence === null && opening) fence = opening[1];
      else if (fence !== null) {
        const t = line.trim();
        if (t.startsWith(fence) && [...t].every((c) => c === fence[0])) fence = null;
      } else if (/^#{1,3} /.test(line)) console.log(`      ${number}: ${line}`);
      for (const word of line.split(/[\s"'()<>\[\]`]+/u)) {
        if (word.includes("://") || word.startsWith("../")) continue;
        for (const m of word.matchAll(LINK)) {
          if (!links.some(([s, n, t]) => s === relative && n === number && t === m[1])) links.push([relative, number, m[1]]);
        }
      }
    });
  }
  if (links.length) {
    console.log("references from Markdown:");
    const files = skillFiles(root);
    const holders = (target) => [...new Set(files.flatMap((file) => {
      const at = `/${file}/`.indexOf(`/${target}/`);
      return at > 0 ? [file.slice(0, at)] : [];
    }))];
    for (const [source, number, target] of links) {
      let mark = "";
      if (!fs.existsSync(path.join(root, target))) {
        const found = holders(target);
        mark = found.length ? `  [in ${found.join(", ")}]` : "  [not in skill]";
      }
      console.log(`  ${source}:${number} -> ${target}${mark}`);
    }
  }
  return 0;
}
