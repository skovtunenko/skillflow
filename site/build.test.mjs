import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync} from "node:fs";
import {createServer} from "node:http";
import {join} from "node:path";
import {after, test} from "node:test";
import {pathToFileURL} from "node:url";

const inTheLayoutOfThisRepository = (...paths) => paths.map((path) => join(import.meta.dirname, path)).find((path) => existsSync(path));
const TESTS = inTheLayoutOfThisRepository("../build/skillflow/tests", "../../../build/productivity/skillflow/tests");
const TASK = inTheLayoutOfThisRepository("../.mise/tasks/site.sh", "../public/tasks/site.sh"), RUNTIME = inTheLayoutOfThisRepository("../.mise/js.sh", "../../../shared/js.sh");
const chromeTests = await import(pathToFileURL(join(TESTS, "browser.mjs")).href);
const {ROOT, SKILL} = await import(pathToFileURL(join(TESTS, "skill-path.mjs")).href);

const work = join(chromeTests.tmp, "site"), out = join(work, "_site"), stalePage = join(out, "stale.html");
mkdirSync(join(work, "skills"), {recursive: true});
mkdirSync(out);
mkdirSync(join(work, ".mise"));
symlinkSync(RUNTIME, join(work, ".mise", "js.sh"));
writeFileSync(stalePage, "an older build");
symlinkSync(import.meta.dirname, join(work, "site"));
symlinkSync(SKILL, join(work, "skills", "skillflow"));
symlinkSync(join(ROOT, "LICENSE"), join(work, "LICENSE"));
const built = spawnSync("bash", [TASK], {cwd: work, encoding: "utf8"});
assert.equal(built.status, 0, built.stderr);

const server = createServer((request, response) => {
  const path = join(out, new URL(request.url, "http://site").pathname, "index.html");
  response.writeHead(existsSync(path) ? 200 : 404, {"content-type": "text/html"}).end(existsSync(path) ? readFileSync(path) : "");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
after(() => { server.close(); server.closeAllConnections(); });
const HOME = `http://127.0.0.1:${server.address().port}/`;

test("the site task removes the pages of an older build", () => assert.equal(existsSync(stalePage), false));

const FRAME = (attributes) => `const frame = Object.assign(document.createElement("iframe"), ${JSON.stringify(attributes)});
  frame.style.cssText = "width:1200px;height:900px";
  const loaded = new Promise((done) => { frame.onload = done; });`;

chromeTests.inChrome("the website", () => {
  const inPage = (name, address, run) => test(name, async (t) => {
    if (chromeTests.unavailable) return t.skip(chromeTests.unavailable);
    const page = await chromeTests.chrome.open(address, "true");
    try { await run(page); } finally { await page.close(); }
  });

  inPage("the strip above the header names four works, links them, marks this one, and fits each window", HOME, async (page) => {
    assert.deepEqual(await page.eval(`[...document.querySelectorAll(".works a")].map((it) => [it.querySelector("span").textContent, it.href, it.ariaCurrent])`), [
      ["Fieldcraft", "https://skovtunenko.github.io/fieldcraft/", null], ["SkillFlow", "https://skovtunenko.github.io/skillflow/", "page"], ["D2 Workbench", "https://skovtunenko.github.io/d2-workbench/", null],
      ["Unbox Concepts", "https://skovtunenko.github.io/unbox-concepts/", null]]);
    for (const font of ["", "Verdana, DejaVu Sans"]) for (const width of [320, 360, 390, 481, 721, 961, 1081, 1280]) {
      await page.eval(`document.querySelector(".works").style.fontFamily = ${JSON.stringify(font)}`);
      await page.resizeAndKeepWhatThePageBuilt(width, 800);
      assert.ok(await page.eval(`(() => { const strip = document.querySelector(".works"), box = strip.getBoundingClientRect(); return box.top === 0 && box.bottom <= document.querySelector(".top").getBoundingClientRect().top && strip.scrollWidth <= strip.clientWidth && [...strip.children].every((it) => it.scrollWidth <= it.clientWidth); })()`), `${width} px ${font}`);
    }
  });

  inPage("each node of a graph names its executor and step as two words, and has its line in the same example", HOME, async (page) => {
    const nodes = await page.eval(`[...document.querySelectorAll("button[data-node]")].map((node) => ({name: node.dataset.node, by: node.dataset.by, text: node.textContent,
      paired: [...node.closest("[data-pair]")?.querySelectorAll(".ln[data-node]") ?? []].some((line) => line.dataset.node === node.dataset.node)}))`);
    assert.ok(nodes.length > 20, `${nodes.length} nodes`);
    assert.deepEqual(nodes.filter((node) => !node.paired), [], "a node without its line");
    assert.deepEqual(nodes.filter((node) => !`${node.text} `.startsWith(`${node.by ?? "phase"} ${node.name} `)), [], "words that run together");
  });

  inPage("a tutorial step marks its new lines, and a block that it only wraps is not new", HOME, async (page) => {
    const steps = await page.eval(`[...document.querySelectorAll(".tpn")].map((step) => [...step.querySelectorAll(".ln")].map((line) => ({text: line.textContent.trim(), marked: line.classList.contains("add")})))`);
    for (const [i, step] of steps.entries()) {
      const before = (steps[i - 1] ?? []).map((line) => line.text), hasWords = ({text}) => /\w/.test(text);
      assert.deepEqual(step.filter(hasWords).filter((line) => line.marked), step.filter(hasWords).filter((line) => !before.includes(line.text)), `step ${i + 1}`);
    }
  });

  inPage("on a wide screen, each lead starts level with its title and the two lanes of Modes end level", HOME, async (page) => {
    await page.resizeAndKeepWhatThePageBuilt(1440, 900);
    const {leads, lanes, belowTheTerminal} = await page.eval(`(() => { const box = (el) => el.getBoundingClientRect(), lanes = [...document.querySelectorAll(".way")].map((lane) => box(lane).bottom);
      return {lanes, belowTheTerminal: lanes[1] - box(document.querySelector(".term")).bottom, leads: [...document.querySelectorAll(".sh > .lead")].map((lead) => { const title = lead.parentElement.querySelector("h2");
        return {beside: box(lead).left >= box(title).right, lower: Math.round(box(lead).top - box(title).top)}; })}; })()`);
    assert.ok(leads.length > 5 && leads.every((lead) => lead.beside), "a lead is not beside its title");
    assert.deepEqual([...new Set(leads.map((lead) => lead.lower))], [0], "a longer lead starts at another height");
    assert.equal(lanes[0], lanes[1], "the lanes end at different heights");
    assert.ok(belowTheTerminal < 30, `${belowTheTerminal} px under the output of lint`);
  });

  inPage("the top bar holds all its links in one row at every width of a desktop, beside a classic scrollbar too", HOME, async (page) => {
    const PX_OF_A_CLASSIC_SCROLLBAR = 17, cut = [], widthsWithSectionList = [];
    await page.eval(`document.documentElement.style.paddingRight = ${PX_OF_A_CLASSIC_SCROLLBAR} - (innerWidth - document.documentElement.clientWidth) + "px"`);
    for (let width = 1024; width <= 1440; width += 8) for (const at of [width, width + 7]) {
      await page.resizeAndKeepWhatThePageBuilt(at, 900);
      const {past, rows, list} = await page.eval(`(() => { const bar = document.querySelector(".bar"), box = bar.getBoundingClientRect(), shown = [...bar.querySelectorAll("a, button")].filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect());
        return {past: Math.round(Math.max(...shown.map((el) => el.right)) - box.right + parseFloat(getComputedStyle(bar).paddingRight)), rows: Math.max(...shown.map((el) => el.height)), list: document.querySelector(".toc").checkVisibility()}; })()`);
      if (past > 0 || rows > 40) cut.push(`${at} px: ${past} px past the edge, a link ${rows} px high`);
      if (list) widthsWithSectionList.push(at);
    }
    assert.deepEqual(cut, []);
    assert.equal(widthsWithSectionList[0], 1200, "the section list starts at another width");
  });

  inPage("the install card keeps its height when the tab changes, and the arrow keys go round the tabs", HOME, async (page) => {
    const tabs = await page.eval(`(() => { const tabs = [...document.querySelectorAll(".itabs [role=tab]")], seen = [];
      tabs[0].focus();
      for (const tab of tabs) { const now = document.activeElement; seen.push({tab: tabs.indexOf(now), selected: now.getAttribute("aria-selected"), height: document.querySelector(".iterm").offsetHeight, panels: [...document.querySelectorAll(".iterm .tp")].filter((panel) => panel.checkVisibility({visibilityProperty: true})).map((panel) => panel.id)});
        now.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true})); }
      return {seen, last: tabs.indexOf(document.activeElement)}; })()`);
    assert.deepEqual(tabs.seen.map((at) => [at.tab, at.selected]), tabs.seen.map((_, tab) => [tab, "true"]));
    assert.equal(tabs.last, 0, "ArrowRight on the last tab does not go to the first");
    assert.deepEqual(tabs.seen.filter((at) => at.panels.length !== 1), [], "not one panel shows");
    assert.equal(new Set(tabs.seen.map((at) => at.height)).size, 1, `heights ${tabs.seen.map((at) => at.height)}`);
  });

  inPage("Back and Next stay in place through the tutorial, and a phone shows each title in its step", HOME, async (page) => {
    for (const width of [1440, 390]) {
      await page.resizeAndKeepWhatThePageBuilt(width, 900);
      const steps = await page.eval(`(() => { const nav = document.querySelector(".tnav"), tabs = [...document.querySelectorAll(".st")];
        return tabs.map((tab) => { tab.click(); const step = document.querySelector(".tpn:not([hidden])"), title = step.querySelector("h3");
          return {controls: nav.getBoundingClientRect().top + scrollY, height: step.offsetHeight, named: title.checkVisibility() && title.textContent === tab.querySelector(".stt").textContent, tabWidth: tab.offsetWidth, tabTop: tab.offsetTop}; }); })()`);
      assert.ok(new Set(steps.map((step) => step.height)).size > 1, "the steps have one height, so this case checks nothing");
      assert.equal(new Set(steps.map((step) => step.controls)).size, 1, `the controls move at ${width} px`);
      assert.ok(steps.every((step) => step.named), "a step does not show the title of its tab");
      if (width === 390) assert.ok(steps.every((step) => step.tabWidth < 50 && step.tabTop === steps[0].tabTop), "the rail of a phone is not one row of numbers");
    }
  });

  inPage("the formula has one plus before each part after the first, and its folder chips stay inside their part", HOME, async (page) => {
    for (const width of [1440, 900, 390, 320]) {
      await page.resizeAndKeepWhatThePageBuilt(width, 900);
      const {parts, pluses, outside} = await page.eval(`(() => { const all = (selector) => [...document.querySelectorAll(selector)], right = (el) => el.getBoundingClientRect().right;
        return {parts: all(".eq-t").length, outside: all(".eq-t .pth").filter((chip) => right(chip) > right(chip.closest(".eq-t"))).map((chip) => chip.textContent),
          pluses: all(".eq .op").filter((op) => op.textContent === "+" && op.checkVisibility()).length + all(".eq-t > .w").filter((word) => getComputedStyle(word, "::before").content.includes("+")).length}; })()`);
      assert.equal(pluses, parts - 1, `pluses at ${width} px`);
      assert.deepEqual(outside, [], `chips past their part at ${width} px`);
    }
  });

  inPage("without script, every install command and every tutorial step shows", HOME, async (page) => {
    const {commands, steps, buttonsThatNeedScript} = await page.eval(`(async () => { ${FRAME({src: "/"})} frame.sandbox = "allow-same-origin"; document.body.append(frame); await loaded;
      const count = (selector) => { const all = [...frame.contentDocument.querySelectorAll(selector)]; return {all: all.length, shown: all.filter((el) => el.checkVisibility({visibilityProperty: true})).length}; };
      return {commands: count(".iterm .tp"), steps: count(".tpn"), buttonsThatNeedScript: count(".tnav, .theme").shown}; })()`);
    for (const {all, shown} of [commands, steps]) assert.ok(all > 1 && shown === all, `${shown} of ${all} show`);
    assert.equal(buttonsThatNeedScript, 0);
  });

  inPage("with storage off, the page has no error, follows the system, and keeps a chosen theme while it is open", HOME, async (page) => {
    const seen = await page.eval(`(async () => { const html = await (await fetch("/")).text(); ${FRAME({})} frame.sandbox = "allow-scripts";
      const answer = new Promise((done) => addEventListener("message", (event) => done(event.data), {once: true}));
      const report = () => { const dark = document.querySelector("[data-theme-set=dark]"), root = document.documentElement, first = root.dataset.theme ?? "system"; dark.click(); setTimeout(() => parent.postMessage({errors, first, chosen: root.dataset.theme, pressed: dark.getAttribute("aria-pressed")}, "*")); };
      frame.srcdoc = html.replace("<head>", "<head><script>const errors = []; addEventListener('error', (event) => errors.push(event.message));</" + "script>").replace("</body>", "<script>(" + report + ")()</" + "script></body>");
      document.body.append(frame); return answer; })()`);
    assert.deepEqual(seen, {errors: [], first: "system", chosen: "dark", pressed: "true"});
  });

  inPage("a chosen theme beats the system, applies before the body exists, and reaches the flow page", HOME, async (page) => {
    const seen = await page.eval(`(async () => { const html = await (await fetch("/")).text(), LIGHT_SYSTEM = "color-scheme:light", DARK_SYSTEM = "color-scheme:dark", seen = {};
      const look = async (key, style, attributes, choose) => { const frame = Object.assign(document.createElement("iframe"), attributes); frame.style.cssText = style; const loaded = new Promise((done) => { frame.onload = done; }); document.body.append(frame); await loaded;
        const root = frame.contentDocument.documentElement; choose?.(root); seen[key] = [root.dataset.theme ?? "system", frame.contentWindow.getComputedStyle(root).getPropertyValue("--bg").trim()]; frame.remove(); };
      await look("lightSystem", LIGHT_SYSTEM, {src: "/"}); await look("darkSystem", DARK_SYSTEM, {src: "/"});
      await look("lightChosen", DARK_SYSTEM, {src: "/"}, (root) => { root.dataset.theme = "light"; }); await look("darkChosen", LIGHT_SYSTEM, {src: "/"}, (root) => { root.dataset.theme = "dark"; });
      document.querySelector("[data-theme-set=dark]").click();
      await look("headOnly", LIGHT_SYSTEM, {srcdoc: html.slice(0, html.indexOf("<body>"))}); await look("flowPage", LIGHT_SYSTEM, {src: "/flow/"});
      return seen; })()`);
    const [, light] = seen.lightSystem, [, dark] = seen.darkSystem;
    assert.notEqual(light, dark, "this Chrome shows no dark system");
    assert.deepEqual(seen, {lightSystem: ["system", light], darkSystem: ["system", dark], lightChosen: ["light", light], darkChosen: ["dark", dark], headOnly: ["dark", dark], flowPage: ["dark", dark]});
  });

  const LINK_TO_BEST_PRACTICES = `document.querySelector(".tdone [data-help=h-best]")`, FRAME_WINDOW = `document.querySelector(".pg iframe").contentWindow`;
  inPage("a link to Help opens its section in the loaded playground of the page", HOME, async (page) => {
    await page.eval(`document.querySelector(".pg").scrollIntoView()`);
    const VIEWER_HAS_LOADED = `typeof ${FRAME_WINDOW}.skillflow?.review === "function"`;
    await page.until(VIEWER_HAS_LOADED);
    await page.eval(`${FRAME_WINDOW}.notReloaded = true; ${LINK_TO_BEST_PRACTICES}.click()`);
    await page.until(`${FRAME_WINDOW}.document.getElementById("h-best")?.checkVisibility()`);
    assert.deepEqual(await page.eval(`[location.pathname, ${FRAME_WINDOW}.location.hash, ${FRAME_WINDOW}.notReloaded]`), ["/", "#h-best", true]);
  });

  inPage("on a page opened from disk, a link to Help still gives the playground its address", pathToFileURL(join(out, "index.html")).href, async (page) => {
    const address = await page.eval(`(async () => { const frame = document.querySelector(".pg iframe"); frame.loading = "eager"; const loaded = new Promise((done) => { frame.onload = done; }); frame.src = "play/index.html"; await loaded;
      try { frame.contentWindow.location.pathname; return "the page can read its frame"; } catch {}
      ${LINK_TO_BEST_PRACTICES}.click(); return frame.getAttribute("src"); })()`);
    assert.equal(address, "play/#h-best");
  });
});
