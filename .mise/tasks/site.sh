#!/usr/bin/env bash
#MISE description="Build the SkillFlow website into _site/"

set -euo pipefail

rm -rf _site
sh .mise/js.sh site/build.mjs --skill skills/skillflow --license LICENSE --out _site
