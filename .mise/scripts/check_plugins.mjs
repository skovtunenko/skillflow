// check_plugins.mjs: fails when the plugin names differ, when a plugin manifest leaves out a skill, when it has another version than its only skill or than the other manifest, or when a marketplace entry has a version of its own.
//   node .mise/scripts/check_plugins.mjs   from the repository root
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
const manifests = [read('skills/.claude-plugin/plugin.json'), read('skills/.codex-plugin/plugin.json')];
const entries = [read('.claude-plugin/marketplace.json').plugins[0], read('.agents/plugins/marketplace.json').plugins[0]];
const names = [...manifests, ...entries].map((plugin) => plugin.name);
if (!names[0] || new Set(names).size !== 1) throw new Error(`plugin names differ: ${names}. Codex refuses a marketplace entry with another name than its plugin`);

const inRepository = readdirSync('skills').filter((name) => existsSync(join('skills', name, 'SKILL.md'))).sort();
for (const { skills } of manifests) {
  const listed = [skills].flat().sort(), needed = inRepository.map((name) => `./${name}`);
  if (listed.join() !== needed.join()) throw new Error(`a plugin manifest lists the skills ${listed}, and skills/ holds ${needed}`);
}

const versionOf = (skill) => {
  const text = readFileSync(join('skills', skill, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';
  const rightUnderMetadata = /^metadata:[ \t]*\n[ \t]+version:[ \t]*"([^"]+)"[ \t]*$/m.exec(frontmatter)?.[1];
  const versionLines = frontmatter.match(/^[ \t]*version:/gm) ?? [];
  if (!rightUnderMetadata || versionLines.length !== 1) throw new Error(`${skill}/SKILL.md needs one version line in its frontmatter, right under metadata:`);
  return rightUnderMetadata;
};
if (manifests[0].version !== manifests[1].version) throw new Error(`the plugin versions differ: ${manifests.map(({ version }) => version)}`);
if (inRepository.length === 1) {
  const [{ version }] = manifests, skill = versionOf(inRepository[0]);
  if (version !== skill) throw new Error(`plugin version ${version} differs from the skill version ${skill}. Claude Code updates a plugin only when its version changes`);
}
if (entries.some((plugin) => 'version' in plugin)) throw new Error('a marketplace entry has a version, and plugin.json wins over it: keep it in plugin.json only');
