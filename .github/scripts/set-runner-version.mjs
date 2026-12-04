#!/usr/bin/env node
/**
 * set-runner-version.mjs
 *
 * Sets the ExTester Runner version in packages/extester-runner/package.json and in its
 * package-lock.json entry, and changes nothing else. Unlike `npm pkg set` followed by
 * `npm install --package-lock-only`, the result does not depend on the npm version on the
 * release runner, so no unrelated lockfile entries are rewritten on the way to main.
 *
 * Usage (from the repo root): RUNNER_VERSION=1.2.0 node .github/scripts/set-runner-version.mjs
 * RUNNER_VERSION must be X.Y.Z or X.Y.Z-SNAPSHOT.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const MANIFEST = 'packages/extester-runner/package.json';
const LOCKFILE = 'package-lock.json';
const LOCK_ENTRY = 'packages/extester-runner';

const version = process.env.RUNNER_VERSION ?? '';
if (!/^\d+\.\d+\.\d+(-SNAPSHOT)?$/.test(version)) {
	console.error(`set-runner-version: RUNNER_VERSION '${version}' is not X.Y.Z or X.Y.Z-SNAPSHOT`);
	process.exit(1);
}

// npm writes both files as JSON.stringify(data, null, 2) plus a newline.
function update(file, change) {
	const before = readFileSync(file, 'utf8');
	const data = JSON.parse(before);
	if (JSON.stringify(data, null, 2) + '\n' !== before) {
		throw new Error(`${file} is not formatted the way npm writes it; refusing to rewrite it`);
	}
	change(data);
	writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

update(MANIFEST, (manifest) => {
	manifest.version = version;
});
update(LOCKFILE, (lock) => {
	const entry = lock.packages?.[LOCK_ENTRY];
	if (!entry) {
		throw new Error(`${LOCKFILE} has no "${LOCK_ENTRY}" entry`);
	}
	entry.version = version;
});

console.log(`ExTester Runner version set to ${version}`);
