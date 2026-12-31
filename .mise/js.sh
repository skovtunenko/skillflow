#!/bin/sh
# Starts a script in Bun, or in Node.js when Bun does not start: js.sh <script> [argument…]
# Runs test files the same way, each file in a process of its own: js.sh --test [--one-by-one] <file>…
set -eu

if bun --version >/dev/null 2>&1; then
  runtime=bun
elif node --version >/dev/null 2>&1; then
  runtime=node
else
  echo "js.sh: install Bun or Node.js" >&2
  exit 1
fi

[ "${1:-}" = "--test" ] || exec "$runtime" "$@"
shift

at_once=$(getconf _NPROCESSORS_ONLN)
if [ "${1:-}" = "--one-by-one" ]; then
  at_once=1
  shift
fi

[ "$runtime" = bun ] || exec node --test --test-concurrency="$at_once" "$@"

for file in "$@"; do
  case $file in /* | ./*) ;; *) file=./$file ;; esac
  printf '%s\0' "$file"
done |
  xargs -0 -n 1 -P "$at_once" sh -c 'out=$(bun test --timeout 600000 "$1" 2>&1) && code=0 || code=1; printf "%s\n" "$out"; exit "$code"' run-one-file
