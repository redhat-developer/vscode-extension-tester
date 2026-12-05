// Asks the project's installed ExTester (`extest resolve`) which VS Code
// version, release type and folders `extest setup-and-run` will use, and turns
// that into what only the action needs: the cache key, the cache paths, the
// artifact name and the step outputs. Runs with the project's working
// directory as cwd, reads the action inputs from environment variables and
// writes step outputs to $GITHUB_OUTPUT.
//
// ESM (.mjs) on purpose: the action runs from inside the repository it ships
// in, whose package.json has "type": "module".
import childProcess from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(path.join(process.cwd(), 'package.json'));

const input = (name) => (process.env[`EXTESTER_${name}`] ?? '').trim();

function setOutput(name, value) {
	const file = process.env.GITHUB_OUTPUT;
	// Multi-line form with a random delimiter: a value that contains a newline
	// cannot add or overwrite outputs.
	const delimiter = `EXTESTER_${crypto.randomUUID()}`;
	const line = `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
	if (file) {
		fs.appendFileSync(file, line);
	} else {
		process.stdout.write(line);
	}
}

/** The CLI of the project's installed vscode-extension-tester. */
function extestCli() {
	let dir;
	try {
		dir = path.dirname(require.resolve('vscode-extension-tester/package.json'));
	} catch {
		throw new Error('vscode-extension-tester is not installed in the working directory. Run `npm ci` (or your package manager) before this action.');
	}
	return path.join(dir, 'out', 'cli.js');
}

/** `extest resolve` with the action's inputs, parsed. */
function extestResolve(cli) {
	// --default_version max: when neither the input, CODE_VERSION nor the config
	// asks for a version, the action tests the newest VS Code the installed
	// ExTester supports, instead of extest's latest.
	const args = [cli, 'resolve', '--default_version', 'max'];
	const options = { storage: input('STORAGE'), code_version: input('VSCODE_VERSION'), type: input('VSCODE_TYPE'), config: input('CONFIG') };
	for (const [name, value] of Object.entries(options)) {
		if (value) {
			args.push(`--${name}`, value);
		}
	}
	// extest's last storage fallback is $TEST_RESOURCES, then the OS temp folder;
	// on a runner, keep it in runner.temp, outside the extension folder.
	const env = { ...process.env };
	env.TEST_RESOURCES ||= path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'test-resources');
	const result = childProcess.spawnSync(process.execPath, args, { env, encoding: 'utf8' });
	if (result.status === 0) {
		try {
			return JSON.parse(result.stdout);
		} catch {
			// fall through to the error below
		}
	}
	const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
	if (/unknown command 'resolve'/.test(output)) {
		const { version: installed } = require('vscode-extension-tester/package.json');
		throw new Error(
			`The ExTester action needs vscode-extension-tester 8.31.0 or newer (for \`extest resolve\`); the installed ${installed} does not have it.`,
		);
	}
	throw new Error(`extest resolve failed:\n${output}`);
}

function main() {
	const cli = extestCli();
	const resolved = extestResolve(cli);
	const { extesterVersion, vscodeVersion, type, storage, codeFolder, chromeDriverFolder } = resolved;
	if (!/^[\w.-]+$/.test(vscodeVersion)) {
		throw new Error(`Not a VS Code version: ${JSON.stringify(vscodeVersion)}`);
	}

	// The version handed to extest. Stable gets the resolved version, so a
	// release published between this step and the download cannot make extest
	// test a VS Code other than the one in the cache key and the output.
	// Insider keeps what was asked for: for insider `latest`, extest reads the
	// Chromium version from VS Code's main branch, which an insider version
	// number would not give it; the daily cache key bounds that gap to a day.
	// With nothing requested, insider runs latest: extest resolve applies
	// --default_version max to stable only.
	const codeVersion = type === 'stable' ? vscodeVersion : (resolved.requestedVersion ?? 'latest');

	// Insider builds change under the same version number, so their entry is
	// refreshed daily. Stable entries roll over monthly: Chrome for Testing can
	// publish a newer ChromeDriver patch for the same VS Code, and an exact key
	// hit never saves again, so a stale driver would otherwise be fetched anew
	// on every run until the VS Code version changes.
	const now = new Date().toISOString();
	const period = type === 'insider' ? now.slice(0, 10).replaceAll('-', '') : now.slice(0, 7).replaceAll('-', '');
	const key = ['extester', process.env.RUNNER_OS || process.platform, process.env.RUNNER_ARCH || process.arch, type, vscodeVersion, period].join('-');

	// The exact folders extest unpacks into, one list for the restore and the
	// save step: actions/cache hashes the paths into the cache version.
	const cachePaths = [codeFolder, chromeDriverFolder].map((p) => p.replaceAll('\\', '/')).join('\n');

	console.log(`ExTester ${extesterVersion}, VS Code ${type} ${resolved.requestedVersion ?? '(default)'} -> ${vscodeVersion}`);
	console.log(`Storage folder: ${storage}`);
	console.log(`Cache key: ${key}`);

	setOutput('vscode-version', vscodeVersion);
	setOutput('code-version', codeVersion);
	setOutput('vscode-type', type);
	setOutput('storage', storage.replaceAll('\\', '/'));
	setOutput('cache-key', key);
	setOutput('cache-paths', cachePaths);
	setOutput(
		'artifact-name',
		input('ARTIFACT_NAME') ||
			[
				'extester',
				process.env.GITHUB_JOB,
				process.env.RUNNER_OS,
				process.env.RUNNER_ARCH,
				type,
				vscodeVersion,
				`attempt${process.env.GITHUB_RUN_ATTEMPT || 1}`,
			]
				.filter(Boolean)
				.join('-')
				.replace(/[^\w.-]/g, '_'),
	);
}

try {
	main();
} catch (err) {
	console.log(`::error::${err.message}`);
	process.exit(1);
}
