// `edit`: a local server for one flow. It serves the editor page, saves the flow file, and tells the page when files change.
// It reads only the flow file, its skill folder, and SkillFlow's own folder, and it writes only the flow file.
import {spawn} from "node:child_process";
import {randomBytes} from "node:crypto";
import {realpathSync, watch} from "node:fs";
import {createServer} from "node:http";
import {dirname} from "node:path";
import {InvalidKdlError} from "./_vendor/bgotink-kdl/index.js";
import {resolveTarget} from "./ctl.mjs";
import {editorPage, places, tree} from "./edit-page.mjs";
import {readText, real, saveFlow} from "./flow-file.mjs";
import {load, LARGEST_SCANNED_FILE_BYTES, reason} from "./validate.mjs";

// a save sends the loaded text and the new text, each at most a flow file's size, as JSON
const BODY_LIMIT = 4 * LARGEST_SCANNED_FILE_BYTES;

const MS_UNTIL_AN_EDITOR_ENDS_ITS_WRITE = 60;

async function bodyOf(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw Object.assign(new Error("the text is too large"), {status: 413});
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function reply(response, status, type, body) {
  response.writeHead(status, {"content-type": type, "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff"});
  response.end(body);
}

export function startEditor(flow, skill) {
  const tokenPath = `/${randomBytes(16).toString("hex")}/`, clients = new Set(), where = places(flow, skill);
  const skillFilesWithoutFlow = () => (skill ? tree(skill, where.skill, (file) => `${where.skill}/${file}` !== where.flow) : {});
  const sent = {flow: readText(flow), files: JSON.stringify(skillFilesWithoutFlow()), timer: null, poll: null};
  const sendToEveryPage = (event, data) => { for (const client of clients) client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };

  // shortcut: every change reads the whole skill folder again; fine for a skill's few hundred small files, compare by mtime when a folder is slow
  function look() {
    try {
      const text = readText(flow), files = skillFilesWithoutFlow(), json = JSON.stringify(files);
      if (text !== sent.flow) { sent.flow = text; sendToEveryPage("flow", {text}); }
      if (json !== sent.files) { sent.files = json; sendToEveryPage("files", {files}); }
    } catch { /* a file in the middle of a write: the next change event looks again */ }
  }
  // the folder, not the file: a rename over the flow file gives it a new inode, and a watch on the old one goes silent
  const folders = [[dirname(real(flow)), false], ...(skill ? [[realpathSync(skill), true]] : [])];
  const watchers = folders.map(([folder, recursive]) => watch(folder, {recursive}, () => {
    clearTimeout(sent.timer);
    sent.timer = setTimeout(look, MS_UNTIL_AN_EDITOR_ENDS_ITS_WRITE);
    // a system that cannot watch (no free watch handles, some network disks): look once a second instead
  }).on("error", () => { sent.poll ??= setInterval(look, 1000); }));

  async function handle(request, response) {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    const route = path.startsWith(tokenPath) ? `${request.method} ${path.slice(tokenPath.length)}` : null;
    if (route === "GET ") return reply(response, 200, "text/html; charset=utf-8", editorPage(flow, skill));
    if (route === "GET events") {
      response.writeHead(200, {"content-type": "text/event-stream", "cache-control": "no-store"});
      // the flow and the skill's files as they are now: they may have changed after the page was sent or while it was cut off;
      // a page ignores a text it already has; `retry: 1000`: a page whose stream is cut connects again after one second
      response.write(`retry: 1000\n\nevent: flow\ndata: ${JSON.stringify({text: readText(flow)})}\n\n`);
      if (skill) response.write(`event: files\ndata: ${JSON.stringify({files: skillFilesWithoutFlow()})}\n\n`);
      clients.add(response);
      request.on("close", () => clients.delete(response));
      return;
    }
    if (route === "PUT flow") {
      const {base, text} = JSON.parse(await bodyOf(request));
      if (typeof text !== "string" || (base !== null && typeof base !== "string")) throw Object.assign(new Error("a save needs {base, text}"), {status: 400});
      const result = saveFlow(flow, base, text);
      if (result.saved) { sent.flow = text; sendToEveryPage("flow", {text}); }
      return reply(response, result.saved ? 200 : 409, "application/json", JSON.stringify(result));
    }
    reply(response, 404, "text/plain; charset=utf-8", "not found\n");
  }

  const server = createServer((request, response) => {
    handle(request, response).catch((error) => {
      const status = error.status ?? (error instanceof SyntaxError ? 400 : 500);
      if (response.headersSent) response.end(); else reply(response, status, "application/json", JSON.stringify({error: status === 500 ? reason(error) : error.message}));
    });
  });
  const unwatch = () => {
    clearTimeout(sent.timer);
    clearInterval(sent.poll);
    for (const watcher of watchers) watcher.close();
  };
  const close = () => new Promise((done) => {
    unwatch();
    server.close(done);
    server.closeAllConnections(); // the event streams stay open until the server ends them
  });
  return new Promise((started, failed) => {
    // a server that cannot listen ends its watchers too: open ones keep the process alive after the error
    server.once("error", (error) => { unwatch(); failed(error); });
    server.listen(0, "127.0.0.1", () => started({url: `http://127.0.0.1:${server.address().port}${tokenPath}`, close}));
  });
}

function openBrowserIfThereIsOne(url) {
  const [command, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  spawn(command, args, {stdio: "ignore", detached: true}).on("error", () => {}).unref();
}

export function runEdit(args) {
  const {flow, skill} = resolveTarget(args.target);
  try { load(flow); } catch (error) {
    const repairableInTheEditor = error instanceof InvalidKdlError;
    if (!repairableInTheEditor) throw error;
  }
  return startEditor(flow, skill).then(({url, close}) => {
    console.log(`editing ${flow}\n  ${url}\n  Save in the page writes ${flow}; Ctrl+C here stops the editor`);
    if (process.stdout.isTTY) openBrowserIfThereIsOne(url);
    return new Promise((stopped) => { for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => close().then(() => stopped(0))); });
  });
}
