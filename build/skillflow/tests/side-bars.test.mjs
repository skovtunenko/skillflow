// No box of the page or the editor has a bar of colour at its side: a state is a background or a frame, a kind is an icon and a label.
import assert from "node:assert/strict";
import path from "node:path";
import {test} from "node:test";
import {barsBelow, sideBars} from "./side-bars.mjs";
import {SKILL} from "./skill-path.mjs";

test("the page and the editor have no bar of colour at a side", () => assert.deepEqual(barsBelow(path.join(SKILL, "assets")), []));

test("a bar is found, however the CSS draws it", () => {
  for (const css of ["border-left:3px solid red", "border-inline-start: 2px solid var(--a)", "border-right-width:4px", "border-left:medium solid red", "box-shadow:0 0 1px red,inset 3px 0 0 var(--a)", "box-shadow:inset -2px 0 0 red", "box-shadow:3px 0 0 0 red inset", "box-shadow:-11px 0 0 -8px red",
    'content:"";position:absolute;left:0;top:7px;bottom:7px;width:3px;background:red', "position:absolute;inset:0 auto 0 0;width:4px;background:red", "background:linear-gradient(90deg,color-mix(in srgb,var(--a) 16%,transparent) 3px,transparent 0)"]) {
    assert.equal(sideBars(`.a{${css}}`).length, 1, css);
    assert.equal(sideBars(`@media (min-width:9px){.b{color:red}.a{${css}}}`).length, 1, `${css} inside @media`);
  }
});

test("a divider, a frame, an edge of a graph and a grid are no bars", () => {
  for (const css of ["border-left:1px solid red", "border-left:1.5px solid var(--edge)", "border-right:0", "border:2px solid red", "border-width:0 2px 2px 0", "border-top:3px solid red", "box-shadow:1px 0 0 red", "box-shadow:-14px 0 0 var(--line-ground)", "position:absolute;left:0;width:5px;height:5px;background:red", "box-shadow:inset 0 0 0 2px red", "box-shadow:inset 0 2px 0 red",
    "position:absolute;left:13px;top:14px;width:2px;background:red", "background-image:linear-gradient(90deg,var(--g) 1px,transparent 2px)", "mask-image:linear-gradient(to right,#000 72px,transparent)"]) assert.deepEqual(sideBars(`.a{${css}}`), [], css);
});
