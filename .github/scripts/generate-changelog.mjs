#!/usr/bin/env node
/**
 * generate-changelog.mjs
 *
 * Generates a changelog from the git log between the previous release tag and HEAD,
 * sectioned by Conventional Commits prefixes.
 *
 * Usage:
 *   node .github/scripts/generate-changelog.mjs
 *     ExTester packages: changes since the latest v* tag, without runner commits.
 *     Writes CHANGELOG.md in the repo root.
 *
 *   node .github/scripts/generate-changelog.mjs --runner
 *     ExTester Runner: changes to packages/extester-runner since the previous runner-v* tag,
 *     without the release and next development iteration commits.
 *     Writes packages/extester-runner/CHANGELOG.md.
 *
 * Tags on HEAD itself are never picked as the previous tag, so running it on a checked out
 * release tag (re-publishing it) compares against the release before.
 *
 * Run it from the repo root. The settings are fixed per product on purpose: the script
 * takes no free-form input, so nothing a caller passes reaches git or the file system.
 */

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const PRESETS = {
	extester: {
		tagPrefix: 'v',
		path: '.',
		exclude: /\((extester-)?runner\)/,
		output: 'CHANGELOG.md',
	},
	runner: {
		tagPrefix: 'runner-v',
		path: 'packages/extester-runner',
		exclude: /^chore\(extester-runner\): (release|next development iteration)/,
		output: 'packages/extester-runner/CHANGELOG.md',
	},
};

const { values: opts } = parseArgs({ options: { runner: { type: 'boolean', default: false } } });
const preset = opts.runner ? PRESETS.runner : PRESETS.extester;

// Absolute path, so the script does not depend on PATH lookup. It runs on the Linux release
// runners; /usr/bin/git also exists on macOS with the Command Line Tools.
const GIT = '/usr/bin/git';
function git(...args) {
	try {
		return execFileSync(GIT, args, { encoding: 'utf8' });
	} catch (error) {
		// Fail the release instead of writing empty or wrong notes.
		const reason = error.code === 'ENOENT' ? `${GIT} not found` : (error.stderr?.trim() ?? error.message);
		console.error(`generate-changelog: git ${args.join(' ')} failed: ${reason}`);
		process.exit(1);
	}
}
const nonEmptyLines = (text) =>
	text
		.split('\n')
		.map((t) => t.trim())
		.filter(Boolean);
const FORMAT = '--pretty=format:%s by **%aN** in %H';

// The most recent release tag in the history of HEAD, other than the ones on HEAD itself (the
// release being published). Only reachable tags count, so a republish of an older release
// compares against the release before it, not a newer one.
const onHead = new Set(nonEmptyLines(git('tag', '--points-at', 'HEAD')));
const prevTag = nonEmptyLines(git('tag', '--merged', 'HEAD', '--sort=-creatordate', '--list', `${preset.tagPrefix}*`)).find((t) => !onHead.has(t)) ?? '';

console.log(`Comparing changes from ${prevTag || '(none)'} to HEAD`);

// Collect commit subjects; with no tags at all yet, take the whole history
let log = nonEmptyLines(git('log', prevTag ? `${prevTag}..HEAD` : 'HEAD', FORMAT, '--', preset.path))
	.filter((line) => !preset.exclude.test(line))
	.join('\n');

if (!log) {
	log = prevTag ? `No changes since ${prevTag}` : 'Initial release (first tag)';
}

// Conventional Commits: breaking change = "!" before the colon, e.g. "feat(scope)!: ..."
const BREAKING_RE = /^[a-z]+(\([^)]*\))?!:/;

function formatBreakingSection(lines) {
	const content = lines.filter((l) => BREAKING_RE.test(l));
	if (!content.length) return '';
	return `### ⚠️ Breaking\n${content.join('\n')}\n\n`;
}

function formatSection(lines, pattern, title) {
	const re = new RegExp(pattern, 'i');
	const content = lines.filter((l) => !BREAKING_RE.test(l) && re.test(l));
	if (!content.length) return '';
	return `### ${title}\n${content.join('\n')}\n\n`;
}

function formatOtherSection(lines) {
	const knownPrefixes = /^(feat|feature|fix|test|chore|refactor|internal|ci|docs|deps|dependencies|build)/;
	const content = lines.filter((l) => !BREAKING_RE.test(l) && !knownPrefixes.test(l));
	if (!content.length) return '';
	return `### 🧼 Other Changes\n${content.join('\n')}\n\n`;
}

const lines = log.split('\n');

const changelog = [
	"## What's Changed\n",
	formatBreakingSection(lines),
	formatSection(lines, '^feat|^feature', '🚀 Features'),
	formatSection(lines, '^fix', '🚫 Bugs'),
	formatSection(lines, '^test', '🔎 Tests'),
	formatSection(lines, '^chore|^refactor|^internal|^ci|^docs', '🔧 Maintenance'),
	formatSection(lines, '^deps|^dependencies|^build', '📦 Dependencies'),
	formatOtherSection(lines),
]
	.join('')
	.trimEnd();

writeFileSync(preset.output, changelog + '\n', 'utf8');
console.log(`Generated ${preset.output}`);
console.log(changelog);
