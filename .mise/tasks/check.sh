#!/usr/bin/env bash
#MISE description="Check for new comments and run the SkillFlow tests"

set -euo pipefail

uv run --quiet --script .mise/scripts/check_comments.py

node --test "build/**/skillflow/tests/*.test.mjs" site/build.test.mjs

node .mise/scripts/check_plugins.mjs
