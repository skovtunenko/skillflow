// Finds a bar of colour at one side of a box, however the CSS draws it: a border, an inset shadow, a thin strip or a gradient.
import fs from "node:fs";
import path from "node:path";

const WIDER_THAN_A_DIVIDER_OR_A_GRAPH_EDGE = /(?<![\w.-])(?:[2-9]|\d{2,})(?:\.\d+)?px|(?<![\w-])(?:medium|thick)\b/;
const STOP = /linear-gradient\((?:90deg|270deg|to (?:left|right)),\s*(?:[^,()]|\((?:[^()]|\([^()]*\))*\))+\s[2-8]px\b/;

export function sideBars(css) {
  const found = [];
  for (const [, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const all = body.split(/;(?![^(]*\))/).map((line) => /^\s*([\w-]+)\s*:\s*([\s\S]+?)\s*$/.exec(line)).filter(Boolean).map(([, name, value]) => [name, value]);
    const value = (name) => all.findLast(([key]) => key === name)?.[1] ?? "";
    for (const [name, set] of all) if (
      (/^border-(left|right|inline|inline-start|inline-end)(-width)?$/.test(name) && WIDER_THAN_A_DIVIDER_OR_A_GRAPH_EDGE.test(set)) ||
      (name === "box-shadow" && /inset -?[1-9][\d.]*px 0(px)? 0|(?:^|,\s*)-?[1-9][\d.]*px 0(px)? 0(px)? 0(px)? [^,]*inset|(?:^|,\s*)-?(?:[2-8](?:\.\d+)?px 0(px)? 0(px)?(?![\w.])|(?:[2-9]|\d{2,})px 0(px)? 0(px)? -\d)/.test(set)) ||
      (/^background(-image)?$/.test(name) && STOP.test(set))
    ) found.push(`${selector.trim()} { ${name}: ${set} }`);
    const atSide = ["left", "right", "inset-inline-start", "inset-inline-end"].some((side) => /^0(px)?$/.test(value(side))) || /^\S+ (auto \S+ 0|0 \S+ auto)(px)?$/.test(value("inset"));
    if (/^[2-8](\.\d+)?px$/.test(value("width")) && value("height") !== value("width") && atSide && /background/.test(all.map(([name]) => name).join())) found.push(`${selector.trim()} { width: ${value("width")} }`);
  }
  return found;
}

export const barsBelow = (folder) => fs.readdirSync(folder, {recursive: true}).filter((name) => /\.(css|html|m?js)$/.test(name) && !/(^|[\\/])\./.test(name)).sort().flatMap((name) => {
  const text = fs.readFileSync(path.join(folder, name), "utf8");
  const css = name.endsWith(".css") ? text : [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n") + [...text.matchAll(/\bstyle="([^"]*)"/g)].map((m) => `[style] {${m[1]}}`).join("\n");
  return sideBars(css).map((bar) => `${name}: ${bar}`);
});
