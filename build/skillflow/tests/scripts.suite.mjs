import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {CLICK, COMMENT_NODE, DRAWN, editor, EXAMPLE, fresh, inChrome, render, test, tmp, TYPE, unavailable, url} from "./browser.mjs";
import {SKILL, skillUrl} from "./skill-path.mjs";
const {editorPage} = await import(skillUrl("scripts/edit-page.mjs"));

const LOOK_OF_EVERY_ELEMENT = `[...document.querySelectorAll("body *")].filter((one) => one.checkVisibility()).map((one) => { const style = getComputedStyle(one), box = one.getBoundingClientRect();
  return [one.tagName, one.className.baseVal ?? one.className, box.x, box.y, box.width, box.height, ...["display", "color", "backgroundColor", "borderColor", "padding", "margin", "font", "userSelect"].map((name) => style[name])].join(" "); })`;
const ANIMATIONS_AT_THEIR_END = "(document.getAnimations().forEach((one) => { try { one.finish(); } catch { one.cancel(); } }), true)";
const TWO_FRAMES = "new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))";
const SLOTS = "Object.keys(localStorage).filter((key) => key.startsWith('skillflow-comments:'))";

inChrome("the pages that the scripts build", () => {
  test("a rendered page in Read mode looks as it does without the editor's style, and the page that it saves holds the whole editor", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const file = render(tmp, EXAMPLE, "sc-read"), html = fs.readFileSync(file, "utf8"), bare = file.replace(".html", "-bare.html");
    fs.writeFileSync(bare, html.replace(fs.readFileSync(path.join(SKILL, "assets/editor/editor.css"), "utf8"), ""));
    assert.ok(fs.statSync(bare).size < html.length - 1000);
    const page = await (await fresh()).open(url(bare)), looks = async () => {
      const seen = [];
      for (const view of ["vt-graph", "vt-source"]) { await page.eval(CLICK(view)); await page.eval(TWO_FRAMES); await page.eval(ANIMATIONS_AT_THEIR_END); seen.push(await page.eval(LOOK_OF_EVERY_ELEMENT)); }
      return seen;
    };
    const plain = await looks();
    await page.go(url(file));
    const withEditor = await looks();
    assert.ok(plain.every((view) => view.length > 50));
    assert.deepEqual(withEditor, plain);
    const saved = await page.eval("window.skillflow.saved()");
    for (const part of ['<template id="sf-editor-ui">', 'id="sf-editor">', '<script type="importmap">']) assert.ok(saved.includes(part), part);
  });

  test("an edit page in a browser that cannot start the editor shows the empty flow and says why", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const skill = path.join(tmp, "sc-no-maps"), flow = path.join(skill, "flow.kdl"), file = path.join(tmp, "sc-no-maps.html");
    fs.mkdirSync(skill);
    fs.writeFileSync(path.join(skill, "SKILL.md"), "# demo\n");
    fs.writeFileSync(flow, EXAMPLE);
    const html = editorPage(flow, skill), withoutImportMap = html.replace('<script type="importmap">', '<script type="unknown">');
    assert.notEqual(withoutImportMap, html);
    fs.writeFileSync(file, withoutImportMap);
    const page = await (await fresh()).open(url(file), "document.querySelector('body > [role=alert]') !== null");
    assert.match(await page.eval("document.querySelector('body > [role=alert]').textContent"), /^The editor did not start: .+/);
    assert.deepEqual(await page.eval("[document.querySelectorAll('.app').length, [...document.querySelectorAll('.canvas .nm')].some((name) => name.textContent === 'draft'), document.documentElement.dataset.pageError.length > 0]"), [1, false, true]);
  });

  test("the comments of an edit page stay in one slot of the browser while the text of the flow changes", async (t) => {
    if (unavailable) return t.skip(unavailable);
    const {url: at, flow, close} = await editor("sc-comments");
    try {
      const page = await (await fresh()).open(at, DRAWN), changed = EXAMPLE.replace("the git tag to describe", "the tag");
      await page.eval(COMMENT_NODE("draft", "keep me"));
      const slots = await page.eval(SLOTS);
      assert.deepEqual(slots, ["skillflow-comments:sc-comments/flow.kdl#file:edit"]);
      await page.eval(TYPE(changed));
      await page.until("document.documentElement.hasAttribute('data-dirty')");
      await page.eval(CLICK("save"));
      await page.until("!document.documentElement.hasAttribute('data-dirty')");
      assert.equal(fs.readFileSync(flow, "utf8"), changed);
      await page.reload();
      assert.deepEqual([await page.eval(SLOTS), /keep me/.test(await page.eval("window.skillflow.review()"))], [slots, true]);
    } finally { await close(); }
  });
});
