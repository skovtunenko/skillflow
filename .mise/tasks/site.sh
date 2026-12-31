#!/usr/bin/env bash
#MISE description="Build the SkillFlow website into _site/"

set -euo pipefail

rm -rf _site
node site/build.mjs --skill skills/skillflow --license LICENSE --out _site
