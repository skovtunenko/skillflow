// The edit page: the viewer's page, as `render` writes it, with the editor added: the editor's modules, SkillFlow's own modules, and the files those modules read.
// A rendered page holds the same editor without the skill folder: its sandbox (sandboxHead).
// The browser runs validate.mjs, render.mjs, and fmt.mjs as they are; assets/editor/node-fs.mjs and node-path.mjs stand in for Node.
import {lstatSync, readFileSync, realpathSync, statSync} from "node:fs";
import {basename, dirname, isAbsolute, join, posix, relative, sep} from "node:path";
import {readText} from "./flow-file.mjs";
import {page, pageModel, jsonSafeInsideScript} from "./render.mjs";
import {isFile, parseFlow, LARGEST_SCANNED_FILE_BYTES, skillFiles} from "./validate.mjs";

const SKILLFLOW_DIR = join(import.meta.dirname, "..");
const EDITOR = "assets/editor";

export function tree(root, folderInPage, keep = () => true) {
  const out = {}, inside = realpathSync(root) + sep;
  for (const file of skillFiles(root).filter(keep)) {
    let text = "";
    try {
      const path = realpathSync(join(root, file));
      if (!path.startsWith(inside)) continue;
      if (lstatSync(join(root, file)).isSymbolicLink()) { out[`${folderInPage}/${file}`] = ""; continue; }
      if (statSync(path).size <= LARGEST_SCANNED_FILE_BYTES) text = new TextDecoder("utf-8", {fatal: true}).decode(readFileSync(path));
    } catch {}
    out[`${folderInPage}/${file}`] = text;
  }
  return out;
}

export function places(flow, skill) {
  const name = skill ? basename(realpathSync(skill)) : null, inside = skill ? relative(realpathSync(skill), realpathSync(flow)) : "..";
  const within = !inside.startsWith("..") && !isAbsolute(inside);
  return {skill: skill ? `/skill/${name}` : null, flow: within ? `/skill/${name}/${inside.split(sep).join("/")}` : `/flow/${basename(flow)}`};
}

const HELP_NOTICES = [["bgotink-kdl", "PIN.json"], ["bgotink-kdl", "LICENSE.md"], ["codemirror-vim-core", "PIN.json"], ["codemirror-vim-core", "LICENSE"]];
const filesReadFromSkillflow = () => ({
  ...tree(join(SKILLFLOW_DIR, "assets"), "/app/assets", (file) => !file.startsWith("editor/")),
  "/app/SKILL.md": readFileSync(join(SKILLFLOW_DIR, "SKILL.md"), "utf8"),
  "/app/references/example.md": readFileSync(join(SKILLFLOW_DIR, "references", "example.md"), "utf8"),
  ...Object.fromEntries(HELP_NOTICES.map(([dir, name]) => [`/app/scripts/_vendor/${dir}/${name}`, readFileSync(join(SKILLFLOW_DIR, "scripts", "_vendor", dir, name), "utf8")])),
});

export function importMap() {
  const imports = {};
  const add = (file) => {
    const name = `sf/${file}`;
    if (name in imports) return name;
    imports[name] = "";
    const folderInPage = `/app/${posix.dirname(file)}`;
    const source = readFileSync(join(SKILLFLOW_DIR, file), "utf8")
      .replace(/(\b(?:from|import)\s*)(["'])(\.\.?\/[^"']+)\2/g, (all, word, quote, to) => {
        const target = posix.join(posix.dirname(file), to);
        return isFile(join(SKILLFLOW_DIR, target)) ? word + quote + add(target) + quote : all;
      })
      .replaceAll("import.meta.dirname", JSON.stringify(folderInPage));
    imports[name] = "data:text/javascript;base64," + Buffer.from(`${source}\n//# sourceURL=skillflow/${file}`).toString("base64");
    return name;
  };
  add(`${EDITOR}/main.mjs`);
  for (const module of ["fs", "path"]) imports[`node:${module}`] = imports[add(`${EDITOR}/node-${module}.mjs`)];
  return {imports};
}

const EMPTY_FLOW_UNTIL_THE_EDITOR_DRAWS = "skillflow 1.0\n";
const START_OR_SAY_WHY_NOT = `import("sf/assets/editor/main.mjs").catch((error) => {
  document.documentElement.dataset.pageError = String(error && error.stack || error);
  if (!document.querySelector(".app")) window.skillflow.boot(JSON.parse(document.getElementById("flow-model").textContent));
  const note = document.body.appendChild(document.createElement("p"));
  note.setAttribute("role", "alert");
  note.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:99;margin:0;padding:8px 12px;border-radius:8px;background:#c4284a;color:#fff";
  note.textContent = "The editor did not start: " + error.message;
});`;

function editorHead(boot) {
  const own = (file) => readFileSync(join(SKILLFLOW_DIR, file), "utf8");
  const css = own(`${EDITOR}/editor.css`), ui = own(`${EDITOR}/editor.html`);
  if (/<\/(style|template)/i.test(css) || /<\/template|<script/i.test(ui)) throw new Error("editor asset would break its tag");
  return `<template id="sf-editor-ui"><style>${css}</style>${ui}</template><script type="application/json" id="sf-editor">${jsonSafeInsideScript(boot)}</script>` +
    `<script type="importmap">${jsonSafeInsideScript(importMap())}</script>`;
}

export function editorPage(flow, skill) {
  const where = places(flow, skill), name = basename(flow), title = basename(skill ? realpathSync(skill) : dirname(realpathSync(flow)));
  const boot = {...where, server: true, name, title, files: {...filesReadFromSkillflow(), ...(skill ? tree(skill, where.skill) : {}), [where.flow]: readText(flow) ?? ""}};
  const model = {...pageModel(parseFlow(EMPTY_FLOW_UNTIL_THE_EDITOR_DRAWS), EMPTY_FLOW_UNTIL_THE_EDITOR_DRAWS, title, name), edit: true, copy: "edit"};
  return page(model, editorHead(boot), `<script type="module">${START_OR_SAY_WHY_NOT}</script>`);
}

export const sandboxHead = (name, title, text) =>
  editorHead({skill: null, flow: `/flow/${name}`, server: false, name, title, files: {...filesReadFromSkillflow(), [`/flow/${name}`]: text}});
