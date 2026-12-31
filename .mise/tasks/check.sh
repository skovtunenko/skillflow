#!/usr/bin/env bash
#MISE description="Run the SkillFlow tests; CHECK_PART=2/6 runs the second of six parts, one file at a time"

set -euo pipefail

part="${CHECK_PART:-1/1}"
files=$(ls build/skillflow/tests/*.test.mjs site/build.test.mjs | awk -v part="${part%/*}" -v parts="${part#*/}" 'NR % parts == part % parts')
order=()
[ "$part" = 1/1 ] || order=(--one-by-one)
# shellcheck disable=SC2086
sh .mise/js.sh --test ${order[@]+"${order[@]}"} $files

sh .mise/js.sh .mise/scripts/check_plugins.mjs
