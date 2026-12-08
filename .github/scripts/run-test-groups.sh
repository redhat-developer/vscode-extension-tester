#!/usr/bin/env bash
# Runs UI test groups of tests/test-project one after another in one CI job.
#
# Used by template-suite.yaml, so the groups of a shard share the checkout, build and VS Code
# download. Each group runs in its own fresh VS Code session (ExTester wipes the user data dir
# on every launch), and a failing group does not stop the next one: the script fails at the end,
# with an error annotation per failed group and a ✅/❌/⏱️ list in the job summary.
#
# Between groups it keeps what the next group would otherwise spoil or inherit:
#   - ChromeDriver truncates chromedriver.log on every launch, so each group's log is kept as
#     chromedriver-<group>.log.
#   - Anything still running from the test resources folder (VS Code and ChromeDriver both live
#     there) belongs to a group that is over. A survivor would keep the user data dir locked on
#     Windows and fail the next group's settings wipe, so it is killed.
#   - Each group has a time limit of its own, so one hang costs that group only and not the job
#     timeout shared by the whole shard.
#
# Input (environment):
#   TEST_GROUPS            space-separated groups, each with a test:<group> script in tests/test-project
#   TEST_RESOURCES         ExTester's storage folder
#   GROUP_TIMEOUT_MINUTES  time limit of one group (default 20)
#   SHARD                  name shown in the job summary (default TEST_GROUPS)
#   CODE_VERSION           VS Code version, for the summary and annotations
#   RUNNER_OS, RUNNER_TEMP, GITHUB_STEP_SUMMARY  set by GitHub Actions
set -euo pipefail

GROUP_TIMEOUT_MINUTES="${GROUP_TIMEOUT_MINUTES:-20}"
SHARD="${SHARD:-$TEST_GROUPS}"
CODE_VERSION="${CODE_VERSION:-}"
script_dir="${BASH_SOURCE[0]%/*}"

resources="$TEST_RESOURCES"
if [[ "$RUNNER_OS" == "Windows" ]]; then
	resources=$(cygpath -u "$TEST_RESOURCES")
fi

kill_leftovers() {
	if [[ "$RUNNER_OS" == "Windows" ]]; then
		pwsh -NoProfile -File "$(cygpath -w "$script_dir/kill-leftover-processes.ps1")" || true
		return
	fi
	local pids
	if pids=$(pgrep -f -- "$TEST_RESOURCES/"); then
		# shellcheck disable=SC2086 # one PID per word
		echo "Killing leftover processes:" $pids
		# shellcheck disable=SC2086
		kill -9 $pids 2>/dev/null || true
		sleep 2
	fi
}

# Runs the command in "${cmd[@]}" for one group. On expiry of the time limit the group's VS Code
# and ChromeDriver are killed, which fails its pending WebDriver calls, and the test runner itself
# is killed if it is still there a minute later.
run_group() {
	local group=$1 pid watchdog status=0
	"${cmd[@]}" &
	pid=$!
	(
		for ((waited = 0; waited < GROUP_TIMEOUT_MINUTES * 60; waited++)); do
			sleep 1
			kill -0 "$pid" 2>/dev/null || exit 0
		done
		touch "${RUNNER_TEMP}/timed-out-$group"
		echo "::error title=Test group timed out::$group ran longer than ${GROUP_TIMEOUT_MINUTES} minutes on ${RUNNER_OS} with VS Code ${CODE_VERSION}"
		kill_leftovers
		for ((waited = 0; waited < 60; waited++)); do
			sleep 1
			kill -0 "$pid" 2>/dev/null || exit 0
		done
		kill -TERM "$pid" 2>/dev/null || true
		sleep 10
		kill -KILL "$pid" 2>/dev/null || true
	) &
	watchdog=$!
	wait "$pid" || status=$?
	wait "$watchdog" || true
	return "$status"
}

if [[ "$RUNNER_OS" == "Linux" ]]; then
	# Framework coverage: every Node process spawned from here (the ExTester/Mocha runner
	# included) dumps V8 coverage into this folder on exit. The dumps are merged into one report
	# by the `coverage` job in main.yml. Linux only - the merge needs identical absolute paths to
	# remap the dumps, and the ubuntu runners share them.
	export NODE_V8_COVERAGE="${RUNNER_TEMP}/v8-coverage"
fi

failed=""
echo "### 🧪 ${SHARD} on ${RUNNER_OS} (VS Code ${CODE_VERSION})" >>"$GITHUB_STEP_SUMMARY"
for group in $TEST_GROUPS; do
	echo "========== 🧪 $group =========="
	if [[ "$RUNNER_OS" == "Linux" ]]; then
		cmd=(xvfb-run --auto-servernum --server-args='-screen 0 1920x1080x24' npm run "test:$group" --workspace=extester-test)
	else
		cmd=(npm run "test:$group" --workspace=extester-test)
	fi
	if run_group "$group"; then
		echo "- ✅ $group" >>"$GITHUB_STEP_SUMMARY"
	elif [[ -e "${RUNNER_TEMP}/timed-out-$group" ]]; then
		echo "- ⏱️ $group (timed out after ${GROUP_TIMEOUT_MINUTES} minutes)" >>"$GITHUB_STEP_SUMMARY"
		failed+=" $group"
	else
		echo "::error title=Test group failed::$group failed on ${RUNNER_OS} with VS Code ${CODE_VERSION}"
		echo "- ❌ $group" >>"$GITHUB_STEP_SUMMARY"
		failed+=" $group"
	fi
	kill_leftovers
	if [[ -f "$resources/chromedriver.log" ]]; then
		mv -f "$resources/chromedriver.log" "$resources/chromedriver-$group.log" || echo "::warning::Could not keep the ChromeDriver log of $group"
	fi
done

if [[ -n "$failed" ]]; then
	echo "Failed groups:$failed"
	exit 1
fi
