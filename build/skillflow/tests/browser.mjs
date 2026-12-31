// Chrome for the browser tests: `inChrome(title, cases)` holds the tests of one *.suite.mjs file, `fresh()` starts a new browser, and the constants are scripts for `page.eval`.
// viewer.browser.suite.mjs loads every other *.suite.mjs file; to run one alone: node --test <file>
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {after, before, describe, test as nodeTest} from "node:test";
import {pathToFileURL} from "node:url";
import {skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";
const {startEditor} = await import(skillUrl("scripts/edit.mjs"));
const {main} = await import(skillUrl("scripts/skillflow.mjs"));

const FLOW_THAT_STAYS_WHEN_THE_HELP_EXAMPLE_CHANGES = path.join(import.meta.dirname, "fixtures", "release-notes.fixture");
export const EXAMPLE = fs.readFileSync(FLOW_THAT_STAYS_WHEN_THE_HELP_EXAMPLE_CHANGES, "utf8");
export const HOSTILE = "</script><img src=x onerror=\"window.pwned=1\"> & <b>bold</b>";

function findChrome() {
  if (process.env.CHROME_BIN) return fs.existsSync(process.env.CHROME_BIN) ? process.env.CHROME_BIN : null;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (fs.existsSync(mac)) return mac;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
      if (dir && fs.existsSync(path.join(dir, name))) return path.join(dir, name);
    }
  }
  return null;
}
export const CHROME = findChrome();
export const REQUIRED = (process.env.SKILLFLOW_BROWSER ?? (process.env.CI ? "required" : "optional")) === "required";
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const [SHARD, SHARDS] = globalThis.skillflowShard ?? [0, 1];
const FAIL_A_RUN_THAT_HANGS_MS = 15 * 60 * 1000;
export let unavailable = null, chrome;
export const tmp = tmpDir("skillflow-browser-");
let order = 0;
export const test = (...args) => { if (order++ % SHARDS === SHARD) nodeTest(...args); };
export const fresh = async () => { await chrome?.close(); chrome = await launch({retryASlowStart: true}); return chrome; };

export function inChrome(title, cases) {
  describe(title, {skip: CHROME || REQUIRED ? false : "no Chrome: set CHROME_BIN to run the browser tests", timeout: FAIL_A_RUN_THAT_HANGS_MS}, () => {
    before(async () => {
      try { chrome = await launch({retryASlowStart: REQUIRED}); } catch (error) {
        if (REQUIRED) throw error;
        unavailable = `Chrome could not start: ${error.message}`;
      }
    });
    after(() => chrome?.close());
    after(killAll);
    cases();
  });
}

async function launch({retryASlowStart}) {
  try { return await launchOnce(); } catch (error) { if (!retryASlowStart) throw error; return launchOnce(); }
}

const chromesThatKeepThisProcessAlive = new Set();
const killAll = () => { for (const child of chromesThatKeepThisProcessAlive) child.kill("SIGKILL"); chromesThatKeepThisProcessAlive.clear(); };

const DEFAULT_WINDOW_OF_HEADLESS_CHROME_ON_MACOS_ALSO_ON_LINUX = {width: 756, height: 469};
export const MODIFIER = {Alt: 1, Ctrl: 2, Meta: 4, Shift: 8};
async function launchOnce() {
  const MOUSE_FOR_THE_HOVER_PREVIEW_ALSO_ON_LINUX_CI = "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4";
  const textIfWrittenYet = (path) => { try { return fs.readFileSync(path, "utf8"); } catch { return ""; } };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "skillflow-chrome-"));
  const child = spawn(CHROME, ["--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run", "--no-default-browser-check",
    MOUSE_FOR_THE_HOVER_PREVIEW_ALSO_ON_LINUX_CI,
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], {stdio: "ignore"});
  chromesThatKeepThisProcessAlive.add(child);
  const exited = new Promise((done) => child.once("exit", () => { chromesThatKeepThisProcessAlive.delete(child); done(); }));
  const leaveNoProcessOfAFailedStart = async () => { child.kill("SIGKILL"); await exited; };
  let ws;
  try {
    let portAndBrowserPath = null;
    for (let i = 0; i < 300 && !portAndBrowserPath; i++) {
      portAndBrowserPath = /^(\d+)\n(\/devtools\/browser\/\S+)/.exec(textIfWrittenYet(path.join(profile, "DevToolsActivePort")));
      if (!portAndBrowserPath) await sleep(100);
    }
    if (!portAndBrowserPath) throw new Error("Chrome did not open its DevTools port in 30 s");
    ws = new WebSocket(`ws://127.0.0.1:${portAndBrowserPath[1]}${portAndBrowserPath[2]}`);
    await new Promise((done, fail) => { ws.onopen = done; ws.onerror = () => fail(new Error("cannot connect to Chrome")); });
  } catch (error) {
    await leaveNoProcessOfAFailedStart();
    fs.rmSync(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
    throw error;
  }
  let id = 0;
  const pending = new Map(), dialogs = [];
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    const call = ++id, failInsteadOfStalling = setTimeout(() => { pending.delete(call); fail(new Error(`${method}: no answer from Chrome in 60 s`)); }, 60000);
    pending.set(call, {done: (value) => { clearTimeout(failInsteadOfStalling); done(value); }, fail: (error) => { clearTimeout(failInsteadOfStalling); fail(error); }});
    ws.send(JSON.stringify({id: call, method, params, sessionId}));
  });
  const failEveryOpenCallOfACrashedChrome = () => { for (const {fail} of pending.values()) fail(new Error("the connection to Chrome closed")); pending.clear(); };
  ws.onclose = failEveryOpenCallOfACrashedChrome;
  const acceptLeaveDialogThatBlocksReload = (dialog, sessionId) => { dialogs.push(dialog); send("Page.handleJavaScriptDialog", {accept: true}, sessionId); };
  ws.onmessage = ({data}) => {
    const m = JSON.parse(data);
    if (m.id && pending.has(m.id)) {
      const {done, fail} = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) fail(new Error(m.error.message)); else done(m.result);
    } else if (m.method === "Page.javascriptDialogOpening") {
      acceptLeaveDialogThatBlocksReload(m.params, m.sessionId);
    } else if (m.method === "Network.requestWillBeSent") urlsAskedForOffline.push(m.params.request.url);
  };
  const urlsAskedForOffline = [];
  async function open(url, usableExpression = "typeof window.skillflow.review === 'function'") {
    const {targetId} = await send("Target.createTarget", {url: "about:blank"});
    const {sessionId} = await send("Target.attachToTarget", {targetId, flatten: true});
    await send("Page.enable", {}, sessionId);
    await send("Emulation.setDeviceMetricsOverride", {...DEFAULT_WINDOW_OF_HEADLESS_CHROME_ON_MACOS_ALSO_ON_LINUX, deviceScaleFactor: 1, mobile: false}, sessionId);
    const page = {
      dialogs,
      close: () => send("Target.closeTarget", {targetId}),
      async eval(expression) {
        const r = await send("Runtime.evaluate", {expression, awaitPromise: true, returnByValue: true}, sessionId);
        if (r.exceptionDetails) throw new Error(`page: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
        return r.result.value;
      },
      async until(expression, ms = 10000) {
        let last;
        for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
          try { last = await page.eval(expression); } catch (e) { last = e.message; continue; }
          if (last) return;
        }
        throw new Error(`timed out waiting for ${expression}; last value: ${JSON.stringify(last)}`);
      },
      async go(target) {
        await send("Page.navigate", {url: target}, sessionId);
        await page.until(`document.readyState === 'complete' && ${usableExpression}`);
      },
      async phone(width, height) {
        await send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor: 3, mobile: true}, sessionId);
        await send("Emulation.setTouchEmulationEnabled", {enabled: true}, sessionId);
        await page.reload();
      },
      async size(width, height) {
        await send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor: 1, mobile: false}, sessionId);
        await page.reload();
      },
      async resizeAndKeepWhatThePageBuilt(width, height) {
        await send("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor: 1, mobile: false}, sessionId);
      },
      async media(media) {
        await send("Emulation.setEmulatedMedia", {media}, sessionId);
      },
      async fontSize(px) {
        await send("Page.setFontSizes", {fontSizes: {standard: px}}, sessionId);
        await page.reload();
      },
      async touch(type, points) {
        await send("Input.dispatchTouchEvent", {type, touchPoints: points.map(([x, y], id) => ({x, y, id}))}, sessionId);
      },
      async mouse(type, x, y) {
        await send("Input.dispatchMouseEvent", {type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1}, sessionId);
      },
      async key(key, code, windowsKeyCodeForDefaultActions) {
        for (const type of ["rawKeyDown", "keyUp"]) await send("Input.dispatchKeyEvent", {type, key, code, windowsVirtualKeyCode: windowsKeyCodeForDefaultActions}, sessionId);
      },
      async command(name, modifiers = 0) {
        await send("Input.dispatchKeyEvent", {type: "rawKeyDown", commands: [name], modifiers}, sessionId);
      },
      async press(key, modifiers = 0, codeOnALayoutWithoutLatinLetters) {
        const named = {Escape: [27], Enter: [13, "\r"], Tab: [9], Backspace: [8], Delete: [46], ArrowDown: [40], ArrowLeft: [37]}[key];
        if (/^[A-Z]$/.test(key)) modifiers |= MODIFIER.Shift;
        const textTypedWhenThePageDoesNotTakeTheKey = named ? named[1] : modifiers & (MODIFIER.Alt | MODIFIER.Ctrl | MODIFIER.Meta) ? undefined : key;
        const code = codeOnALayoutWithoutLatinLetters ?? (named ? key : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : undefined);
        const windowsVirtualKeyCode = named ? named[0] : /^[a-z\d]$/i.test(key) ? key.toUpperCase().charCodeAt(0) : undefined;
        await send("Input.dispatchKeyEvent", {type: textTypedWhenThePageDoesNotTakeTheKey ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode, modifiers, text: textTypedWhenThePageDoesNotTakeTheKey, unmodifiedText: textTypedWhenThePageDoesNotTakeTheKey}, sessionId);
        await send("Input.dispatchKeyEvent", {type: "keyUp", key, code, windowsVirtualKeyCode, modifiers}, sessionId);
      },
      ime: (text) => send("Input.insertText", {text}, sessionId),
      async offline() {
        await send("Network.enable", {}, sessionId);
        await send("Network.emulateNetworkConditions", {offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1}, sessionId);
        urlsAskedForOffline.length = 0;
      },
      requests: () => [...urlsAskedForOffline],
      async charWithBeforeinputAndInput(text) {
        for (const event of [{type: "rawKeyDown", key: text}, {type: "char", text}, {type: "keyUp", key: text}]) await send("Input.dispatchKeyEvent", event, sessionId);
      },
      async pdf() {
        const {data} = await send("Page.printToPDF", {preferCSSPageSize: true, printBackground: true}, sessionId);
        return Buffer.from(data, "base64");
      },
      async reload() {
        await page.eval("window.__old = true");
        await send("Page.reload", {}, sessionId);
        await page.until(`!window.__old && document.readyState === 'complete' && ${usableExpression}`);
      },
    };
    await page.go(url);
    return page;
  }
  return {open, async close() {
    const askToQuitSoThatNoHelperProcessStillWritesIntoTheProfile = () => send("Browser.close").catch(() => {});
    await Promise.race([askToQuitSoThatNoHelperProcessStillWritesIntoTheProfile(), sleep(3000)]);
    if (await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]) === false) { child.kill("SIGKILL"); await exited; }
    ws.close();
    fs.rmSync(profile, {recursive: true, force: true, maxRetries: 10, retryDelay: 200});
  }};
}

export function render(dir, flow, name = "demo", page = `${name}.html`) {
  const skill = path.join(dir, name);
  fs.mkdirSync(path.join(skill, "scripts"), {recursive: true});
  fs.writeFileSync(path.join(skill, "SKILL.md"), "# demo\n");
  fs.writeFileSync(path.join(skill, "scripts", "collect.sh"), "");
  fs.writeFileSync(path.join(skill, "flow.kdl"), flow);
  const out = path.join(dir, page);
  const log = console.log;
  console.log = () => {};
  try { assert.equal(main(["render", path.join(skill, "flow.kdl"), "-o", out]), 0); } finally { console.log = log; }
  return out;
}
export const url = (file) => pathToFileURL(file).href;
export const lineOf = (text, fragment) => text.split("\n").findIndex((line) => line.includes(fragment)) + 1;
export const block = (html) => /id="sf-comments">([\s\S]*?)<\/script>/.exec(html)[1];
export const withBlock = (html, json) => html.replace(/(id="sf-comments">)[\s\S]*?(<\/script>)/, (_, a, b) => a + json.replace(/</g, "\\u003c") + b);

export const SELECT = (from, to) => `(() => { document.getElementById('vt-source').click();
  const sn = (l) => document.querySelector('.sl[data-line="' + l + '"] .sn');
  sn(${from}).click(); sn(${to}).dispatchEvent(new MouseEvent('click', {bubbles: true, shiftKey: true}));
  return document.querySelector('.pickbar > label').textContent + '|' + (document.activeElement.tagName === 'TEXTAREA'); })()`;
export const COMMENT_LINES = (words, tag) => `(() => {
  const bar = document.querySelector('.pickbar');
  bar.querySelector('textarea').value = ${JSON.stringify(words)};
  ${tag ? `[...bar.querySelectorAll('.ichip')].find((c) => c.textContent === ${JSON.stringify(tag)}).click();` : ""}
  [...bar.querySelectorAll('.btn')].find((b) => b.textContent === 'Add comment').click(); return true; })()`;
export const COMMENT_NODE = (name, words) => `(() => { document.getElementById('vt-graph').click();
  const card = [...document.querySelectorAll('.node')].find((n) => n.querySelector('.nm') && n.querySelector('.nm').textContent === ${JSON.stringify(name)});
  card.click();
  const box = [...document.querySelectorAll('.panel .composer')].pop();
  box.querySelector('textarea').value = ${JSON.stringify(words)};
  [...box.querySelectorAll('.btn')].find((b) => b.textContent === 'Add comment').click(); return true; })()`;
export const STATUS = "document.querySelector('.sstat .full').textContent";
export const ROUTE_FLOW = "skillflow 1.0\n\ncontext {\n    invariant \"The report is never sent before the user approves it.\"\n}\n\ndecide mode \"Help or build?\" by=llm {\n    when help {\n        end \"help answered\"\n    }\n}\nstep check-tools by=code\nphase gather \"Collect the facts.\" {\n    step read-files by=llm {\n        output facts\n    }\n    gate approve-facts \"Are the facts right?\"\n}\nphase write \"Write the report.\" {\n    step draft by=llm {\n        input facts\n        output report\n    }\n    step lint by=code\n}\nstep deliver by=llm\n";

export const DRAWN = "Number(document.documentElement.dataset.renders) >= 1";
export async function editor(name) {
  const skill = path.join(tmp, name), flow = path.join(skill, "flow.kdl");
  fs.mkdirSync(path.join(skill, "scripts"), {recursive: true});
  fs.writeFileSync(path.join(skill, "SKILL.md"), "# demo\n");
  fs.writeFileSync(path.join(skill, "scripts", "collect.sh"), "");
  fs.writeFileSync(flow, EXAMPLE);
  return {skill, flow, ...(await startEditor(flow, skill))};
}
export const saveAsAnotherEditor = (flow, text) => { fs.writeFileSync(flow + ".swap", text); fs.renameSync(flow + ".swap", flow); };
export const TYPE = (text) => `(() => { const area = document.getElementById('src'); area.focus(); area.value = ${JSON.stringify(text)}; area.dispatchEvent(new Event('input', {bubbles: true})); return true; })()`;
export const TEXT = "document.getElementById('src').value";
export const EDITOR = `(() => { const root = document.documentElement, id = (name) => document.getElementById(name);
  return { status: root.dataset.status, renders: Number(root.dataset.renders), marks: [Number(root.dataset.added), Number(root.dataset.changed)], dirty: root.hasAttribute('data-dirty'), outside: root.hasAttribute('data-outside'),
    title: document.title, main: id('st-main').textContent, file: id('st-file').textContent, banner: id('sf-stale') ? id('sf-stale').textContent : null, count: id('sf-live') ? id('sf-live').textContent : null,
    problems: [...id('problems').querySelectorAll('[data-index]')].map((b) => b.textContent), nodes: document.querySelectorAll('.canvas .node').length, focus: document.activeElement.id, view: [(document.querySelector('.vtab[aria-selected=true]')?.id.slice(3) ?? (document.getElementById('vt-layout').classList.contains('on') ? 'layout' : '')), document.querySelector('main').dataset.split || '', root.querySelector('.vsource').classList.contains('editing') ? 'edit' : 'read'].join(' '), error: root.dataset.pageError ?? null }; })()`;
export const CLICK = (id) => `(document.getElementById(${JSON.stringify(id)}).click(), true)`;
export const PICK = (name) => `(document.getElementById('vt-layout').click(), [...document.querySelectorAll('#sf-layout .th')].find((b) => b.textContent === ${JSON.stringify(name)}).click(), true)`;
const VIM_KEYS = {"<Esc>": ["Escape"], "<CR>": ["Enter"], "<Tab>": ["Tab"], "<BS>": ["Backspace"], "<Del>": ["Delete"], "<C-r>": ["r", 2], "<C-v>": ["v", 2], "<C-[>": ["[", 2], "<C-c>": ["c", 2], "<Left>": ["ArrowLeft"]};
export const vim = async (page, keys) => { for (const [token] of keys.matchAll(/<[^>]+>|./gsu)) { const [key, modifiers = 0] = VIM_KEYS[token] ?? [token]; await page.press(key, modifiers); } };
export const VIM_ON = "(() => { const box = document.getElementById('vim'); if (!box.checked) box.click(); document.getElementById('src').focus(); return document.getElementById('vim-st').textContent; })()";
export const VIM_OFF = "(() => { const box = document.getElementById('vim'); if (box.checked) box.click(); return true; })()";
export const MODE = "document.getElementById('vim-st').textContent";
export const SET = (text, at) => `(() => { const a = document.getElementById('src'); a.focus(); a.value = ${JSON.stringify(text)}; a.dispatchEvent(new Event('input', {bubbles: true})); a.setSelectionRange(${at}, ${at}); return true; })()`;
export const SUGGESTIONS_AS_YOU_TYPE = (on) => `(document.getElementById('auto').checked = ${on}, true)`;
export const ESCAPE_GOES_TO_VIM = SUGGESTIONS_AS_YOU_TYPE(false);
export const CURSOR = "document.getElementById('src').selectionStart";
export const VT = 'alpha beta gamma\n  delta "quoted text" end\nlast line';
export async function vimEditor(name) {
  const opened = await editor(name), page = await (await fresh()).open(opened.url, DRAWN);
  await page.size(1440, 900);
  await page.eval(ESCAPE_GOES_TO_VIM);
  assert.equal(await page.eval(VIM_ON), "NORMAL");
  return {...opened, page};
}
export async function vimCases(t, page, cases) {
  for (const [name, at, keys, want, text = VT] of cases) {
    await t.test(`${name}: ${keys}`, async () => {
      await vim(page, "<Esc><Esc>");
      await page.eval(SET(text, at));
      await vim(page, keys);
      assert.equal(await page.eval(typeof want === "number" ? CURSOR : TEXT), want);
      assert.equal(await page.eval(MODE), "NORMAL");
    });
  }
}
