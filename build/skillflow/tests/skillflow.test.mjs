import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {after, afterEach, beforeEach, describe, test} from "node:test";
import {SKILL, skillUrl} from "./skill-path.mjs";
const {main} = await import(skillUrl("scripts/skillflow.mjs"));
const {check, CHILDREN, EXECUTORS, PROPS, summary, TOOL_KINDS} = await import(skillUrl("scripts/validate.mjs"));
const {helpFlows, VIEWER_LIBS, VIEWER_PARTS, viewerScript} = await import(skillUrl("scripts/render.mjs"));

const exampleFlow = () => /```kdl\n([\s\S]*?)```/.exec(fs.readFileSync(path.join(SKILL, "references", "example.md"), "utf8"))[1];

const dedent = (text) => {
  const indents = text.split("\n").filter((l) => l.trim()).map((l) => l.length - l.trimStart().length);
  const n = Math.min(...indents);
  return text.split("\n").map((l) => l.slice(Math.min(n, l.length - l.trimStart().length))).join("\n");
};

function cli(argv) {
  const out = [], err = [];
  const {log, error} = console;
  console.log = (...a) => out.push(a.join(" "));
  console.error = (...a) => err.push(a.join(" "));
  try {
    const code = main(argv);
    return {code, out: out.join("\n") + (out.length ? "\n" : ""), err: err.join("\n")};
  } finally {
    console.log = log;
    console.error = error;
  }
}

const mkdtemp = () => fs.mkdtempSync(path.join(os.tmpdir(), "skillflow-test-"));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, text); };
const rm = (dir) => fs.rmSync(dir, {recursive: true, force: true});
const messages = (items) => items.map(([, message]) => message);

describe("CheckTest", () => {
  let tmp, skill;
  beforeEach(() => {
    tmp = mkdtemp();
    skill = path.join(tmp, "skill");
    write(path.join(skill, "SKILL.md"), "# demo\n");
    write(path.join(skill, "scripts", "collect.sh"), "");
  });
  afterEach(() => rm(tmp));

  const runCheck = (body, header = "skillflow 1.0\n", dedented = true) => {
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, header + (dedented ? dedent(body) : body));
    return check(flow, skill);
  };
  const assertError = (body, fragment, line) => {
    const {report} = runCheck(body);
    const found = report.errors.filter(([, message]) => message.includes(fragment));
    assert.ok(found.length, `no error with ${JSON.stringify(fragment)}: ${JSON.stringify(report.errors)}`);
    assert.equal(found[0][0], line);
  };

  test("a tool name takes the kind (agent) or (mcp)", () => {
    const {report, stats} = runCheck("step a by=llm {\n\ttools (agent)reviewer (mcp)jira gh\n}\nstep b by=llm {\n\ttools (agent)reviewer\n}\n", "skillflow 1.0\n", false);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(stats.tools, ["gh", "jira", "reviewer"]);
  });

  test("a type annotation is an error except a tool kind", () => {
    assertError("step a by=llm {\n\ttools (cli)gh\n}\n", "`(cli)` is not a tool kind", 3);
    assertError("step a by=(agent)llm\n", "type annotation `(agent)` is not part of SkillFlow", 2);
    assertError("(agent)step a by=llm\n", "type annotation `(agent)` is not part of SkillFlow", 2);
    assertError("step a by=llm {\n\ttools (agent)reviewer\n}\nstep b by=llm {\n\ttools reviewer\n}\n", "tool `reviewer` has another kind here", 6);
  });

  test("an interpreter in tools warns, a tool with a kind never does, and the exit code stays 0", () => {
    const interpreter = (body) => runCheck(body, "skillflow 1.0\n", false).report.warnings.filter(([, m]) => m.includes("is an interpreter")).map(([at, m]) => `${at} ${m}`);
    assert.deepEqual(interpreter("step a by=llm {\n\ttools python gh\n}\nstep b by=llm {\n\ttools Node\n}\n"),
      ["3 `python` in `tools` is an interpreter, not a tool", "6 `Node` in `tools` is an interpreter, not a tool"]);
    assert.deepEqual(interpreter("step a by=llm {\n\ttools (agent)node (mcp)bash uv gh\n}\n"), []);
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, "skillflow 1.0\nstep a by=llm {\n\ttools python3\n}\n");
    const run = cli(["validate", flow, "--skill", skill]);
    assert.equal(run.code, 0);
    assert.match(run.out, /:3: warning: `python3` in `tools` is an interpreter, not a tool/);
  });

  test("two tool names that differ only in letter case warn once per pair, and the exit code stays 0", () => {
    const pairs = (body) => runCheck(body, "skillflow 1.0\n", false).report.warnings.filter(([, m]) => m.includes("letter case")).map(([at, m]) => `${at} ${m}`);
    assert.deepEqual(pairs("step a by=llm {\n\ttools excel\n}\nstep b by=llm {\n\ttools Excel\n}\nstep c by=llm {\n\ttools Excel excel\n}\n"),
      ["6 tools `excel` (line 3) and `Excel` differ only in letter case"]);
    assert.deepEqual(pairs("step a by=llm {\n\ttools (agent)D1 (mcp)jira\n}\nstep b by=llm {\n\ttools (agent)D1 (mcp)jira\n}\n"), []);
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, "skillflow 1.0\nstep a by=llm {\n\ttools LibreOffice\n}\nstep b by=llm {\n\ttools libreoffice\n}\n");
    const run = cli(["validate", flow, "--skill", skill]);
    assert.equal(run.code, 0);
    assert.match(run.out, /:6: warning: tools `LibreOffice` \(line 3\) and `libreoffice` differ only in letter case/);
  });

  test("example is valid, and uses every node, property, executor and tool kind", () => {
    write(path.join(skill, "SKILL.md"), '---\nname: release-notes\nmetadata:\n  version: "1.2"\n---\n\n## S2 — write the notes\n');
    const text = exampleFlow(), {report, stats} = runCheck(text, "");
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(stats.tools, ["editor", "gh", "jira"]);
    assert.equal(stats.unclear, 1);
    const has = (pattern, what) => assert.match(text, pattern, `the example has no ${what}`);
    for (const node of new Set(Object.values(CHILDREN).flat())) has(new RegExp(`^\\s*${node}\\b`, "m"), `node ${node}`);
    for (const key of new Set(Object.values(PROPS).flat())) has(new RegExp(`\\s${key}=`), `property ${key}`);
    for (const who of EXECUTORS) for (const node of ["step", "invariant"]) has(new RegExp(`^\\s*${node}\\b.*\\sby=${who}\\b`, "m"), `${node} by=${who}`);
    for (const kind of TOOL_KINDS) has(new RegExp(`^\\s*tools\\b.*\\(${kind}\\)`, "m"), `tool kind ${kind}`);
    for (const [pattern, what] of [[/"""\n/, 'multi-line string'], [/#"/, "raw string"], [/^\s*\/\/ \?/m, "// ? line"], [/^\s*\/\/ [^?]/m, "// comment"], [/\/\*/, "/* */ comment"], [/^\s*\/-/m, "/- node"],
      [/^\s*when \S+ "/m, "when with prose"], [/^\s*when \S+ \{/m, "when with a block"], [/^\s*catch "/m, "catch with prose"], [/^\s*catch \{/m, "catch with a block"],
      [/^\s*output "/m, "flow output without a name"], [/^context "/m, "context with a purpose"]]) has(pattern, what);
  });

  test("best practices of Help: every flow parses, and each flow to prefer has no error", () => {
    const {pairs} = helpFlows();
    assert.equal(pairs.length, 18);
    pairs.forEach((pair, index) => {
      assert.ok(pair.doc.nodes.length, `pair ${index} holds no node`);
      if (index % 2) assert.deepEqual(runCheck(pair.text, "skillflow 1.0\n", false).report.errors, [], pair.text);
    });
  });

  test("invariant replaces always", () => {
    const {report} = runCheck('context {\n    invariant "nothing is sent"\n}\n');
    assert.deepEqual(report.errors, []);
    assertError('context {\n    always "nothing is sent"\n}\n', "not allowed inside `context`", 3);
  });

  test("skill version stamp", () => {
    const warnings = (header, frontmatter) => {
      fs.writeFileSync(path.join(skill, "SKILL.md"), frontmatter + "# demo\n");
      const {report} = runCheck("step x by=llm\n", header);
      assert.deepEqual(report.errors, []);
      return messages(report.warnings);
    };
    const versioned = '---\nname: demo\nmetadata:\n  version: "0.3"\n---\n';
    assert.deepEqual(warnings('skillflow 1.0 skill-version="0.3"\n', versioned), []);
    assert.ok(warnings('skillflow 1.0 skill-version="0.2"\n', versioned)[0].includes("synced with skill version 0.2, but SKILL.md says 0.3"));
    assert.deepEqual(warnings('skillflow 1.0 skill-version="0.2"\n', "---\nname: demo\n---\n"), []);
  });

  test("a flow without skill-version warns when the skill has a version, except in a draft", () => {
    write(path.join(skill, "SKILL.md"), '---\nname: demo\nmetadata:\n  version: "0.3"\n---\n# demo\n');
    assert.deepEqual(messages(runCheck("step x by=llm\n").report.warnings), ["the flow has no skill-version, but SKILL.md says 0.3"]);
    assert.deepEqual(check(path.join(skill, "flow.kdl"), skill, true).report.warnings, []);
  });

  test("a stale stamp is visible: a warning names both versions, or says that the skill folder is unknown", () => {
    write(path.join(skill, "SKILL.md"), '---\nname: demo\nmetadata:\n  version: "0.3"\n---\n# demo\n');
    write(path.join(skill, "flow.kdl"), 'skillflow 1.0 skill-version="0.2"\nstep x by=llm\n');
    const run = cli(["validate", path.join(skill, "flow.kdl")]);
    assert.equal(run.code, 0);
    assert.match(run.out, /^OK .* · 1 warning\n/);
    assert.match(run.out, /warning: the flow was synced with skill version 0\.2, but SKILL\.md says 0\.3/);
    const away = path.join(tmp, "flows", "deep", "flow.kdl");
    write(away, 'skillflow 1.0 skill-version="0.2"\nstep x by=llm\n');
    assert.match(cli(["validate", away]).out, /warning: cannot compare skill-version 0\.2 with the skill without the target skill folder \(hint: pass --skill <dir>, or write skill="<path>"/);
  });

  test("a newer skillflow-version warns; an older one does not and shows in the summary", () => {
    const installed = summary(check(path.join(SKILL, "flow.kdl"), SKILL).stats).match(/installed SkillFlow (\S+)/)[1];
    const newer = installed.split(".").map((part, index) => (index === 0 ? Number(part) + 1 : part)).join(".");
    let {report, stats} = runCheck("step x by=llm\n", `skillflow 1.0 skillflow-version="${newer}"\n`);
    assert.deepEqual(messages(report.warnings), [`the flow was checked with SkillFlow ${newer}, newer than the installed SkillFlow ${installed}`]);
    ({report, stats} = runCheck("step x by=llm\n", 'skillflow 1.0 skillflow-version="1.21"\n'));
    assert.deepEqual(report.warnings, []);
    assert.match(summary(stats), new RegExp(`\\n  versions: skill-version - · skillflow-version 1\\.21 · installed SkillFlow ${installed.replaceAll(".", "\\.")}$`));
  });

  test("skill= names the skill folder relative to the flow file; --skill overrides it; a wrong path is an error", () => {
    const flow = path.join(tmp, "flows", "deep", "flow.kdl"), other = path.join(tmp, "other");
    write(path.join(other, "SKILL.md"), "# other\n");
    write(flow, 'skillflow 1.0 skill="../../skill"\nstep x by=code file="scripts/collect.sh"\n');
    assert.equal(cli(["validate", flow]).code, 0);
    assert.equal(cli(["render", flow, "-o", path.join(tmp, "page.html")]).code, 0);
    assert.match(cli(["validate", flow, "--skill", other]).out, /error: file `scripts\/collect\.sh` does not exist in /);
    write(flow, 'skillflow 1.0 skill="../nope"\nstep x by=llm\n');
    const bad = cli(["validate", flow]);
    assert.equal(bad.code, 1);
    assert.match(bad.out, /:1: error: skill="\.\.\/nope" names no folder with SKILL\.md: .*\(hint: write the path from the flow file to the target skill folder, or pass --skill <dir>\)/);
    assert.equal(cli(["validate", flow, "--skill", skill]).code, 0);
  });

  test("an unknown skill folder: the hint and the next line name --skill and skill=, not --draft", () => {
    const flow = path.join(tmp, "flows", "deep", "flow.kdl");
    write(flow, 'skillflow 1.0\nstep x by=code file="scripts/collect.sh"\n');
    const run = cli(["validate", flow]);
    assert.equal(run.code, 1);
    assert.match(run.out, /error: cannot check `file=` paths without the target skill folder \(hint: pass --skill <dir>, or write skill="<path>" on the first line/);
    assert.match(run.out, /\n  next: the target skill folder is unknown: pass --skill <dir>, or write skill="<path>" on the first line: the path from the flow file to the folder with SKILL\.md\n$/);
    assert.doesNotMatch(run.out, /--draft/);
  });

  test("kdl v1 keyword", () => {
    const {report, stats} = runCheck("step x by=llm optional=true\n");
    assert.equal(stats, null);
    const [line, , hint] = report.errors[0];
    const END_OF_THE_KEYWORD = "2:28";
    assert.equal(line, END_OF_THE_KEYWORD);
    assert.ok(hint.includes("#true"));
  });

  test("errors carry lines", () => {
    const cases = [
      ["step x by=llm {\n    input ghost 5\n}\n", "the description of an `input` must be a quoted string", 3],
      ['context {\n    use-when "x"\n}\nstep a by=llm\n', "`use-when` is not allowed inside `context`", 3, "allowed here: input, invariant, output"],
      ['context {\n    invariant by=robot "x"\n}\nstep a by=llm\n', "`invariant` has by=robot", 3],
    ];
    for (const [body, fragment, line, hintWithNoWordOnTheOldConstruct] of cases) {
      assertError(body, fragment, line);
      if (hintWithNoWordOnTheOldConstruct) assert.equal(runCheck(body).report.errors[0][2], hintWithNoWordOnTheOldConstruct);
    }
  });

  test("an invariant may say who keeps it", () => {
    const {report} = runCheck('context {\n    invariant by=code "scripts/build.py refuses a build without a receipt"\n    invariant by=human "y"\n    invariant by=llm "z"\n    invariant "w"\n}\nstep a by=llm\ngate ok "Is it right?"\n', undefined, false);
    assert.deepEqual([report.errors, report.warnings], [[], []]);
  });

  test("an invariant with by=code that names no script warns; a script at any path or another by= does not", () => {
    const warned = (rule) => runCheck(`context {\n    invariant by=code "${rule}"\n}\nstep a by=llm\n`, undefined, false).report.warnings.map(([line, message]) => `${line} ${message}`);
    assert.deepEqual(warned("nothing is sent without a receipt"), ["3 `invariant` has by=code, but its sentence names no script"]);
    for (const rule of ["scripts/build.py refuses a build without a receipt", "build.sh stops when the receipt is missing", "scripts/lib/check.py blocks it",
      "tools/check.rb blocks it", ".git/hooks/pre-commit.sh blocks it", "scripts/check.cjs blocks it"]) assert.deepEqual(warned(rule), [], rule);
    assert.equal(warned("the build.python step blocks it").length, 1, "a word that only starts like a script name");
    assert.deepEqual(runCheck('context {\n    invariant by=llm "nothing is sent"\n    invariant "nothing is kept"\n}\nstep a by=llm\n', undefined, false).report.warnings, []);
  });

  test("an invariant with by=human in a flow with no person in it warns", () => {
    const warned = (body) => runCheck('context {\n    invariant by=human "nothing is published without approval"\n    invariant by=human "the user sees each change"\n}\n' + body, undefined, false)
      .report.warnings.map(([line, message]) => `${line} ${message}`);
    assert.deepEqual(warned("step a by=llm\ndecide d \"Which?\" by=code {\n    when x {\n        step b by=code\n    }\n}\n"),
      [3, 4].map((line) => `${line} \`invariant\` has by=human, but the flow has no gate and no by=human node`));
    for (const body of ['step a by=llm\ngate ok "Is it right?"\n', "step a by=human\n", 'decide d "Which?" by=human {\n    when x {\n        step b by=llm\n    }\n}\n'])
      assert.deepEqual(warned(body), [], body);
  });

  test("validate counts the invariants by who keeps them, and leaves out an invalid by=", () => {
    const stats = (context) => summary(runCheck(context + "step a by=llm\ngate ok \"Is it right?\"\n", undefined, false).stats);
    assert.match(stats('context {\n    invariant by=code "scripts/build.py stops"\n    invariant by=llm "x"\n    invariant by=llm "y"\n    invariant "z"\n}\n'),
      /\n  tools: -\n  invariants: code 1 · human 0 · llm 2 · unstated 1\n  versions: /);
    assert.match(stats(""), /\n  invariants: -\n/);
    assert.match(stats('context {\n    invariant by=human "a"\n    invariant by=robot "b"\n    invariant "c"\n}\n'), /\n  invariants: code 0 · human 1 · llm 0 · unstated 1\n/);
  });

  test("three catch blocks that only end with one reason give one warning", () => {
    const step = (name, inner) => `step ${name} by=code file="scripts/collect.sh" {\n    catch "It fails." {\n${inner}    }\n}\n`;
    const end = (reason) => `        end "${reason}"\n`;
    const same = (flow) => runCheck(flow, undefined, false).report.warnings.filter(([, message]) => message.includes("end the flow with the same reason"));
    const three = same(step("a", end("Report the error and stop.")) + step("b", end("report the error and stop")) + step("c", end("Report the  error and stop!")));
    assert.deepEqual(three.map(([line, message]) => [line, message]), [[3, "3 `catch` blocks (lines 3, 8, 13) end the flow with the same reason"]]);
    assert.ok(three[0][2].includes("naming scripts/collect.sh"), three[0][2]);
    assert.deepEqual(same(step("a", end("Stop.")) + step("b", end("Stop."))), [], "two are not a repeat");
    assert.deepEqual(same(step("a", end("Stop.")) + step("b", end("Stop.")) + step("c", '        step tell by=llm "Say it."\n' + end("Stop."))), [], "a catch with a step of its own does not count");
  });

  test("a flow input does not stand for the flow output of the same name", () => {
    const ctx = 'context {\n    input log "the old log"\n    output log "the new log"\n}\n';
    const none = runCheck(ctx + 'step s by=llm\n', undefined, false).report;
    assert.ok(none.errors.some(([, message]) => message.startsWith("flow output `log` is not produced")), JSON.stringify(none.errors));
    const lost = runCheck(ctx + 'step w by=code {\n    output log\n    catch "Report it."\n}\n', undefined, false).report;
    assert.deepEqual(lost.errors, []);
    assert.ok(lost.warnings.some(([, message]) => message.includes("exists only when step `w` succeeds")), JSON.stringify(lost.warnings));
  });

  test("version must be written as 1.0", () => {
    for (const header of ["skillflow 1\n", "skillflow 1.00\n", "skillflow \"1.0\"\n", "skillflow #true\n", 'skillflow "1"\n']) {
      const {report} = runCheck("step x by=llm\n", header);
      assert.ok(report.errors[0][1].includes("must be 1.0"), header);
    }
  });

  test("data follows paths", () => {
    const body = `\
            context {
                output x "the result"
            }
            decide d "Q?" by=llm {
                when a {
                    step make by=llm {
                        output x
                    }
                }
                when b {
                    step skip by=llm
                }
            }
            `;
    let {report} = runCheck(body);
    assert.deepEqual(report.errors.map(([line]) => line), [3]);
    const ending = dedent(body).replace("step skip by=llm", 'end "stop"');
    ({report} = runCheck(ending));
    assert.deepEqual(report.errors, []);
  });

  test("long prose warns", () => {
    const longText = "word ".repeat(70);
    const items = Array.from({length: 6}, (_, i) => `                - item ${i}`).join("\n");
    const body = `step a by=llm "${longText}"\nstep b by=llm """\n${items}\n                """\nstep c by=llm "short"\n`;
    const {report} = runCheck(body);
    assert.deepEqual(messages(report.warnings).map((m) => m.split(" is long")[0]), ["prose of `step`", "prose of `step`"]);
    assert.deepEqual(report.errors, []);
  });

  test("long invariant warns", () => {
    const {report} = runCheck('context {\n    invariant "' + "word ".repeat(70) + '"\n}\n');
    assert.deepEqual(messages(report.warnings).map((m) => m.split(" is long")[0]), ["prose of `invariant`"]);
    assert.deepEqual(report.errors, []);
  });

  test("script without catch warns, unless an invariant names the script by its path", () => {
    write(path.join(skill, "scripts", "render.sh"), "exit 2\n");
    const body = 'step a by=llm "Run render.sh --new for a path."\nstep b by=code file="scripts/render.sh"\nstep c by=code file="scripts/collect.sh"\nstep d by=code file="scripts/render.sh" {\n    catch "Fix and retry."\n}\n';
    const {report} = runCheck(body);
    assert.deepEqual(report.warnings.filter(([, m]) => m.includes("no `catch`")).map(([at]) => at), [2, 3]);
    const shared = (script) => runCheck(`context {\n    invariant "When ${script} exits 2, report the path and end."\n}\n` + body).report.warnings.filter(([, m]) => m.includes("no `catch`")).map(([at]) => at);
    assert.deepEqual(shared("scripts/render.sh"), []);
    assert.deepEqual(shared("scripts/other.sh"), [5, 6]);
    write(path.join(skill, "scripts", "sub", "run.py"), "sys.exit(2)\n");
    const nested = (script) => runCheck(`context {\n    invariant "When ${script} exits 2, report it and end."\n}\nstep r by=code file="scripts/sub/run.py"\n`).report.warnings.filter(([, m]) => m.includes("no `catch`")).map(([at]) => at);
    assert.deepEqual(nested("scripts/sub/run.py"), []);
    assert.deepEqual(nested("scripts/run.py"), [5]);
  });

  test("end beside continue warns", () => {
    const body = 'step a by=llm {\n    catch "Markdown fails: stop. HTML fails: continue." {\n        end "no article"\n    }\n}\nstep b by=llm {\n    catch "Both fail: stop." {\n        end "no article"\n    }\n}\n';
    const {report} = runCheck(body);
    assert.deepEqual(report.warnings.filter(([, m]) => m.includes("says the flow continues")).map(([at]) => at), [3]);
  });

  test("stopping catch without end warns", () => {
    const body = `step a by=llm {
    catch "Exit 2: report the stderr, then end."
}
step b by=llm {
    catch {
        step say by=llm "Refused path: report it and stop."
    }
}
step c by=llm {
    catch "Exit 2: report the stderr, then end." {
        end "allocation failed"
    }
}
step d by=llm {
    catch "Exit 2: stop. Missing page: retry."
}
step e by=llm {
    catch {
        step say-again by=llm "One cause: stop. Other cause: continue."
        end "stopped"
    }
}
step f by=llm {
    catch "Report the failure, and the run ends."
}
step g by=llm {
    catch "Report it, and the flow stops."
}
step h by=llm {
    catch "Send nothing."
}
`;
    const {report} = runCheck(body);
    assert.deepEqual(report.warnings.filter(([, m]) => m.includes("stops the flow")).map(([at]) => at), [3, 6, 25, 28]);
    assert.deepEqual(report.warnings.filter(([, m]) => m.includes("says the flow continues")).map(([at]) => at), [19]);
  });

  test("when outputs its own data", () => {
    const body = `\
            context {
                output x "x"
                output y "y"
            }
            decide d "Q?" by=llm {
                when a {
                    output x
                }
                when b {
                    output x
                    output y
                }
            }
            `;
    const {report} = runCheck(body);
    assert.deepEqual(messages(report.errors).map((m) => m.split("`")[1]), ["y"]);
  });

  test("catch data stays inside", () => {
    const body = `\
            context {
                output x "x"
                output note "note"
            }
            step make by=llm {
                output x
                catch {
                    step log by=llm {
                        output note
                    }
                }
            }
            `;
    const {report} = runCheck(body);
    assert.deepEqual(messages(report.errors).map((m) => m.split("`")[1]), ["note"]);
  });

  test("data is born once: an output or a node input says what it is; an update and a read are noise; a flow stays shorter than half its skill", () => {
    const warnings = (body) => { const {report} = runCheck(body); assert.deepEqual(report.errors, []); return report.warnings.map(([line, message]) => `${line} ${message}`); };
    assert.deepEqual(warnings('step a by=llm {\n    output draft\n}\n'), ["3 output `draft` has no description"]);
    assert.deepEqual(warnings('step a by=llm {\n    output draft "the notes before approval"\n}\n'), []);
    assert.deepEqual(warnings('context {\n    input a "x"\n    output r "result"\n}\nstep s by=llm {\n    output r\n}\n'), []);
    assert.deepEqual(warnings('context {\n    input a "x"\n}\nstep s by=llm {\n    output a\n}\nstep t by=llm {\n    output b "b"\n}\nstep u by=llm {\n    output b\n}\n'),
      ["6 output `a` exists already: an update is not written", "12 output `b` exists already: an update is not written"]);
    assert.deepEqual(warnings('step s by=llm {\n    input notes "the user\'s notes"\n}\n'), []);
    assert.deepEqual(warnings('step s by=llm {\n    input notes\n}\n'), ["3 input `notes` has no description"]);
    assert.deepEqual(warnings('context {\n    input a "x"\n}\nstep s by=llm {\n    input a\n}\n'), ["6 input `a` exists already: reading is prose"]);
    assert.deepEqual(warnings('step s by=llm {\n    input n "n"\n}\nstep t by=llm {\n    input n\n}\n'), ["6 input `n` exists already: reading is prose"]);
    const noFork = "`decide` forks no path: no `when` holds a node or an `end`";
    assert.deepEqual(warnings('decide d "Q?" by=human {\n    when a "one"\n    when b "two"\n}\n'), [`2 ${noFork}`]);
    assert.deepEqual(warnings('decide d "Q?" by=llm {\n    when a "one"\n}\n'), [`2 ${noFork}`]);
    assert.deepEqual(warnings('decide d "Q?" by=llm {\n    when a {\n        output x "x"\n    }\n    when b "two"\n}\n'), [`2 ${noFork}`]);
    assert.deepEqual(warnings('decide d "Q?" by=human {\n    when a "one"\n    when b {\n        step s by=llm\n    }\n}\n'), []);
    assert.deepEqual(warnings('decide d "Q?" by=llm {\n    when a {\n        end "stop"\n    }\n}\n'), []);
    {
      const hint = (body) => runCheck(body).report.warnings.map(([, , h]) => h).join();
      assert.match(hint('decide d "Q?" by=human {\n    when a "one"\n}\n'), /^the answer is a value: write `input <name> "…"` on the node that asks/);
      assert.match(hint('decide d "Q?" by=code {\n    when a "one"\n}\n'), /^say the choice in the prose of a step/);
    }
    fs.writeFileSync(path.join(skill, "SKILL.md"), "x".repeat(9000));
    assert.match(warnings('step s by=llm "ok"\n' + '// padding line\n'.repeat(320)).join(), /^1 the flow without its `\/\/ \?` lines has 51\d\d characters; the limit is 4500: 50% of the 9000 characters of SKILL\.md, but at least 4000; cut about \d+$/);
    assert.match(runCheck(`step s by=llm "${"a".repeat(30)}"\nstep t by=llm "${"b".repeat(90)}"\n` + '// padding line\n'.repeat(320)).report.warnings[0][2], /; longest prose: line 3 \(90\), line 2 \(30\)$/);
    assert.deepEqual(warnings('step s by=llm "ok"\n' + '// ? open question\n'.repeat(320)), []);
    assert.deepEqual(warnings('step s by=llm "ok"\n'), []);
  });

  test("a stray brace gets a hint about blocks, not the KDL v2 keywords", () => {
    const hint = (body) => runCheck(body, "skillflow 1.0\n", false).report.errors.map(([, , h]) => h).join();
    assert.match(hint('step a by=llm """\n    text\n    """\n{\n    output x "x"\n}\n'), /^a `\{` opens the block of the node before it and stays on that node's line/);
    assert.match(hint('step a by=llm "x" }\n'), /^this `\}` closes no open block/);
    assert.match(hint("step a by=llm true\n"), /#true\/#false\/#null/);
  });

  test("an output and a node input take one name and one quoted description", () => {
    assert.ok(runCheck('step a by=llm {\n    output d "d" "more"\n}\n').report.errors[0][1].includes("extra argument"));
    assert.ok(runCheck('step a by=llm {\n    output d 5\n}\n').report.errors.some(([, m]) => m.includes("must be a quoted string")));
    assert.ok(runCheck('step a by=llm {\n    input d "d" "more"\n}\n').report.errors[0][1].includes("extra argument"));
    assert.ok(runCheck('step a by=llm {\n    input d other\n}\n').report.errors.some(([, m]) => m.includes("must be a quoted string")));
  });

  test("gate valid without when", () => {
    const body = 'step a by=llm {\n    output d\n}\ngate ok "Fine?" "Asked once." {\n    input d\n    tools t\n    output e\n}\nstep b by=llm {\n    input e\n}\n';
    const {report, stats} = runCheck(body);
    assert.deepEqual(report.errors, []);
    assert.equal(stats.decide, 1);
  });

  test("gate rejects by and needs question and unique name", () => {
    const {report} = runCheck('gate g "Fine?" by=llm\n');
    assert.deepEqual(report.errors, [[2, "`gate` has no `by=`", "a gate is always by=human; use decide for other executors"]]);
    assertError("gate g\n", "needs a question", 2);
    assertError('step g by=llm\ngate g "Fine?"\n', "already used on line 2", 3);
  });

  test("gate with rejected end and data", () => {
    let body = 'gate g "Fine?" {\n    when rejected {\n        end "stop"\n    }\n}\nstep after by=llm\n';
    let {report} = runCheck(body);
    assert.deepEqual(report.errors, []);
    const ctx = 'context {\n    output x "x"\n}\n';
    body = ctx + 'gate g "Fine?" {\n    when approved {\n        step make by=llm {\n            output x\n        }\n    }\n}\n';
    ({report} = runCheck(body));
    assert.deepEqual(report.errors, [], "a written `approved` is the only way on, so its data is there");
    body = ctx + 'gate g "Fine?" {\n    when rejected {\n        step make by=llm {\n            output x\n        }\n    }\n}\n';
    ({report} = runCheck(body));
    assert.deepEqual(report.errors.map(([line]) => line), [3], "the implied `approved` goes on without the data of `rejected`");
    assertError('gate g "Fine?" {\n    when approved {\n        end "x"\n    }\n}\nstep after by=llm\n', "never runs", 7);
  });

  test("a bare when is an error; prose or a block keeps it", () => {
    let {report} = runCheck('decide d "Fix?" by=llm {\n    when yes {\n        step a by=llm\n    }\n    when no\n}\n');
    assert.deepEqual(report.errors.map(([line, message, hint]) => [line, message, /delete it/.test(hint)]), [[6, "`when no` has no prose and no block", true]]);
    ({report} = runCheck('decide d "Which?" by=llm {\n    when a {\n        step a by=llm\n    }\n    when b {\n        step b by=llm\n    }\n    when c\n}\n'));
    assert.deepEqual(report.errors.map(([line, , hint]) => [line, /add prose/.test(hint)]), [[9, true]]);
    for (const body of ['decide d "Fix?" by=llm {\n    when yes {\n        step a by=llm\n    }\n    when no "nothing to fix"\n}\n',
      'decide mode "Which?" by=llm {\n    when fast {\n        output mode\n    }\n    when full {\n        output mode\n    }\n}\nstep s by=llm {\n    input mode\n}\n'])
      assert.deepEqual(runCheck(body).report.errors, [], body);
  });

  test("a gate whose approved and another outcome go on to the same node is an error, and a todo in a draft", () => {
    const errors = (body) => runCheck(body).report.errors.map(([line, message]) => `${line} ${message}`);
    const sameNode = (others) => [`2 \`gate\` forks no path: \`approved\` and ${others} go on to the same node`];
    assert.deepEqual(errors('gate g "Ok?" {\n    when rejected "the report names it"\n}\n'), sameNode("`rejected`"));
    assert.deepEqual(errors('gate g "Ok?" {\n    when approved "go on"\n    when rejected {\n        output x "x"\n    }\n    when skipped "later"\n}\n'), sameNode("`rejected`, `skipped`"));
    assert.deepEqual(errors('gate g "Ok?" {\n    when approved {\n        step s by=llm\n    }\n    when rejected "the report names it"\n}\n'), []);
    assert.deepEqual(errors('gate g "Ok?" {\n    when rejected {\n        end "stop"\n    }\n}\n'), []);
    assert.deepEqual(errors('gate g "Ok?" {\n    when revise "ask again after the change"\n}\n'), []);
    assert.deepEqual(errors('gate g "Ok?"\n'), []);
    assert.deepEqual(errors('gate g "Ok?" {\n    when approved {\n        phase p {\n            step s by=llm\n        }\n    }\n    when rejected "no"\n}\n'), []);
    assert.deepEqual(errors('gate g "Ok?" {\n    when approved {\n        phase p\n    }\n    when rejected "no"\n}\n'), sameNode("`rejected`"));
    assert.deepEqual(errors('gate g "Ok?" {\n    when rejected "no"\n    when rejected "no"\n}\n'), [...sameNode("`rejected`"), "2 outcome `rejected` appears twice"]);
    assert.deepEqual(errors('gate g "Ok?" {\n    when "not a word"\n    when rejected "no"\n}\n'), [...sameNode("`rejected`"), "3 `when` needs an outcome word"]);
    const same = 'gate g "Q?" {\n    when rejected "one"\n}\n';
    assert.equal(runCheck(same).report.errors[0][2], 'put the step that the approval permits into `when approved { … }`, or stop at `when rejected { end "…" }`');
    const {report: draft} = check(path.join(skill, "flow.kdl"), skill, true);
    assert.deepEqual([messages(draft.errors), messages(draft.todos)], [[], ["`gate` forks no path: `approved` and `rejected` go on to the same node"]]);
  });

  test("validate and render refuse a finished flow whose approval permits nothing, and accept it with the approved step", () => {
    const flow = path.join(skill, "flow.kdl"), page = path.join(tmp, "page.html");
    const flowWith = (approved) => `skillflow 1.0\nstep test by=llm "Test in a copy."\ngate run "Did the user approve this run?" {\n${approved}\twhen rejected "the report names the gap"\n}\nstep summary by=llm "Report."\n`;
    fs.writeFileSync(flow, flowWith(""));
    assert.equal(cli(["validate", flow]).code, 1);
    assert.equal(cli(["render", flow, "-o", page]).code, 1);
    assert.equal(fs.existsSync(page), false);
    assert.equal(cli(["validate", "--draft", flow]).code, 0);
    fs.writeFileSync(flow, flowWith('\twhen approved {\n\t\tstep run-outside by=llm "Do the approved run."\n\t}\n'));
    assert.equal(cli(["validate", flow]).code, 0);
    assert.equal(cli(["render", flow, "-o", page]).code, 0);
  });

  test("every empty form of a when is an error, on a decide and on a gate; the hint is to delete it only where a decide keeps another outcome", () => {
    const bare = (body) => runCheck(body).report.errors.filter(([, message]) => message.endsWith("has no prose and no block"))
      .map(([line, , hint]) => [line, hint.startsWith("delete it") ? "delete" : "prose"]);
    assert.deepEqual(bare('decide d "Fix?" by=llm {\n    when yes {\n        step a by=llm\n    }\n    when no {}\n}\n'), [[6, "delete"]]);
    assert.deepEqual(bare('decide d "Fix?" by=llm {\n    when yes {\n        step a by=llm\n    }\n    when no {\n        /- step b by=llm\n    }\n}\n'), [[6, "delete"]]);
    assert.deepEqual(bare('decide d "Fix?" by=llm {\n    when yes\n    when no\n}\n'), [[3, "delete"], [4, "delete"]]);
    assert.deepEqual(bare('decide d "Fix?" by=llm {\n    when yes\n}\n'), [[3, "prose"]]);
    assert.deepEqual(bare('gate g "OK?" {\n    when rejected\n}\n'), [[3, "prose"]]);
    assert.deepEqual(bare('gate g "OK?" {\n    when approved\n    when rejected {\n        end "stop"\n    }\n}\n'), [[3, "prose"]]);
  });

  test("a decide with one when continues on an implied outcome; two outcomes are exhaustive", () => {
    assertError('context {\n    output r "r"\n}\ndecide d "Fix?" by=llm {\n    when yes {\n        step a by=llm {\n            output r\n        }\n    }\n}\n', "flow output `r` is not produced", 3);
    assert.deepEqual(runCheck('decide d "Stop?" by=llm {\n    when yes {\n        end "stop"\n    }\n}\nstep after by=llm\n').report.errors, []);
    assertError('decide d "Which?" by=llm {\n    when a {\n        end "a"\n    }\n    when b {\n        end "b"\n    }\n}\nstep after by=llm\n', "never runs", 10);
  });

  test("gate counts as human decision", () => {
    const {stats} = runCheck('gate g "Fine?"\ndecide d "Q?" by=llm {\n    when a "x"\n}\n');
    assert.equal(stats.decide, 2);
    assert.deepEqual(stats.by, {human: 1, llm: 1});
  });

  test("gate adds a level", () => {
    const nested = 'phase a {\n    phase b {\n        phase c {\n            gate g "Fine?" {\n                when no {\n                    step d by=llm\n                }\n            }\n        }\n    }\n}\n';
    const {report} = runCheck(nested);
    assert.deepEqual(report.warnings.map((w) => w[0]), [7]);
  });

  test("phase in when but not in catch", () => {
    const {report} = runCheck('decide mode "Which?" by=llm {\n    when a {\n        phase p {\n            step s by=llm\n        }\n    }\n}\n');
    assert.deepEqual(report.errors, []);
    assertError('step s by=llm {\n    catch {\n        phase p\n    }\n}\n', "`phase` is not allowed inside `catch`", 4);
  });

  test("render shows gate implied outcomes", () => {
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, 'skillflow 1.0\ngate ok "Fine?" {\n    when rejected {\n        end "stop"\n    }\n}\nstep s by=llm {\n    output d\n}\n');
    const out = path.join(tmp, "page.html");
    assert.equal(cli(["render", flow, "-o", out]).code, 0);
    const page = fs.readFileSync(out, "utf8");
    for (const text of ["approved", "revise", "implied", "rejected", "human"]) assert.ok(page.includes(text), text);
  });

  test("output name and duplicate input", () => {
    const body = 'context {\n    input a "x"\n    input a "y"\n    output notes "the notes"\n}\nstep s by=llm {\n    output notes\n}\n';
    const {report} = runCheck(body);
    assert.deepEqual(messages(report.errors), ["input `a` appears twice"]);
    assert.deepEqual(report.warnings, []);
  });

  test("version line may carry comment", () => {
    const {report} = runCheck("step x by=llm\n", "skillflow 1.0 // format\n");
    assert.deepEqual(report.errors, []);
  });

  test("unclear count ignores prose", () => {
    const {stats} = runCheck('// ❓ open (SKILL.md:1)\nstep x by=llm "// ❓ not a mark"\n');
    assert.equal(stats.unclear, 1);
  });

  test("a plain `// ?` marks an unclear place; `//?x` text and `// why?` do not", () => {
    const {stats} = runCheck('// ? open (SKILL.md:1)\n// why? not a mark\nstep x by=llm "ok"\n');
    assert.equal(stats.unclear, 1);
  });

  test("a `// ?` after a node warns and is not counted; one inside a string does not warn", () => {
    const {report, stats} = runCheck('step x by=llm "ok" // ? open (SKILL.md:1)\nphase p {\n    step y by=llm """\n        // ? quoted\n        """ // ❓ after\n} // ? closed\n');
    assert.equal(stats.unclear, 0);
    assert.deepEqual(report.warnings.map(([line, message]) => [line, message]).toSorted(([x], [y]) => x - y), [2, 6, 7].map((line) => [line, "a `// ?` mark after a node on the same line is not counted as an unclear place"]));
    const quoted = runCheck('step x by=llm "a // ? b" #"c // ? d"#\n');
    assert.deepEqual([quoted.report.warnings, quoted.stats.unclear], [[], 0]);
    const hidden = runCheck('step a by=llm /-"x // ? s" // ? m\nstep b by=llm /* c */ // ? m\nstep c by=llm \\ // ? m\n  "prose"\nstep d by=llm; // ? m\nstep e by=llm\n');
    assert.deepEqual([hidden.report.warnings.map(([line]) => line), hidden.stats.unclear], [[2, 3, 4, 6], 0]);
  });

  test("line skips multiline prose", () => {
    assertError('step x by=llm """\n    step inside prose\n    """\nstep x by=llm\n', "already used", 5);
  });

  test("a flow input and an earlier output satisfy an input", () => {
    const body = `\
            context {
                input tag "a tag"
            }
            step a by=llm {
                input tag
                output notes
            }
            step b by=llm {
                input notes
            }
            `;
    const {report} = runCheck(body);
    assert.deepEqual(report.errors, []);
  });

  test("depth warning and catch level", () => {
    const nested = 'phase a {\n    phase b {\n        phase c {\n            decide d "Q?" by=llm {\n                when yes {\n                    step e by=llm\n                }\n            }\n        }\n    }\n}\n';
    let {report} = runCheck(nested);
    assert.deepEqual(report.warnings.map((w) => w[0]), [7]);
    const handled = "phase a {\n    phase b {\n        phase c {\n            step d by=llm {\n                catch {\n                    step e by=llm\n                }\n            }\n        }\n    }\n}\n";
    ({report} = runCheck(handled));
    assert.deepEqual(report.warnings, []);
  });

  test("cli exit codes", () => {
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, "skillflow 1.0\nstep x by=nobody\n");
    const run = cli(["validate", flow]);
    assert.equal(run.code, 1);
    assert.ok(run.out.includes(`${flow}:2: error:`));
    assert.equal(cli(["validate", path.join(skill, "missing.kdl")]).code, 2);
    assert.equal(cli(["validate", flow, "--skill", path.join(skill, "scripts")]).code, 2);
  });

  test("draft: gaps are todo lines and exit 0, a wrong value stays an error, and render --draft marks the page until no gap is left; a strict run says --draft accepts them", () => {
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, 'skillflow 1.0\ncontext {\n    output post "the post"\n}\nstep draft "Write it."\ndecide publish {\n    when now\n}\ngate review\nstep run by=code file="scripts/missing.sh"\n');
    const strict = cli(["validate", flow]);
    assert.equal(strict.code, 1);
    assert.match(strict.out, /\n  next: all 7 errors are draft gaps: fix them by their hints, or run `validate --draft` while you sketch\n$/);
    const draft = cli(["validate", "--draft", flow]);
    assert.equal(draft.code, 0);
    assert.match(draft.out, /^OK \(draft\) /);
    assert.doesNotMatch(draft.out, /: error:/);
    assert.deepEqual([...draft.out.matchAll(/:(\d+): todo: /g)].map((m) => +m[1]), [3, 5, 6, 6, 7, 9, 10]);
    assert.match(draft.out, /\n  next: 7 todo items left; fill them, then run `validate` without --draft before sync\n$/);
    fs.writeFileSync(flow, "skillflow 1.0\nstep x by=nobody\n");
    assert.equal(cli(["validate", "--draft", flow]).code, 1);
    fs.writeFileSync(flow, 'skillflow 1.0\nstep draft "Write it."\n');
    const out = path.join(tmp, "draft.html");
    assert.equal(cli(["render", flow, "-o", out]).code, 1);
    assert.equal(fs.existsSync(out), false);
    assert.equal(cli(["render", "--draft", flow, "-o", out]).code, 0);
    const model = JSON.parse(/id="flow-model">([\s\S]*?)<\/script>/.exec(fs.readFileSync(out, "utf8"))[1]);
    assert.equal(model.draft, true);
    assert.deepEqual(model.errors, [{line: 2, message: "`step` needs an executor: add by=llm, by=code, or by=human"}]);
    fs.writeFileSync(flow, 'skillflow 1.0\nstep draft by=llm "Write it."\n');
    assert.equal(cli(["render", "--draft", flow, "-o", out]).code, 0);
    assert.equal(JSON.parse(/id="flow-model">([\s\S]*?)<\/script>/.exec(fs.readFileSync(out, "utf8"))[1]).draft, undefined);
  });

  test("render is deterministic and escaped", () => {
    const flow = path.join(skill, "flow.kdl");
    fs.writeFileSync(flow, exampleFlow().replace("Group the changes", "<script>alert(1)</script> Group the changes"));
    const pages = ["a.html", "b.html"].map((name) => {
      assert.equal(cli(["render", flow, "-o", path.join(tmp, name)]).code, 0);
      return fs.readFileSync(path.join(tmp, name), "utf8");
    });
    assert.equal(cli(["render", flow, "-o", path.join(skill, "page.html")]).code, 2);
    assert.equal(cli(["render", flow, "-o", flow]).code, 2);
    assert.equal(pages[0], pages[1]);
    assert.ok(!pages[0].includes("<script>alert"));
    const MODEL_COMMENTS_VIEWER_EDITOR_BOOT_DATA_IMPORT_MAP = 5;
    assert.equal(pages[0].match(/<script\b/g).length, MODEL_COMMENTS_VIEWER_EDITOR_BOOT_DATA_IMPORT_MAP);
    assert.ok(pages[0].includes('<script type="application/json" id="sf-comments">null</script>'));
    assert.doesNotMatch(pages[0], /<(script|link|img)[^>]+(src|href)=/);
    const raw = /<script type="application\/json" id="flow-model">([\s\S]*?)<\/script>/.exec(pages[0])[1];
    const model = JSON.parse(raw);
    assert.ok(raw.includes("\\u003cscript\\u003ealert(1)"));
    const names = [];
    const walk = (value) => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") {
        if (typeof value.name === "string") names.push(value.name);
        Object.values(value).forEach(walk);
      }
    };
    walk(model.flow);
    assert.ok(names.includes("collect-changes"));
    assert.ok("changelog" in model.data);
    assert.ok(model.example.flow);
  });

  const viewerFiles = [["viewer", VIEWER_PARTS], ["viewer-lib", VIEWER_LIBS]];

  test("viewer parts and libs are exactly the files in their folders", () => {
    for (const [dir, list] of viewerFiles) {
      const files = fs.readdirSync(path.join(SKILL, "assets", dir)).filter((name) => name.endsWith(".js"));
      assert.deepEqual([...list].sort(), files.sort(), dir);
      assert.equal(new Set(list).size, list.length, dir);
    }
  });

  test("each viewer part and lib parses on its own", () => {
    for (const [dir, list] of viewerFiles) for (const name of list) new vm.Script(fs.readFileSync(path.join(SKILL, "assets", dir, name), "utf8"), {filename: name});
  });

  test("the viewer function and each lib function start with the strict directive", () => {
    assert.match(viewerScript(), /^\/\*[^\n]*\*\/\n\(function \(\) \{\n {2}'use strict';\n/);
    for (const name of VIEWER_LIBS) assert.match(fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", name), "utf8"), /^\/\*[^\n]*\*\/\nconst sf\w+ = \(function \(\) \{\n {2}'use strict';\n/, name);
  });

  test("the viewer reads only names its libs export and calls no lib function by a bare name without an alias", () => {
    const code = VIEWER_LIBS.map((name) => fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", name), "utf8")).join("\n");
    const libs = vm.runInNewContext(`${code}; ({${[...code.matchAll(/^const (sf\w+)/gm)].map(([, name]) => name)}})`);
    const script = viewerScript();
    const read = [...script.matchAll(new RegExp(`\\b(${Object.keys(libs).join("|")})\\.(\\w+)`, "g"))];
    assert.ok(read.length > 10);
    for (const [, lib, name] of read) assert.ok(name in libs[lib], `${lib}.${name}`);
    const declared = new Set([...script.matchAll(/(?:var|function)\s+(\w+)|,\s*(\w+)\s*=/g)].map(([, a, b]) => a ?? b));
    for (const name of Object.values(libs).flatMap((lib) => Object.keys(lib)))
      if (new RegExp(`(?<![.\\w$])${name}\\s*\\(`).test(script)) assert.ok(declared.has(name), `${name} is called with no alias`);
  });

  test("viewer writes text only", () => {
    const script = viewerScript() + VIEWER_LIBS.map((name) => fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", name), "utf8")).join("");
    const WRITES_HTML_WHILE_SAVE_MAY_READ_OUTER_HTML = /innerHTML|outerHTML\s*=|insertAdjacentHTML|document\.write/;
    assert.doesNotMatch(script, WRITES_HTML_WHILE_SAVE_MAY_READ_OUTER_HTML);
  });

  test("render keeps saved comments: it writes over a page with none, and not over a page with some or with a block that does not parse", () => {
    const flow = path.join(skill, "flow.kdl"), out = path.join(tmp, "page.html");
    fs.writeFileSync(flow, exampleFlow());
    assert.equal(cli(["render", flow, "-o", out]).code, 0);
    assert.equal(cli(["render", flow, "-o", out]).code, 0);
    const fresh = fs.readFileSync(out, "utf8");
    const saved = (body) => fresh.replace(/(id="sf-comments">)null(<\/script>)/, (_, a, b) => a + body + b);
    const empty = saved('{"v":2,"comments":[]}');
    fs.writeFileSync(out, empty);
    assert.equal(cli(["render", flow, "-o", out]).code, 0);
    const two = saved('{"v":2,"comments":[{"id":"a"},{"id":"b"}]}');
    fs.writeFileSync(out, two);
    const run = cli(["render", flow, "-o", out]);
    assert.equal(run.code, 2);
    assert.match(run.err, /2 saved review comments/);
    assert.equal(fs.readFileSync(out, "utf8"), two);
    fs.writeFileSync(out, saved("{broken"));
    assert.match(cli(["render", flow, "-o", out]).err, /cannot be read/);
  });

  test("review comments guard storage and name nodes", () => {
    const script = viewerScript();
    const usesThatABrowserMayRefuse = script.split("\n").filter((line) => line.includes("localStorage"));
    assert.ok(usesThatABrowserMayRefuse.length >= 2, usesThatABrowserMayRefuse.join("\n"));
    for (const line of usesThatABrowserMayRefuse) assert.ok(line.includes("try {"), line);
    for (const f of ['kind="', 'name="', 'line="', 'lines="', "' status=\"'", "'<words>' + xml(", "'<quoted_kdl>' + xml(", "in review mode", "If the skill has no review mode, say so and stop.", "'<review flow=\"", "'<task>'"]) assert.ok(script.includes(f), f);
    for (const f of ["'Delete all'", "This cannot be undone."]) assert.ok(script.includes(f), f);
  });
});

describe("DocsTest", () => {
  test("review.md has an intent rule for every intent tag of the page", () => {
    const lib = fs.readFileSync(path.join(SKILL, "assets", "viewer-lib", "comments.js"), "utf8");
    const names = [...lib.split("var INTENT_NAMES")[0].matchAll(/\['([A-Z]\w+)', '/g)].map((m) => m[1]);
    const rules = fs.readFileSync(path.join(SKILL, "references", "review.md"), "utf8").split("## Intent rules")[1];
    assert.equal(names.length, 5, names.join(" "));
    for (const name of names) assert.match(rules, new RegExp(`^\\| ${name} \\|`, "m"), name);
  });
  test("help matches skill and scripts", () => {
    const helpText = fs.readFileSync(path.join(SKILL, "references", "help.md"), "utf8");
    const description = /^description: (.*)$/m.exec(fs.readFileSync(path.join(SKILL, "SKILL.md"), "utf8"))[1];
    for (const [, phrase] of description.matchAll(/"(skillflow[^"]*)"/g)) {
      if (phrase !== "skillflow") assert.ok(helpText.includes(`\`${phrase}\``), phrase);
    }
    const scripts = path.join(SKILL, "scripts");
    const BACKTICK_ALSO_ESCAPED_IN_A_TEMPLATE_LITERAL = /\\?`/g;
    const sources = fs.readdirSync(scripts, {recursive: true}).filter((n) => /\.m?js$/.test(n))
      .map((n) => fs.readFileSync(path.join(scripts, n), "utf8")).join("").replace(BACKTICK_ALSO_ESCAPED_IN_A_TEMPLATE_LITERAL, "");
    const table = helpText.split("## Common validator messages")[1];
    for (const [, cell] of table.matchAll(/^\| `([^`]+)`/gm)) {
      for (const fragment of cell.split(" … ")) {
        assert.ok(sources.includes(fragment.replace(/^[…` ]+|[…` ]+$/g, "")), fragment);
      }
    }
  });

  test("no kdl snippet in the skill's docs shows a bare when", () => {
    const BARE = /^\s*when [^\s"{}]+\s*(\{\s*\})?\s*$/;
    const docs = ["SKILL.md", ...fs.readdirSync(path.join(SKILL, "references")).filter((n) => n.endsWith(".md")).map((n) => `references/${n}`)];
    const snippets = docs.flatMap((file) => [...fs.readFileSync(path.join(SKILL, file), "utf8").matchAll(/```kdl\n([\s\S]*?)```/g)].map((m) => [file, m[1]]));
    snippets.push(...[...fs.readFileSync(path.join(SKILL, "assets", "help.html"), "utf8").matchAll(/<pre class="kdl">([\s\S]*?)<\/pre>/g)].map((m) => ["assets/help.html", m[1]]));
    assert.ok(snippets.filter(([file]) => file === "assets/help.html").length >= 10 && snippets.length > 15, "the snippet patterns no longer match the docs");
    assert.deepEqual(snippets.flatMap(([file, code]) => code.split("\n").filter((line) => BARE.test(line)).map((line) => `${file}: ${line.trim()}`)), []);
  });

  test("the prose style default and its chat notice are stated", () => {
    const read = (file) => fs.readFileSync(path.join(SKILL, file), "utf8").replace(/\s+/g, " ");
    assert.match(read("SKILL.md"), /\*\*Prose style\.\*\* Write the flow's quoted prose in ASD-STE100 with given-new flow.*say in chat that this is the default style and that the user can name another/);
    assert.match(read("references/authoring.md"), /Write prose in ASD-STE100 with given-new flow/);
    assert.match(read("flow.kdl"), /invariant by=llm "flow prose follows ASD-STE100 with given-new flow unless the user names another style; before reverse, author, sync, or review writes prose, the chat says so"/);
  });

  test("own flow, the reference example, holds no open question", () => {
    const run = cli(["validate", path.join(SKILL, "flow.kdl")]);
    assert.equal(run.code, 0);
    assert.match(run.out, /^OK /);
    assert.doesNotMatch(run.out, /warning/);
    assert.match(run.out, / · ❓ 0\b/);
  });
});

describe("MapTest", () => {
  test("map lists files, headings, and links", () => {
    const tmp = mkdtemp();
    try {
      write(path.join(tmp, "SKILL.md"), "# Demo\n\n## Workflow\n\nRun scripts/run.sh, then read references/gone.md.\nCopy the scaffold, then run scripts/build.ts.\n\n```bash\nrun <skill-dir>/scripts/run.sh\n# not a heading\n```\nSee https://x.io/scripts/web.sh and ../scripts/up.sh.\n");
      write(path.join(tmp, "scripts", "run.sh"), "echo 1\n");
      write(path.join(tmp, "assets", "page.html"), "<p>x</p>\n");
      write(path.join(tmp, "assets", "scaffold", "scripts", "build.ts"), "x\n");
      const {code, out} = cli(["map", tmp]);
      assert.equal(code, 0);
      assert.ok(out.includes("SKILL.md  12 lines"));
      assert.ok(out.includes("SKILL.md:9 -> scripts/run.sh\n"));
      assert.ok(!out.includes("not a heading"));
      assert.ok(!out.includes("web.sh"));
      assert.ok(!out.includes("up.sh"));
      assert.ok(out.includes("3: ## Workflow"));
      assert.ok(out.includes("assets/page.html  1 lines  [name and purpose only]"));
      assert.ok(out.includes("SKILL.md:5 -> scripts/run.sh\n"));
      assert.ok(out.includes("SKILL.md:5 -> references/gone.md  [not in skill]"));
      assert.ok(out.includes("SKILL.md:6 -> scripts/build.ts  [in assets/scaffold/]"));
    } finally { rm(tmp); }
  });
});

describe("RulesTest", () => {
  test("rules lists rule lines and failures", () => {
    const tmp = mkdtemp();
    try {
      write(path.join(tmp, "SKILL.md"), "# Demo\n\nNever  write into the skill.\nPlain line.\nAsk before you send, unless told.\nCopy the checklist into the task list.\n");
      write(path.join(tmp, "scripts", "run.sh"),
        "ok = 1\nraise SystemExit('ERROR: bad spec')\nsys.exit(0)\n" +
        "def save(out):\n    if not out.parent.is_dir():\n        raise ValueError('no folder')\n    out.write_text('x')\n");
      write(path.join(tmp, "assets", "t.md"), "never read\n");
      const {code, out} = cli(["rules", tmp]);
      assert.equal(code, 0);
      assert.deepEqual(out.split("\n").filter(Boolean), [
        "SKILL.md:3: Never write into the skill.",
        "SKILL.md:5: Ask before you send, unless told.",
        "SKILL.md:6: Copy the checklist into the task list.",
        "scripts/run.sh:2: raise SystemExit('ERROR: bad spec')",
        "scripts/run.sh:6: raise ValueError('no folder')  [under: if not out.parent.is_dir():]",
        "scripts/run.sh:7: out.write_text('x')  [write]",
        "3 rule lines, 2 failure lines, 1 write lines",
      ]);
    } finally { rm(tmp); }
  });

  test("rules finds JavaScript failures", () => {
    const tmp = mkdtemp();
    try {
      write(path.join(tmp, "SKILL.md"), "# Demo\n");
      write(path.join(tmp, "scripts", "run.mjs"),
        "const throwaway = 1;\nif (!ok) throw new Error(\"no input\");\nprocess.exit(0);\nprocess.exit(2);\n" +
        "process.exitCode = 1;\nprocess.exitCode = 0;\nthrow error;\n");
      const {code, out} = cli(["rules", tmp]);
      assert.equal(code, 0);
      assert.deepEqual(out.split("\n").filter(Boolean), [
        "scripts/run.mjs:2: if (!ok) throw new Error(\"no input\");",
        "scripts/run.mjs:4: process.exit(2);",
        "scripts/run.mjs:5: process.exitCode = 1;",
        "scripts/run.mjs:7: throw error;",
        "0 rule lines, 4 failure lines, 0 write lines",
      ]);
    } finally { rm(tmp); }
  });
});

describe("PortRegressionTest", () => {
  let tmp, skill;
  beforeEach(() => {
    tmp = mkdtemp();
    skill = path.join(tmp, "skill");
    write(path.join(skill, "SKILL.md"), "# demo\n");
  });
  afterEach(() => rm(tmp));
  const flow = (body) => { const file = path.join(skill, "flow.kdl"); write(file, "skillflow 1.0\n" + body); return file; };

  test("render refuses a dangling symlink into the skill folder", () => {
    const link = path.join(tmp, "out", "page.html");
    fs.mkdirSync(path.dirname(link));
    fs.symlinkSync(path.join(skill, "page.html"), link);
    const {code, err} = cli(["render", flow("step a by=llm\n"), "-o", link]);
    assert.equal(code, 2);
    assert.match(err, /the page must be outside the flow file and the skill folder; pass -o, e.g. -o /);
    assert.equal(fs.existsSync(path.join(skill, "page.html")), false);
  });

  test("render keeps data and tool names that are object members", () => {
    const file = flow("step a by=llm {\n    tools constructor __proto__\n    output toString\n}\nstep b by=llm {\n    input toString\n}\n");
    const {code} = cli(["render", file, "-o", path.join(tmp, "page.html")]);
    assert.equal(code, 0);
    const page = fs.readFileSync(path.join(tmp, "page.html"), "utf8");
    assert.match(page, /"constructor":\["n1"\]/);
    assert.match(page, /"__proto__":\["n1"\]/);
  });

  test("render gives the page the kind of each annotated tool", () => {
    const file = flow("step a by=llm {\n    tools (agent)reviewer (mcp)jira gh\n}\n");
    assert.equal(cli(["render", file, "-o", path.join(tmp, "page.html")]).code, 0);
    assert.match(fs.readFileSync(path.join(tmp, "page.html"), "utf8"), /"toolKinds":\{"jira":"mcp","reviewer":"agent"\}/);
    const plain = flow("step a by=llm {\n    tools gh\n}\n");
    assert.equal(cli(["render", plain, "-o", path.join(tmp, "plain.html")]).code, 0);
    assert.doesNotMatch(fs.readFileSync(path.join(tmp, "plain.html"), "utf8"), /"toolKinds"/);
  });

  test("map and rules skip a folder that cannot be listed", () => {
    const locked = path.join(skill, "locked");
    fs.mkdirSync(locked);
    fs.chmodSync(locked, 0o000);
    try {
      assert.equal(cli(["map", skill]).code, 0);
      assert.equal(cli(["rules", skill]).code, 0);
    } finally {
      const REMOVABLE_BY_AFTER_EACH = 0o755;
      fs.chmodSync(locked, REMOVABLE_BY_AFTER_EACH);
    }
  });

  test("a symlink loop is no file", () => {
    write(path.join(skill, "scripts", "keep.sh"), "");
    fs.symlinkSync("loop.sh", path.join(skill, "scripts", "loop.sh"));
    const {report} = check(flow('step a by=code file="scripts/loop.sh" "run loop.sh"\n'), skill);
    assert.match(messages(report.errors).join("\n"), /does not exist/);
  });

  test("prose length counts characters", () => {
    const {report} = check(flow(`step a by=llm "${"\u{1F600}".repeat(200)}"\n`), skill);
    assert.deepEqual(report.warnings, []);
  });

  test("an object member is no command", () => {
    const {code, err} = cli(["constructor", "x"]);
    assert.equal(code, 2);
    assert.match(err, /unknown command constructor/);
  });
});

describe("RefTest", () => {
  let tmp, skill;
  const SKILL_TEXT = [
    "# demo",
    "## Opening a session — orient first",
    "### 5. Verify and report",
    "### 3b. Mapping Review — a lighter mode",
    "| `no_silent_drop` | S3 | Never drop rows. |",
    "- [ ] Checkpoint-2 (internal) review",
    "- **Build**: the main mode.",
    "**Gate rules.** Ask once.",
    "> 5. Not sure — check the SoW",
    "Step S3 runs after S2; see S30 and S3-B.",
    "```",
    "## Hidden heading",
    "```",
    "```markdown",
    "- [ ] S9 Final review",
    "```",
    "### S30",
    "- **S3-B**: the short run.",
    "",
  ].join("\n");
  beforeEach(() => {
    tmp = mkdtemp();
    skill = path.join(tmp, "skill");
    write(path.join(skill, "SKILL.md"), SKILL_TEXT);
    write(path.join(skill, "scripts", "README.md"), "## Scripted\n");
  });
  afterEach(() => rm(tmp));
  const run = (body, dir = skill) => {
    const file = path.join(tmp, "flow.kdl");
    fs.writeFileSync(file, "skillflow 1.0\n" + dedent(body));
    return check(file, dir);
  };
  const noPlace = (report) => messages(report.warnings).filter((m) => m.includes("no defining place"));

  test("a ref at a defining place passes", () => {
    for (const ref of ["Opening a session", "Verify and report", "Mapping Review", "no_silent_drop", "Checkpoint-2", "checkpoint 2", "Build", "Gate rules.", "Not sure", "S9"]) {
      const {report} = run(`phase p ref="${ref}" {\n    step a by=llm\n}\n`);
      assert.deepEqual(report.errors, [], ref);
      assert.deepEqual(noPlace(report), [], ref);
    }
  });

  test("a mention, a similar label, or code is no defining place", () => {
    for (const ref of ["S30x", "S2", "Hidden heading", "Never drop rows", "orient first"]) {
      const {report} = run(`step a by=llm ref="${ref}"\n`);
      assert.deepEqual(noPlace(report), [`ref "${ref}" has no defining place in the skill`], ref);
    }
  });

  test("a later table cell, prose, and a longer label that starts the same are no defining place", () => {
    assert.equal(noPlace(run('step a by=llm ref="S3"\n').report).length, 1);
    assert.deepEqual(noPlace(run('step a by=llm ref="S30"\nstep b by=llm ref="S3-B"\n').report), []);
  });

  test("a label in Markdown under scripts/ or assets/ is a defining place: the file counts, not its folder", () => {
    write(path.join(skill, "assets", "template.md"), "## Report header\n");
    const {report, anchors} = run('step a by=llm ref="Scripted"\nstep b by=llm ref="Report header"\n');
    assert.deepEqual(noPlace(report), []);
    assert.deepEqual([anchors.Scripted, anchors["Report header"]], [["scripts/README.md:1"], ["assets/template.md:1"]]);
  });

  test("ref is allowed on every listed element and data names stay bare", () => {
    const {report, anchors} = run(`
      context {
          input census ref="Build" "the export"
          invariant ref="no_silent_drop" "rows stay"
      }
      phase p ref="Opening a session" {
          step a by=llm ref="Verify and report" {
              output matches "the matched rows" ref="Mapping Review"
          }
          decide d "Which?" by=llm ref="Not sure" {
              when x ref="Checkpoint-2" "pick x"
              when y {
                  end "nothing to pick"
              }
          }
          gate g "Ok?" ref="Gate rules."
      }
      `);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(anchors["Checkpoint-2"], ["SKILL.md:6"]);
  });

  test("repeated, empty, and long refs", () => {
    const repeated = run('phase p ref="S9" {\n    step a by=llm ref="s9"\n}\n').report;
    assert.deepEqual(repeated.errors.map(([line, m]) => [line, m]), [[3, 'ref "s9" is already used on line 2']]);
    assert.match(messages(run('step a by=llm ref=""\n').report.errors).join(), /quoted label/);
    assert.match(messages(run("step a by=llm ref=3\n").report.errors).join(), /quoted label/);
    const long = run('phase p ref="Opening a session — orient first" {\n    step a by=llm\n}\n').report;
    assert.deepEqual(noPlace(long), []);
    assert.deepEqual(messages(long.warnings), []);
    const longer = run(`step a by=llm ref="${"x".repeat(41)}"\n`).report;
    assert.match(messages(longer.warnings).join("\n"), /is long \(41 characters\)/);
  });

  test("no skill folder: refs are not searched", () => {
    const file = path.join(tmp, "flow.kdl");
    fs.writeFileSync(file, 'skillflow 1.0\nstep a by=llm ref="Nowhere"\n');
    const {report, anchors} = check(file, null);
    assert.deepEqual(report.warnings.map(([line, message]) => `${line} ${message}`), ["2 cannot check `ref=` labels without the target skill folder"]);
    assert.equal(anchors, null);
  });

  test("validate prints refs found/total, or the total without a skill folder, and nothing without refs", () => {
    const flow = path.join(tmp, "flow.kdl");
    fs.writeFileSync(flow, 'skillflow 1.0\nstep a by=llm ref="S9"\nstep b by=llm ref="Nowhere"\n');
    assert.match(cli(["validate", flow, "--skill", skill]).out, / · ❓ 0 · refs 1\/2\n  tools: /);
    assert.match(summary(check(flow, null).stats), / · ❓ 0 · refs 2\n/);
    fs.writeFileSync(flow, "skillflow 1.0\nstep a by=llm\n");
    assert.match(cli(["validate", flow, "--skill", skill]).out, / · ❓ 0\n  tools: -/);
  });

  test("other properties on data stay errors", () => {
    assert.match(messages(run("step a by=llm {\n    output x by=llm\n}\n").report.errors).join(), /unknown property `by` on `output`/);
  });

  test("the page carries refs and their places", () => {
    const flow = path.join(tmp, "flow.kdl"), page = path.join(tmp, "page.html");
    fs.writeFileSync(flow, 'skillflow 1.0\ncontext {\n    invariant ref="Build" "x"\n}\nstep a by=llm ref="S9" {\n    output m ref="Gate rules"\n}\nstep b by=llm {\n    input m\n}\n');
    assert.equal(cli(["render", flow, "--skill", skill, "-o", page]).code, 0);
    const model = JSON.parse(/<script type="application\/json" id="flow-model">(.*?)<\/script>/s.exec(fs.readFileSync(page, "utf8"))[1]);
    assert.equal(model.flow[0].ref, "S9");
    assert.deepEqual(model.data.m.refs, ["Gate rules"]);
    assert.equal(model.context.invariants[0].ref, "Build");
    assert.deepEqual(model.anchors, {Build: ["SKILL.md:7"], S9: ["SKILL.md:15"], "Gate rules": ["SKILL.md:8"]});
    assert.equal(model.data.Build, undefined);
  });
});

test("every test file that makes a temp folder removes it", () => {
  const leaks = fs.readdirSync(import.meta.dirname).filter((name) => name.endsWith(".test.mjs"))
    .filter((name) => { const text = fs.readFileSync(path.join(import.meta.dirname, name), "utf8"); return text.includes("mkdtempSync") && !text.includes("rmSync") && !text.includes('"./tmp.mjs"'); });
  assert.deepEqual(leaks, []);
});

describe("ColourTest", () => {
  const css = fs.readFileSync(path.join(SKILL, "assets", "viewer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const tokensOf = (selector) => Object.fromEntries([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, found]) => found.trim() === selector)
    .flatMap(([, , body]) => [...body.matchAll(/--([\w-]+):([^;]+)/g)].map(([, name, value]) => [name, value])));
  const light = tokensOf(":root"), themes = {light, dark: {...light, ...tokensOf(":root[data-theme=dark]")}};
  const EXECUTORS_ACCENT_AND_FAIL = ["accent", "llm", "code", "human", "fail"], DATA_ROLES = ["output", "input", "uses", "mentions"];

  const rgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const linear = (channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  const times = (matrix, vector) => matrix.map((row) => row.reduce((sum, factor, i) => sum + factor * vector[i], 0));
  const contrast = (a, b) => {
    const [dark, bright] = [a, b].map((colour) => times([[0.2126, 0.7152, 0.0722]], colour.map(linear))[0]).sort((x, y) => x - y);
    return (bright + 0.05) / (dark + 0.05);
  };
  const oklab = (light) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]],
    times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], light).map(Math.cbrt));
  const READERS_BY_MACHADO_2009 = {
    protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  };
  const distance = (reader, a, b) => {
    const [seenA, seenB] = [a, b].map((hex) => oklab(times(READERS_BY_MACHADO_2009[reader], rgb(hex).map(linear)).map((channel) => Math.min(1, Math.max(0, channel)))));
    return 100 * Math.hypot(...seenA.map((part, i) => part - seenB[i]));
  };
  const RECORDED_WORST_PAIR = {
    executorsAccentAndFail: {light: 7.1, dark: 5.6},
    withTheDataRoles: {light: 4.4, dark: 5.6},
    toldApartByTheTextOfTheRoleTag: {light: 3.6, dark: 2.9},
    accentAndUses: {light: 11.3, dark: 7.7},
  };
  const pairsCloserThan = (recorded, names) => Object.entries(themes).flatMap(([theme, tokens]) => Object.keys(READERS_BY_MACHADO_2009).flatMap((reader) =>
    names.flatMap((a, i) => names.slice(i + 1).filter((b) => distance(reader, tokens[a], tokens[b]) < recorded[theme]).map((b) => `${theme} ${reader} ${a}/${b}`))));

  test("each soft fill is mixed from the colour of its role, and a question has the colour of a human point", () => {
    const soft = Object.entries(light).filter(([name]) => name.endsWith("-soft") && name !== "ask-soft");
    assert.deepEqual(soft.map(([name]) => name).sort(), ["accent-soft", "code-soft", "fail-soft", "human-soft", "input-soft", "llm-soft", "output-soft"]);
    for (const [name, value] of soft) assert.equal(value, `color-mix(in srgb,var(--${name.slice(0, -"-soft".length)}) var(--soft-a),var(--surface))`);
    for (const [theme, tokens] of Object.entries(themes)) assert.deepEqual([tokens.ask, tokens["ask-soft"], tokens["llm-soft"]], ["var(--human)", "var(--human-soft)", light["llm-soft"]], theme);
  });

  test("each executor, the accent and fail are readable as text on their own soft fill: 4.5:1", () => {
    for (const [theme, tokens] of Object.entries(themes)) for (const name of EXECUTORS_ACCENT_AND_FAIL) {
      const share = parseFloat(tokens["soft-a"]) / 100, surface = rgb(tokens.surface), colour = rgb(tokens[name]);
      const ratio = contrast(colour, colour.map((channel, i) => channel * share + surface[i] * (1 - share)));
      assert.ok(ratio >= 4.5, `${theme} ${name}: ${ratio.toFixed(2)}`);
    }
  });

  test("protan and deutan readers tell the executors, the accent and fail apart, and the data roles from them", () => {
    assert.deepEqual(pairsCloserThan(RECORDED_WORST_PAIR.executorsAccentAndFail, EXECUTORS_ACCENT_AND_FAIL), []);
    assert.deepEqual(pairsCloserThan(RECORDED_WORST_PAIR.withTheDataRoles, [...EXECUTORS_ACCENT_AND_FAIL, ...DATA_ROLES]).filter((pair) => !pair.endsWith("human/output")), []);
    assert.deepEqual(pairsCloserThan(RECORDED_WORST_PAIR.toldApartByTheTextOfTheRoleTag, ["human", "output"]), []);
  });

  test("a uses ring does not read as a selection, which has the accent", () => {
    assert.deepEqual(pairsCloserThan(RECORDED_WORST_PAIR.accentAndUses, ["accent", "uses"]), []);
  });

  test("each corner radius of the viewer and the editor is one of the 5 steps, 0, or the 50% of a circle", () => {
    const steps = Object.keys(light).filter((name) => name.startsWith("r-"));
    assert.deepEqual(steps, ["r-xs", "r-sm", "r-md", "r-lg", "r-pill"]);
    for (const file of ["viewer.css", "editor/editor.css"])
      for (const [, value] of fs.readFileSync(path.join(SKILL, "assets", file), "utf8").matchAll(/border(?:-[a-z]+)*-radius:([^;}]+)/g))
        assert.match(value, /^(?:50%|calc\(var\(--r-\w+\) - \d+px\)|(?:0|var\(--r-(?:xs|sm|md|lg|pill)\))(?: (?:0|var\(--r-(?:xs|sm|md|lg|pill)\)))*)$/, file);
  });
});
