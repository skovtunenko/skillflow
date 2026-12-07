# Vendored code

`bgotink-kdl/` is the KDL v2 parser `@bgotink/kdl` by Bram Gotink. It holds
the published ES module files that `index.js` imports, copied unchanged, with
no bundler. Node runs them as they are.

- Source: <https://www.npmjs.com/package/@bgotink/kdl>,
  <https://github.com/bgotink/kdl>
- Pin: [bgotink-kdl/PIN.json](bgotink-kdl/PIN.json) holds the version, the
  tarball URL, its `sha512` integrity, the `sha256` of each vendored file,
  and the pinned KDL 2.0.0 test suite with its result.
- License: MIT, [bgotink-kdl/LICENSE.md](bgotink-kdl/LICENSE.md)

## Check and update

The tool is `build/productivity/skillflow/vendor-kdl.mjs` in the source
repository. It uses Node built-in modules only and needs the network. Behind
an HTTP proxy, set `NODE_USE_ENV_PROXY=1`.

1. Run `node build/productivity/skillflow/vendor-kdl.mjs --outdated`. Stop if
   the pinned version is the latest.
2. Read the library's changelog for the new version.
3. Run `node build/productivity/skillflow/vendor-kdl.mjs --update`. It checks
   the tarball against the registry integrity, runs the KDL 2.0.0 test suite
   (at least 318 of 319 cases) and the SkillFlow tests, and replaces
   `bgotink-kdl/` only when both pass. If it fails, keep the pinned version.
4. Run `mise run check` and review the diff of `bgotink-kdl/`.
5. Apply the repository's skill version policy before sharing changed vendored
   files, then commit them and `PIN.json` with any required `metadata.version` raise.

`node build/productivity/skillflow/vendor-kdl.mjs --check` compares every
vendored file byte for byte with the pinned package.

## Vim engine

`codemirror-vim-core/` is the Vim engine `@replit/codemirror-vim-core` that
the editor's Vim mode uses (`assets/editor/vim-adapter.mjs`). It holds the
published ES module `vim.js` and its `LICENSE`, copied unchanged. `vim.js`
imports nothing: it takes a CodeMirror-like editor object as an argument, and
`vim-adapter.mjs` gives it one over the text field.

- Source: <https://www.npmjs.com/package/@replit/codemirror-vim-core>,
  <https://github.com/replit/codemirror-vim>
- Pin: [codemirror-vim-core/PIN.json](codemirror-vim-core/PIN.json) holds the
  version, the tarball URL, its `sha512` integrity, the `sha256` of each
  vendored file, and `source.commit`: the commit of the repository whose
  `vim.js` is the package's `vim.js`.
- License: MIT, [codemirror-vim-core/LICENSE](codemirror-vim-core/LICENSE)

The contract: `vim.js` reads names of its editor (`cm.NAME`) and of
CodeMirror (`CM.NAME`). The stand-in of `vim-adapter.mjs` gives each of these
names, or `vim.js` tests the name before use (`if (cm.NAME)`).

- `node build/productivity/skillflow/vendor-vim.mjs --contract [FILE]` checks
  the contract offline on FILE (default: the vendored `vim.js`). The test
  `vim-contract.test.mjs` runs it.
- `--check` compares the vendored files byte for byte with the pinned
  package, checks `source.commit`, and checks the contract.
- `--update [VERSION]` vendors VERSION (default: the latest) and fails if
  `vim.js` starts to import another module or breaks the contract. It prints
  the names that `vim.js` reads now and did not read before, and the
  declarations of upstream's `cm_adapter.ts` that were added, removed, or
  changed since the old `source.commit`. A `*` marks a name that the stand-in
  also gives: compare the stand-in with the upstream change. Then run the
  SkillFlow tests, `mise run check`, and follow steps 4 and 5 above.

Both `--check` and `--update` need `registry.npmjs.org`, `api.github.com`,
and `raw.githubusercontent.com`.
