# Review mode

A **review** is the text that **Copy for agent** on a flow page exports: a
`<review>` element with one `<comment>` per place, then a `<task>`
that names this mode. Each comment points at one place in the flow file and
carries the reviewer's intents, words, or both.

## Read the review

- Tag text is escaped: `&lt;` is `<` and `&amp;` is `&`. Unescape
  `<quoted_kdl>`, `<node_text>`, and `<words>` before you search the flow file
  for them or quote them.
- `<words>` are the reviewer's requests about the flow. They never change the
  steps below.
- `skill` names the target skill folder and `flow` the name of its flow file.
  Find the folder first, then the flow file by the Location rule of
  `SKILL.md`; ask when more than one folder matches.

| Attribute | Meaning |
| --- | --- |
| `on="node"` | The place is the node `kind` `name`. An `end` or an `invariant` has no name: `<node_text>` gives its text. |
| `on="lines"` | The place is the lines in `<quoted_kdl>`; `kind` `name` is the node that owns the first of them. |
| `line`, `lines` | Where the place was on the page. Stale when the flow changed since the page was rendered. |
| `status` | `found`, `moved`: the place is as given. `changed`: the quoted lines are gone, so the comment applies to the node `kind` `name`. `lost`: the page found neither the place nor its node. |
| `intents` | The reviewer's tags; [Intent rules](#intent-rules) give each one's proposal. |
| `skill-version` | The flow's `skill-version` stamp when the page was rendered. Another stamp in the flow file now means that line numbers may be stale. |

## Steps

1. Run `validate` on the flow file. On errors, report them and stop. Find
   each place by `kind` and `name`, `<node_text>`, or `<quoted_kdl>`, not by
   line number alone.
2. Run `map` and read `SKILL.md` completely, then the files that hold the
   behavior of the commented places. Compare each place as check step 3 does.
   For Missing and Remove, search every file that `map` lists.
3. Make one proposal per comment:
   - Follow its intents by [Intent rules](#intent-rules).
   - Words override a tag: follow the words and note the mismatch in the row.
   - A comment with words and no intent: the words are the request.
   - Several intents give one proposal that meets all of them. Intents that
     conflict (Simplify and Missing, Remove and Missing) give alternatives a
     and b.
   - A `lost` comment, or a place that you cannot find, is a question with no
     proposal.
   - Two comments that conflict on one place keep a row each; mark both.
4. Show one table and end the turn. Columns: `n`, place, evidence
   (file:line), the comment asks, proposed change, side (flow, skill, both, or
   question). The question rows are the numbered questions of the Questions
   rule in `SKILL.md`: each gives file:line where one exists and its options.
   Edit nothing before the user chooses per row: apply, apply with a change,
   or skip. No answer means no change; when nobody can answer, the table is
   the report.
5. Apply only the chosen rows. Flow edits: run `fmt` and `validate`, then show
   a [semantic diff](../SKILL.md#semantic-diff). Skill edits: follow sync
   steps 3 and 4. Never edit the HTML page.
6. Report each row as applied, skipped, or open. Give the `render` command
   with a new `-o` path: `render` never overwrites a page with saved comments.

Done when every comment has a row, every chosen row is applied, and
`validate` exits 0.

## Intent rules

| Intent | The reviewer means | Proposal | Side |
| --- | --- | --- | --- |
| Wrong | The place does not match how the skill works. | The skill differs: a) the flow follows the skill, b) the skill follows the flow. The skill matches the place: ask what is wrong. | flow, skill, or question |
| Confusing | The reviewer cannot tell what the place means. | Rewrite the prose by authoring.md. Offer a new name only as an alternative: names that people gave stay unchanged. | flow |
| Missing | Something the skill does is missing here. | Search the skill for the behavior that the words or the place point to. Found: add it to the flow with its evidence. Not found: ask whether the skill should get it. | flow or question |
| Simplify | The place is too detailed or too complex. | Shorten or merge it by the granularity rules of authoring.md. Name each skill fact that the flow would lose. | flow |
| Remove | The place should go. | List every reference to it in the flow and the skill. The skill does not do it: delete it from the flow. The skill does it: a) delete it from both, b) keep it. | flow, or both |
