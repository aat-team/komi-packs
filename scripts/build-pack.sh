#!/usr/bin/env bash
# Builds the registry entry <id> into $OUT/<id>/, as the publish workflow publishes it.
#
# A code pack is built from its source at the reviewed commit, cloned next to the KOMI app
# (aat-team/komi-mobile, whose `komi-pack build` makes the file), as on a developer's machine:
# the pack's `file:../komi-mobile` dependency finds it there. A spec pack is its reviewed file.
#
#   WORK=<scratch dir> OUT=<dir> PACK_SOURCES_TOKEN=<token> bash scripts/build-pack.sh <id>
#
# PACK_SOURCES_TOKEN reads aat-team/komi-mobile and the private pack sources. LOCAL_REPOS=<dir>
# clones <dir>/<name> instead (a local trial run). BUILDER_REF picks the app's branch (main).
set -euo pipefail

id="${1:?usage: build-pack.sh <id>}"
work="${WORK:?WORK is not set}"
out="${OUT:?OUT is not set}"
field() { node scripts/registry.mjs field "$id" "$1"; }

rm -rf "${out:?}/$id"
mkdir -p "$out/$id" "$work"

if [[ "$(field kind)" == spec ]]; then
  cp "$(field file)" "$out/$id/"
  exit 0
fi

repo_url() {
  if [[ -n "${LOCAL_REPOS:-}" ]]; then
    echo "$LOCAL_REPOS/${1#*/}"
  else
    echo "https://x-access-token:${PACK_SOURCES_TOKEN:?PACK_SOURCES_TOKEN is not set}@github.com/$1.git"
  fi
}

builder="$work/komi-mobile"
if [[ ! -d "$builder" ]]; then
  git clone --quiet --branch "${BUILDER_REF:-main}" "$(repo_url aat-team/komi-mobile)" "$builder"
  (cd "$builder" && npm ci --no-audit --no-fund --ignore-scripts)
fi

repo="$(field source.repo)"
src="$work/${repo#*/}"
rm -rf "$src"
git clone --quiet "$(repo_url "$repo")" "$src"
git -C "$src" -c advice.detachedHead=false checkout --quiet "$(field source.commit)"
(cd "$src" && npm ci --no-audit --no-fund --ignore-scripts)

node "$builder/scripts/komi-pack.mjs" build "$src" --out "$out/$id"
echo "aat-team/komi-mobile@$(git -C "$builder" rev-parse HEAD)" > "$out/$id/BUILDER"
