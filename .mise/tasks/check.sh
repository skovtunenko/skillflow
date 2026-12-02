#!/usr/bin/env bash
#MISE description="Run the SkillFlow tests"

set -euo pipefail

# Browser tests skip without Chrome, unless CI or SKILLFLOW_BROWSER=required makes Chrome mandatory.
node --test "build/**/skillflow/tests/*.test.mjs"

# The plugin files: each one parses, and the four plugin names are equal (Codex refuses a marketplace entry with another name).
# The version of each plugin manifest is the version of the skill: Claude Code updates a plugin only when its version changes.
node -e '
const fs = require("fs"), read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const manifests = [read("skills/.claude-plugin/plugin.json"), read("skills/.codex-plugin/plugin.json")];
const entries = [read(".claude-plugin/marketplace.json").plugins[0], read(".agents/plugins/marketplace.json").plugins[0]];
const names = [...manifests, ...entries].map((p) => p.name);
if (!names[0] || new Set(names).size !== 1) throw new Error(`plugin names differ: ${names}`);
// metadata.version of the frontmatter only: the body of SKILL.md can show another version in an example
const text = fs.readFileSync("skills/skillflow/SKILL.md", "utf8").replace(/\r\n/g, "\n");
const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "";
// strict, not a YAML parser: the version is the line right under metadata, and the frontmatter has no other version line
// shortcut: reads line shapes, so text that copies these lines inside a multi-line quoted value passes; use a YAML parser when the frontmatter stops being flat key lines
const first = /^metadata:[ \t]*\n[ \t]+version:[ \t]*"([^"]+)"[ \t]*$/m.exec(front)?.[1];
const skill = (front.match(/^[ \t]*version:/gm) ?? []).length === 1 ? first : undefined;
const versions = manifests.map((p) => p.version);
if (!skill || versions.some((v) => v !== skill)) throw new Error(`plugin versions ${versions} differ from the skill version ${skill}`);
// plugin.json wins over a marketplace entry, so a version there would only mislead
if (entries.some((p) => "version" in p)) throw new Error("a marketplace entry has a version: keep it in plugin.json only");
'
