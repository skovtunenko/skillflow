// Tells whether a vendored library of the SkillFlow skill needs an update: every scripts/_vendor/*/PIN.json against the npm registry.
// Node built-ins only. Run it in this folder:
//
//   node vendor-outdated.mjs
//
// Exit code: 0 = nothing to do, 2 = a library needs attention, 1 = the check did not finish, so the answer is unknown.
// Needs registry.npmjs.org. Behind an HTTP proxy, set NODE_USE_ENV_PROXY=1.
import {readdirSync, readFileSync} from "node:fs";
import {join} from "node:path";
import {SKILL} from "./tests/skill-path.mjs";

const VENDOR = join(SKILL, "scripts/_vendor"), REGISTRY = "https://registry.npmjs.org/";

const isFolderThatAToolDropped = (entry) => entry.name.startsWith(".");
export const pins = () => readdirSync(VENDOR, {withFileTypes: true}).filter((entry) => entry.isDirectory() && !isFolderThatAToolDropped(entry))
  .map(({name}) => ({dir: join(VENDOR, name), pin: JSON.parse(readFileSync(join(VENDOR, name, "PIN.json"), "utf8"))}));

export function findings(pin, meta, advisories = []) {
  const latest = meta["dist-tags"]?.latest, published = meta.versions?.[pin.version], found = [];
  if (!latest) throw new Error(`${pin.package}: the registry names no latest version`);
  if (latest !== pin.version) found.push(`the latest version is ${latest}`);
  if (published?.dist?.integrity !== pin.integrity) found.push("the registry no longer has the pinned package file");
  if (published?.deprecated) found.push(`deprecated: ${published.deprecated}`);
  for (const {severity, title, url} of advisories) found.push(`${severity} vulnerability: ${title} ${url}`);
  return found;
}

async function json(url, options) {
  const response = await fetch(url, {...options, signal: AbortSignal.timeout(30_000)});
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

async function main() {
  const all = pins().map(({pin}) => pin);
  if (!all.length) throw new Error(`no vendored library in ${VENDOR}`);
  const endpointOfNpmAudit = `${REGISTRY}-/npm/v1/security/advisories/bulk`;
  const advisoriesThatAffectThePins = await json(endpointOfNpmAudit, {method: "POST", headers: {"content-type": "application/json"},
    body: JSON.stringify(Object.fromEntries(all.map((pin) => [pin.package, [pin.version]])))});
  for (const pin of all) {
    const found = findings(pin, await json(REGISTRY + pin.package.replace("/", "%2f")), advisoriesThatAffectThePins[pin.package]);
    console.log(`${pin.package} ${pin.version}: ${found.length ? found.join("; ") : "up to date, no known vulnerability"}`);
    if (found.length) process.exitCode = 2;
  }
}

if (import.meta.main) await main().catch((error) => {
  const proxy = error.cause && (process.env.HTTPS_PROXY || process.env.https_proxy) && !process.env.NODE_USE_ENV_PROXY;
  console.error(`error: ${error.message}${error.cause?.code ? ` (${error.cause.code})` : ""}${proxy ? "; HTTPS_PROXY is set: run again with NODE_USE_ENV_PROXY=1" : ""}`);
  process.exitCode = 1;
});
