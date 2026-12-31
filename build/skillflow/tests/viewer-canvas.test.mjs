import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {test} from "node:test";
import vm from "node:vm";
import {SKILL, skillUrl} from "./skill-path.mjs";
import {tmpDir} from "./tmp.mjs";
const {readPrefs} = await import(skillUrl("assets/editor/layout.mjs"));
const {buildModel} = await import(skillUrl("scripts/render.mjs"));
const {load} = await import(skillUrl("scripts/validate.mjs"));

const J = (value) => JSON.parse(JSON.stringify(value));
const tmp = tmpDir("skillflow-viewer-canvas-");
const model = (flow) => { const file = path.join(tmp, "flow.kdl"); fs.writeFileSync(file, `skillflow 1.0\n${flow}`); const {text, doc} = load(file); return buildModel(doc, text, "demo", "flow.kdl", [], null); };
const LABEL = {w: 60, h: 20}, CARD_HEIGHT = 60;

function replaceGlobals(page, values) {
  for (const [name, replacement] of Object.entries(values)) vm.runInContext(`(replacement) => { ${name} = replacement; }`, page)(replacement);
}
function viewer(flow, {carry = null, host = null, window = {}, hash = "", heights = {}, ...globals} = {}) {
  const page = vm.createContext({AbortController, M: model(flow), carry, host, window, location: {hash, pathname: "/flow.html", search: ""}, document: {documentElement: {cloneNode: () => "the page as rendered"}}, ...globals});
  for (const file of ["viewer-lib/text.js", "viewer-lib/comments.js", "viewer-lib/kdl.js", "viewer-lib/geometry.js", "viewer/model.js", "viewer/layout.js", "viewer/scenario.js", "viewer/scenario-ui.js"])
    vm.runInContext(fs.readFileSync(path.join(SKILL, "assets", file), "utf8"), page);
  replaceGlobals(page, {
    measure: (node) => heights[node.name ?? node.text] ?? CARD_HEIGHT,
    measureLabel: (text) => ({el: {textContent: text, dataset: {}}, ...LABEL}),
    measureHead: () => 100,
    phaseDescription: () => null,
  });
  page.draw = () => page.series(page.M.flow.map((node) => page.layoutNode(node)));
  page.idOf = (name) => Object.keys(page.byId).find((id) => id.startsWith("n") && [page.byId[id].name, page.byId[id].text].includes(name));
  page.card = (drawn, name) => drawn.nodes.find(({id}) => id === page.idOf(name));
  page.lit = (drawn) => J(drawn.edges.filter((edge) => page.edgeOn(page.scenarioRun(), {getAttribute: (name) => ({"data-to": edge.to, "data-c": edge.cond?.join(" "), "data-after": edge.after})[name] ?? null})).map(({cond, after}) => [cond ?? [], after ?? null]));
  return page;
}

test("layout: a lane that ends moves only when lanes that go on stand between it and each free side of the phase, and then to the right side first", () => {
  const {endsOut} = viewer("step a by=llm\n");
  const order = (names, sides) => endsOut(names.split(" ").map((name) => ({name, ends: name.startsWith("end")})), sides).map(({name}) => name).join(" ");
  const both = {l: true, r: true}, right = {l: false, r: true}, left = {l: true, r: false}, none = {l: false, r: false}, outsideEveryPhase = null;
  assert.equal(order("end1 go1 end2 go2 end3", both), "end1 go1 go2 end2 end3");
  assert.equal(order("end1 go1 end2 go2 end3", right), "go1 go2 end1 end2 end3");
  assert.equal(order("end1 go1 end2 go2 end3", left), "end1 end2 end3 go1 go2");
  assert.equal(order("end1 go1 end2 go2 end3", none), "end1 go1 end2 go2 end3");
  assert.equal(order("go1 end1 go2", outsideEveryPhase), "go1 end1 go2");
  assert.equal(order("end1 end2", right), "end1 end2");
});

test("layout: a fork with one lane that goes on leaves in that lane, straight and with no join dot; two such lanes meet in one", () => {
  const fork = (second) => { const page = viewer(`decide d "Q?" by=llm {\n when a {\n step a1 by=llm\n }\n when b {\n step b1 by=llm\n ${second}\n }\n}\nstep next by=llm\n`), drawn = page.draw();
    return {joins: drawn.joins.length, leaving: J(drawn.edges.filter(({after}) => after).map(({pts}) => new Set(pts.map(([x]) => x)).size)), nextStartsInTheLane: drawn.edges.find(({to}) => to === page.idOf("next")).pts[0][0] === page.card(drawn, "a1").x + page.card(drawn, "a1").w / 2}; };
  assert.deepEqual(fork('end "stop"'), {joins: 0, leaving: [1], nextStartsInTheLane: true});
  assert.deepEqual(fork(""), {joins: 1, leaving: [2, 2], nextStartsInTheLane: false});
});

test("scenario: an edge is on the run only when the run takes each outcome that the edge lies in, and passes the whole lane that the edge leaves", () => {
  const page = viewer('decide outer "Q?" by=llm {\n when a {\n decide inner "Q?" by=llm {\n when stop {\n end "stop"\n }\n when go {\n step work by=llm\n }\n }\n }\n when b "nothing"\n}\nstep next by=llm\n');
  const [outer, inner] = ["outer", "inner"].map(page.idOf), drawn = page.draw();
  const run = (picks) => { page.state.scn = picks; return page.lit(drawn); };
  const inInner = (edges) => edges.filter(([keys]) => keys.some((key) => key.startsWith(`${inner}=`))).map(([keys]) => keys.join(" "));
  const left = (edges) => edges.map(([, after]) => after).filter(Boolean);
  assert.deepEqual(inInner(run({[outer]: "a", [inner]: "go"})), [`${inner}=go ${outer}=a`, `${inner}=go ${outer}=a`]);
  assert.deepEqual(inInner(run({[outer]: "b", [inner]: "go"})), [], "the run does not take the outer outcome");
  assert.deepEqual(left(run({[outer]: "a", [inner]: "go"})), [`${inner}=go`, `${outer}=a`]);
  assert.deepEqual(left(run({[outer]: "a", [inner]: "stop"})), [], "the run ends inside the outer lane");
});

test("scenario: the outcomes of a branch point have the order in which the graph draws them", () => {
  for (const flow of ['decide d "Q?" by=llm {\n when b {\n step b1 by=llm\n }\n when a "nothing"\n}\n', 'decide d "Q?" by=llm {\n when yes {\n step y by=llm\n }\n}\n', 'gate g "Q?" {\n when rejected {\n end "stop"\n }\n when later {\n step l by=llm\n }\n}\n', 'step s by=code {\n catch "Stop." {\n end "failed"\n }\n}\n']) {
    const page = viewer(`${flow}step next by=llm\n`, {carry: {levelDown: 0, hidden: {}, failPaths: true}}), drawn = page.draw(), [head] = page.M.flow, outcome = ({el}) => el.dataset.o;
    const drawnOrder = drawn.labels.filter(({el}) => el.dataset.o && el.dataset.o !== "revise").sort((a, b) => a.x - b.x || a.y - b.y).map(outcome);
    assert.deepEqual(J(page.outcomesOf(head).filter(({revise}) => !revise).map((each) => each.outcome)), J(drawnOrder), flow);
  }
});

test("scenario: a name in the address that every object has, such as constructor, is no card", () => {
  const page = viewer('decide mode "Q?" by=llm {\n when a "x"\n when b {\n step s by=llm\n }\n}\n', {hash: "#scenario=constructor=a,toString=b,mode=b"});
  assert.equal(page.readScnAddress(), true);
  assert.deepEqual(J(page.state.scn), {[page.idOf("mode")]: "b"});
});

test("scenario: a pick replaces the address in the browser's history, and works in a host that blocks it", () => {
  const written = [];
  const page = viewer("step a by=llm\n", {history: {replaceState: (state, title, address) => { written.push(address); throw new Error("blocked"); }}});
  replaceGlobals(page, {scnAddressRead: true});
  page.state.stack.push({kind: "scenario"});
  assert.doesNotThrow(page.writeScnAddress);
  assert.deepEqual(written, ["#scenario"]);
});

test("layout: an end takes the place outside the phase before the ends farther from that side, and a card outside makes the phase taller", () => {
  const flow = 'phase p {\n decide d "Q?" by=llm {\n when a {\n step go by=llm\n }\n when b {\n end "inner"\n }\n when c {\n end "outer"\n }\n }\n}\nstep next by=llm\n';
  const page = viewer(flow), drawn = page.draw(), [inner, outer, frame] = [page.card(drawn, "inner"), page.card(drawn, "outer"), drawn.groups[0]];
  const right = frame.x + frame.w;
  assert.deepEqual([outer.x - right, inner.x - outer.x - outer.w], [40, page.GAP_BETWEEN_COLUMNS], "the end near the side is beside the phase, the other one a column further");
  const tall = viewer(flow, {heights: {inner: 700}}), high = tall.draw(), below = tall.card(high, "inner");
  assert.equal(high.groups[0].y + high.groups[0].h < below.y + below.h, true, "the card reaches below the frame");
  assert.ok(tall.card(high, "next").y > below.y + below.h, "the next card is below it");
});

test("layout: an end in the fail lane leaves the phase on the right, away from the lane of the step that worked", () => {
  const page = viewer('phase p {\n step s by=llm {\n catch "It fails." {\n decide d "Again?" by=llm {\n when no {\n end "stop"\n }\n when yes {\n step again by=llm\n }\n }\n }\n }\n step after by=llm\n}\n');
  const drawn = page.draw(), [stop, frame] = [page.card(drawn, "stop"), drawn.groups[0]];
  assert.ok(stop.x >= frame.x + frame.w, `the end at ${stop.x}, the phase from ${frame.x} to ${frame.x + frame.w}`);
});

test("layout: an end with no clear place outside stays where it is, with its arrow", () => {
  const page = viewer('step s by=llm\nend "stop"\n'), id = page.idOf("stop");
  const walls = [[-20, 0], [320, 0]].map(([x, y]) => ({id: "wall", x, y, w: 5, h: 400}));
  const block = {...page.blank(), w: 300, h: 400, nodes: [{id, x: 40, y: 100, w: 216, h: 40}, ...walls], edges: [{kind: "main", arrow: true, pts: [[148, 40], [148, 100]]}]}, before = J(block);
  page.hoistEnds(block, 300);
  assert.deepEqual(J(block), before);
});

test("geometry: a lower line for an end crosses the fewest edges, then is the highest, then in the nearest column, then on the end's own side", () => {
  const {placeEnd} = viewer("step a by=llm\n"), self = {id: "e", x: 40, y: 100, w: 100, h: 40}, inc = {pts: [[90, 40], [90, 100]]}, card = (x, y, w, h) => ({id: "c", x, y, w, h});
  const across = (x, from, to) => ({pts: [[x, from], [x, to]]}), acrossOnBothSides = [across(20, 0, 160), across(200, 0, 160)];
  const place = (nodes, edges, columns = 1) => J(placeEnd({w: 300, h: 400, nodes: [self, ...nodes], edges: [inc, ...edges], labels: [], joins: []}, self, inc, [90, 100], 300, columns));
  const onTheRight = ({ax}) => ax >= 300, ownLine = 120;
  assert.equal(onTheRight(place([], [])), false, "the own side is the left one");
  assert.deepEqual(place([], [across(20, 0, 160)]), {nx: 340, ax: 340, y: ownLine}, "the other side, on the own line, before a crossing");
  assert.equal(onTheRight(place([], [across(20, 0, 400), across(30, 0, 400), across(200, 0, 400)])), true, "one crossing before two");
  assert.equal(place([card(-160, 60, 200, 100)], acrossOnBothSides).ax, 340, "the higher line before the own side");
  assert.equal(onTheRight(place([], acrossOnBothSides)), false, "the own side of two equal places");
  const cardBesideTheBox = card(-140, 60, 100, 80), firstLineBelowIt = 148;
  const [nearest, second] = [1, 2].map((columns) => place([cardBesideTheBox, card(340, 60, 100, 240)], [across(20, 0, 160)], columns));
  assert.deepEqual([nearest.nx, second.nx], [-140, -140 - 128]);
  assert.ok(second.y >= firstLineBelowIt && second.y < nearest.y, "a card outside pushes the end one column further when that line is higher");
  const cardsThatFreeTheSameLineInBothColumns = [card(340, 60, 100, 60), card(468, 60, 100, 60)];
  assert.equal(place([cardBesideTheBox, ...cardsThatFreeTheSameLineInBothColumns], [], 2).nx, 340, "the nearest column of two equal lines, before the own side");
});

test("model: a changed flow keeps the fold level as the count of levels below the deepest one", () => {
  const nested = (depth) => (depth ? `phase p${depth} {\n${nested(depth - 1)}}\n` : "step a by=llm\n");
  const carry = {levelDown: 1, hidden: {}};
  for (const depth of [2, 3]) {
    const page = viewer(nested(depth), {carry});
    assert.deepEqual(J(page.units.map((unit) => [unit.name, page.isCollapsed(unit)])), Array.from({length: depth}, (_, index) => [`p${depth - index}`, index === depth - 1]));
  }
  assert.equal(viewer("step a by=llm\n", {carry}).state.level, 0);
});

test("model: the layout comes from the viewer before this one, then from the editor, then from this browser, and blocked storage only drops it", () => {
  const stored = JSON.stringify({view: "source", split: "", dir: "rows", order: "sg", ratio: 60}), localStorage = {getItem: () => stored};
  const layout = ({state, prefs}) => [prefs.view, state.split, state.dir, state.order, state.ratio, state.srcMode];
  const host = {start: {view: "graph", split: "cols", order: "gs", ratio: 40, srcMode: "read"}}, carry = {levelDown: 0, view: "graph", split: "", dir: "rows", order: "gs", ratio: 30, srcMode: "edit"};
  assert.deepEqual(layout(viewer("step a by=llm\n", {window: {localStorage}, host, carry})), ["graph", "", "rows", "gs", 30, "edit"], "a view alone keeps the way the split was turned");
  assert.deepEqual(layout(viewer("step a by=llm\n", {window: {localStorage}, host})), ["graph", "cols", "cols", "gs", 40, "read"]);
  assert.deepEqual(layout(viewer("step a by=llm\n", {window: {localStorage}})), ["source", "", "rows", "sg", 60, "read"]);
  const blocked = viewer("step a by=llm\n", {window: {get localStorage() { throw new Error("blocked"); }}});
  assert.deepEqual(layout(blocked), [undefined, "", "cols", "gs", readPrefs("").ratio, "read"], "the page and the editor have the same default share");
  assert.doesNotThrow(blocked.keepPrefs);
});
