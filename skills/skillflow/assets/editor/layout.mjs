// The edit page's layout choices, kept per viewer as one cookie pair: the view, Graph and Source together or not,
// the first view's share of the room, the mode of the Source view, the details panel, the way the split was last turned, and
// which view is first: 'gs' Graph, 'sg' Source.
const KEY = "skillflow-editor", VIEWS = ["graph", "source"], SPLITS = ["one", "cols", "rows"], MODES = ["edit", "read"];

const DEFAULT_SHARE_WITH_MORE_ROOM_FOR_THE_GRAPH = 55, SHARE_THAT_KEEPS_BOTH_VIEWS_OPEN = {least: 20, most: 80};
export const clampRatio = (percent) => Math.min(SHARE_THAT_KEEPS_BOTH_VIEWS_OPEN.most, Math.max(SHARE_THAT_KEEPS_BOTH_VIEWS_OPEN.least, Math.round(Number(percent)) || DEFAULT_SHARE_WITH_MORE_ROOM_FOR_THE_GRAPH));

export const prefsPair = ({view, split, ratio, srcMode, panelShut, dir, order}) => `${KEY}=${view}.${split || "one"}.${clampRatio(ratio)}.${srcMode}.${panelShut ? "shut" : "open"}.${split || dir || "cols"}.${order === "sg" ? "sg" : "gs"}`;

export function readPrefs(saved, narrow = false) {
  const [view, split, ratio, mode, panel, dir, order] = new RegExp(`(?:^|;\\s*)${KEY}=([^;]*)`).exec(saved ?? "")?.[1].split(".") ?? [];
  if (!VIEWS.includes(view) || !SPLITS.includes(split) || !MODES.includes(mode)) return {view: "source", split: narrow ? "" : "cols", ratio: DEFAULT_SHARE_WITH_MORE_ROOM_FOR_THE_GRAPH, srcMode: "edit", panelShut: true, dir: "cols", order: "gs"};
  return {view, split: split === "one" ? "" : split, ratio: clampRatio(ratio), srcMode: mode, panelShut: panel !== "open", dir: split !== "one" ? split : dir === "rows" ? "rows" : "cols", order: order === "sg" ? "sg" : "gs"};
}
