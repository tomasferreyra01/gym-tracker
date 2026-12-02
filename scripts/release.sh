#!/usr/bin/env bash
# Publish main to GitHub Pages in one step.
#
# Pushes to main do not start the deploy workflow on this repository (GitHub records the push
# but emits no push event), so this script pushes and then starts the workflow explicitly.
# Usage: npm run release
set -euo pipefail

REPO="tomasferreyra01/gym-tracker"
SITE="https://tomasferreyra01.github.io/gym-tracker/"

cd "$(dirname "$0")/.."

branch="$(git branch --show-current)"
if [[ "$branch" != "main" ]]; then
  echo "release: switch to main first (current branch: $branch)" >&2
  exit 1
fi
if [[ -n "$(git status --porcelain)" ]]; then
  echo "release: the working tree has uncommitted changes; commit or discard them first" >&2
  exit 1
fi

echo "==> Checks"
npx tsc --noEmit
npm test -- --run

echo "==> Push main"
git push origin main

head_sha="$(git rev-parse HEAD)"
echo "==> Deploy $head_sha"
gh workflow run deploy.yml -R "$REPO" --ref main

# The run appears a few seconds after the dispatch; wait for the one built from this commit.
run_id=""
for _ in $(seq 1 30); do
  run_id="$(gh run list -R "$REPO" --workflow deploy.yml --branch main --limit 5 \
    --json databaseId,headSha --jq "[.[] | select(.headSha == \"$head_sha\")][0].databaseId // empty")"
  [[ -n "$run_id" ]] && break
  sleep 2
done
if [[ -z "$run_id" ]]; then
  echo "release: the deploy run did not appear; check https://github.com/$REPO/actions" >&2
  exit 1
fi

gh run watch "$run_id" -R "$REPO" --exit-status --interval 10 > /dev/null
echo "==> Live: $SITE"
