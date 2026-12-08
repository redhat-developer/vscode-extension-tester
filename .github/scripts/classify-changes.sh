#!/usr/bin/env bash
# Decides which Main CI jobs a change needs, from the paths it touches.
#
# Used by the `changes` job of main.yml. Jobs are gated here instead of path-filtering the
# workflow: a path-filtered workflow never reports the required "🚦 Status Check", which would
# block docs-only pull requests forever.
#   docs-site/**                -> nothing to test
#   action/**, the action's CI  -> nothing here, action.yml tests the GitHub Action
#   packages/extester-runner/** -> runner jobs only
#   anything else               -> all suites (the runner rides on the framework)
#
# Pull requests run the reduced suite matrix (oldest VS Code on Linux only). The full matrix
# (oldest VS Code on every OS, plus the hidden workbench smoke test) runs on pushes to main, on
# manual runs, and on pull requests that touch the locators, the supported VS Code range or
# dependencies (packages/extester/package.json) or the suite CI, the changes most likely to break
# on one OS + version combination.
#
# Input (environment): GITHUB_EVENT_NAME, GITHUB_OUTPUT (set by GitHub Actions), BEFORE (the
# push event's `before` commit). Needs the full history (fetch-depth: 0).
# Output (GITHUB_OUTPUT): core, runner, full - each true or false.
set -euo pipefail

write_outputs() {
	echo "core=$1 runner=$2 full=$3"
	{
		echo "core=$1"
		echo "runner=$2"
		echo "full=$3"
	} >>"$GITHUB_OUTPUT"
}

case "$GITHUB_EVENT_NAME" in
pull_request) base="HEAD^1" ;; # merge commit's first parent = base branch
push) base="${BEFORE:-}" ;;
*) base="" ;; # workflow_dispatch: run everything
esac
if [[ -z "$base" || "$base" == 0000000000000000000000000000000000000000 ]] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
	echo "No diff base available, running everything"
	write_outputs true true true
	exit 0
fi

core=false
runner=false
full=false
if [[ "$GITHUB_EVENT_NAME" == push ]]; then
	full=true
fi
while IFS= read -r file; do
	[[ -z "$file" ]] && continue
	case "$file" in
	docs-site/* | action/* | .github/workflows/action.yml | .github/actions/action-test-project/*) ;;
	packages/extester-runner/*) runner=true ;;
	packages/locators/* | packages/extester/package.json | \
		.github/workflows/main.yml | .github/workflows/template-suite.yaml | \
		.github/scripts/classify-changes.sh | .github/scripts/run-test-groups.sh | .github/scripts/kill-leftover-processes.ps1 | \
		.github/scripts/set-display-resolution.ps1)
		core=true
		runner=true
		full=true
		;;
	*)
		core=true
		runner=true
		;;
	esac
done < <(git diff --name-only "$base" HEAD)

write_outputs "$core" "$runner" "$full"
