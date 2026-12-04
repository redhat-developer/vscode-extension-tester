#!/usr/bin/env bash
# Sets the release versions of the ExTester packages and updates package-lock.json.
#
# Used by both jobs of auto-release.yml: the build job makes the release commit with it, and
# the release job runs it again on the same base to check that the commit it was handed holds
# exactly this change and nothing else. It runs npm only to edit files, with no install scripts.
#
# Input (environment, each optional, X.Y.Z): EXTESTER_VERSION, PAGE_OBJECTS_VERSION, LOCATORS_VERSION
set -euo pipefail

SEMVER_RE='^[0-9]+\.[0-9]+\.[0-9]+$'
for VAR_NAME in EXTESTER_VERSION PAGE_OBJECTS_VERSION LOCATORS_VERSION; do
	VAL="${!VAR_NAME:-}"
	if [[ -n "$VAL" && ! "$VAL" =~ $SEMVER_RE ]]; then
		echo "Invalid version for ${VAR_NAME}: '${VAL}'. Expected X.Y.Z." >&2
		exit 1
	fi
done

if [[ -n "${EXTESTER_VERSION:-}" ]]; then
	npm pkg set version="$EXTESTER_VERSION" --prefix packages/extester
fi
if [[ -n "${PAGE_OBJECTS_VERSION:-}" ]]; then
	npm pkg set version="$PAGE_OBJECTS_VERSION" --prefix packages/page-objects
	npm pkg set "dependencies.@redhat-developer/page-objects=^${PAGE_OBJECTS_VERSION}" --prefix packages/extester
fi
if [[ -n "${LOCATORS_VERSION:-}" ]]; then
	npm pkg set version="$LOCATORS_VERSION" --prefix packages/locators
	npm pkg set "dependencies.@redhat-developer/locators=^${LOCATORS_VERSION}" --prefix packages/extester
fi

npm install --package-lock-only --ignore-scripts --no-audit --no-fund
