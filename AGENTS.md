# Agent rules

- Use the `pr` skill for every pull request. If it is missing, run `kst sync` at the repository root with [Kasetto](https://kasetto.dev/). Title the pull request with what changed. For a release, use `<product> v<version> — <what changed>` with the product name from the README heading. Follow the skill’s template for the description.
- State a fact about the code in a name, a type or a test, not in a comment: a comment that explains odd behavior marks a defect to fix. A file header may say what the file is for and how a person uses it; a test file has no comment at all. Older comments are debt, not a model. `mise run check` fails on a new comment. Exempt: the paths in `.mise/comment-exempt.json`.
