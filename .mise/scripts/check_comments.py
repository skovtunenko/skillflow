#!/usr/bin/env -S uv run --script
# /// script
# dependencies = ["pygments==2.21.1"]
# ///
"""Keep comments out of the body of the code that this repository runs.

A comment may stand only in the file header, before the first line of code. A test file has no header either.
.mise/comment-debt.json holds hashes of the older comments; that debt only shrinks.
.mise/comment-exempt.json holds, by reason, the path parts of the code that the rule leaves out.

check_comments.py               fail on a new comment, or on debt that is already paid
check_comments.py --lower       drop the paid debt from the file
check_comments.py --list PATH   print the comments that are left under PATH
"""

from __future__ import annotations

import argparse
import ast
import hashlib
import io
import json
import re
import subprocess
import sys
import tokenize
from collections import Counter
from collections.abc import Iterator
from pathlib import Path

from pygments.lexer import inherit, using
from pygments.lexers import BashLexer, CssLexer, GoLexer, HtmlLexer, JavascriptLexer, TypeScriptLexer
from pygments.token import Comment, Punctuation


class ArrowJavascriptLexer(JavascriptLexer):
    tokens = {"root": [(r"=>", Punctuation, "slashstartsregex"), inherit]}


class ArrowTypeScriptLexer(TypeScriptLexer):
    tokens = {"root": [(r"=>", Punctuation, "slashstartsregex"), inherit]}


class ArrowHtmlLexer(HtmlLexer):
    tokens = {"script-content": [(r"(?!<\s*/\s*script\s*>).+?(?=<\s*/\s*script\s*>)", using(ArrowJavascriptLexer)), inherit]}


DEBT = Path(".mise/comment-debt.json")
EXEMPT_PATH_PARTS_BY_REASON = Path(".mise/comment-exempt.json")
LEXERS = {
    ".sh": BashLexer,
    ".css": CssLexer,
    ".go": GoLexer,
    ".html": ArrowHtmlLexer,
    ".js": ArrowJavascriptLexer,
    ".mjs": ArrowJavascriptLexer,
    ".cjs": ArrowJavascriptLexer,
    ".ts": ArrowTypeScriptLexer,
    ".tsx": ArrowTypeScriptLexer,
}
TEST_FILE = re.compile(r"(?:^|/)test[_-][^/]*$|\.(?:test|suite)\.[^/.]+$")
SCRIPT_METADATA = re.compile(r"^# /// script\n(?:#.*\n)*?# ///$", re.MULTILINE)
DIRECTIVE = re.compile(
    r"(?:#|//|/\*|<!--)\s*(?:!|MISE\b|USAGE\b|/// |noqa\b|type: ignore|fmt: |ruff: |pragma: |nosec\b|shellcheck |eslint-|@ts-|biome-ignore|go:|[@#]__PURE__|# sourceMappingURL|SPDX-|@license)"
    r"|<!--[\w:.-]+-->|/\*[A-Z_]+\*/"
)


def python_comments(source: str, may_have_header: bool) -> Iterator[tuple[int, str]]:
    source = SCRIPT_METADATA.sub(lambda block: "\n" * block[0].count("\n"), source)
    tree = ast.parse(source)
    statements = tree.body[1:] if ast.get_docstring(tree) is not None else tree.body
    header_end = 0 if not may_have_header else statements[0].lineno if statements else sys.maxsize
    documented = (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef) + (() if may_have_header else (ast.Module,))
    for token in tokenize.generate_tokens(io.StringIO(source).readline):
        if token.type == tokenize.COMMENT and token.start[0] >= header_end:
            yield token.start[0], token.string
    for node in ast.walk(tree):
        if isinstance(node, documented) and ast.get_docstring(node) is not None:
            yield node.body[0].lineno, ast.get_source_segment(source, node.body[0]) or ""


def lexed_comments(source: str, suffix: str, may_have_header: bool) -> Iterator[tuple[int, str]]:
    in_header = may_have_header
    for offset, kind, text in LEXERS[suffix]().get_tokens_unprocessed(source):
        is_comment = kind in Comment and kind not in Comment.Preproc and kind not in Comment.Hashbang
        if is_comment and not in_header:
            yield source.count("\n", 0, offset) + 1, text
        elif not is_comment and kind not in Comment.Hashbang and text.strip():
            in_header = False


def body_comments(source: str, suffix: str, may_have_header: bool = True) -> list[tuple[int, str]]:
    found = python_comments(source, may_have_header) if suffix == ".py" else lexed_comments(source, suffix, may_have_header)
    return sorted(
        (first + index, line.strip())
        for first, text in found
        if not DIRECTIVE.match(text)
        for index, line in enumerate(text.splitlines())
        if line.strip()
    )


def key(line: str) -> str:
    return hashlib.sha256(line.encode()).hexdigest()[:8]


def suffix_of(path: Path) -> str | None:
    if path.suffix == ".py" or path.suffix in LEXERS:
        return path.suffix
    if path.suffix or not path.read_bytes().startswith(b"#!"):
        return None
    shebang = path.read_text(encoding="utf-8").splitlines()[0]
    return ".py" if "python" in shebang or "uv run" in shebang else ".js" if "node" in shebang else ".sh"


def code_files() -> Iterator[tuple[Path, str]]:
    exempt = [part for parts in json.loads(EXEMPT_PATH_PARTS_BY_REASON.read_text(encoding="utf-8")).values() for part in parts]
    listed = subprocess.run(
        ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"], check=True, capture_output=True, text=True
    ).stdout
    for name in sorted(set(filter(None, listed.split("\0")))):
        path = Path(name)
        if any(part in f"/{name}" for part in exempt) or path.is_symlink() or not path.is_file():
            continue
        suffix = suffix_of(path)
        if suffix:
            yield path, suffix


def compare(comments: list[tuple[int, str]], allowed: list[str]) -> tuple[list[tuple[int, str]], list[str]]:
    left = Counter(allowed)
    new = []
    for number, line in comments:
        if left[key(line)]:
            left[key(line)] -= 1
        else:
            new.append((number, line))
    return new, list(left.elements())


def command_line(arguments: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--lower", action="store_true")
    mode.add_argument("--list", metavar="PATH")
    return parser.parse_args(arguments)


def main(arguments: list[str]) -> int:
    options = command_line(arguments)
    current = {path.as_posix(): body_comments(path.read_text(encoding="utf-8"), suffix, not TEST_FILE.search(path.as_posix())) for path, suffix in code_files()}

    if options.list is not None:
        wanted = {name: comments for name, comments in current.items() if name.startswith(options.list) and comments}
        for name, comments in wanted.items():
            for number, line in comments:
                print(f"{name}:{number}: {line}")
        print(f"{sum(map(len, wanted.values()))} comment lines in {len(wanted)} files", file=sys.stderr)
        return 0

    debt = {name: keys.split() for name, keys in json.loads(DEBT.read_text(encoding="utf-8")).items()}
    results = {name: compare(current.get(name, []), debt.get(name, [])) for name in sorted({*current, *debt})}

    if options.lower:
        kept = {name: sorted((Counter(keys) - Counter(results[name][1])).elements()) for name, keys in debt.items()}
        DEBT.write_text(json.dumps({name: " ".join(keys) for name, keys in kept.items() if keys}, indent=0) + "\n", encoding="utf-8")
        return 0

    new = [f"- {name}:{number}: {line}" for name, (added, _) in results.items() for number, line in added]
    paid = [f"- {name}: {len(gone)}" for name, (_, gone) in results.items() if gone]
    if new:
        print("New comments in code bodies or in test files. Fix the cause, or let names, types and tests say it (AGENTS.md):", *new, sep="\n", file=sys.stderr)
        print(f"A moved file keeps its debt: rename its key in {DEBT}.", file=sys.stderr)
    if paid:
        print(f"Comments are gone but still in {DEBT}. Run `uv run .mise/scripts/check_comments.py --lower`:", *paid, sep="\n", file=sys.stderr)
    if new or paid:
        return 1
    print(f"No new comments in {len(current)} code files; {sum(map(len, debt.values()))} older lines left.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
