// Resolves what the ExTester action needs before any download happens: the
// storage folder, the concrete VS Code version and the cache key. Runs with
// the project's working directory as cwd and reads the action inputs from
// environment variables. Writes step outputs to $GITHUB_OUTPUT.
// ESM (.mjs) on purpose: the action runs from inside the repository it ships
// in, whose package.json has "type": "module".
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

// The project's packages (vscode-extension-tester and its CommonJS config
// loader) are resolved from the working directory, not from the action.
const require = createRequire(path.join(process.cwd(), 'package.json'));

const input = (name) => (process.env[`EXTESTER_${name}`] ?? '').trim();

function setOutput(name, value) {
	const file = process.env.GITHUB_OUTPUT;
	// Multi-line form with a random delimiter: a value that contains a newline
	// (from CODE_VERSION or a matrix expression) cannot add or overwrite outputs.
	const delimiter = `EXTESTER_${crypto.randomUUID()}`;
	if (String(value).includes(delimiter)) {
		throw new Error(`Output ${name} contains its delimiter`);
	}
	const line = `${name}<<${delimiter}\n${value}\n${delimiter}\n`;
	if (file) {
		fs.appendFileSync(file, line);
	} else {
		process.stdout.write(line);
	}
}

/** The project's installed vscode-extension-tester, resolved from cwd. */
function extesterPackage() {
	try {
		const pjsonPath = require.resolve('vscode-extension-tester/package.json', { paths: [process.cwd()] });
		return { dir: path.dirname(pjsonPath), pjson: JSON.parse(fs.readFileSync(pjsonPath, 'utf8')) };
	} catch {
		throw new Error('vscode-extension-tester is not installed in the working directory. Run `npm ci` (or your package manager) before this action.');
	}
}

/** extester.config.json found the way extest finds it: from cwd up through the parent folders. */
function findConfigFile() {
	for (let dir = process.cwd(); ; dir = path.dirname(dir)) {
		const candidate = path.join(dir, 'extester.config.json');
		if (fs.existsSync(candidate)) {
			return candidate;
		}
		if (path.dirname(dir) === dir) {
			return undefined;
		}
	}
}

/**
 * extester.config.json, loaded by the installed ExTester's own loader (extends,
 * path checks and all). Its errors fail the step: a config extest cannot read
 * would otherwise give a cache key and storage folder extest does not use.
 */
async function loadConfig(extester, configPath) {
	const loader = path.join(extester.dir, 'out', 'config.js');
	if (fs.existsSync(loader)) {
		const { loadConfig } = require(loader);
		return (await loadConfig(configPath || undefined)) ?? {};
	}
	// ExTester versions without extester.config.json support in the CLI
	const file = configPath || findConfigFile();
	if (configPath && !fs.existsSync(configPath)) {
		throw new Error(`Config file not found: ${configPath}`);
	}
	if (!file) {
		return {};
	}
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (err) {
		throw new Error(`Invalid ${file}: ${err.message}`, { cause: err });
	}
}

function getJSON(url) {
	return new Promise((resolve, reject) => {
		https
			.get(url, { headers: { 'User-Agent': 'extester-action' }, timeout: 15_000 }, (res) => {
				if (res.statusCode !== 200) {
					res.resume();
					reject(new Error(`GET ${url} returned ${res.statusCode}`));
					return;
				}
				let body = '';
				res.setEncoding('utf8');
				res.on('data', (chunk) => (body += chunk));
				res.on('end', () => {
					try {
						resolve(JSON.parse(body));
					} catch (err) {
						reject(err);
					}
				});
			})
			.on('timeout', function () {
				this.destroy(new Error(`GET ${url} timed out`));
			})
			.on('error', reject);
	});
}

async function main() {
	const extester = extesterPackage();
	const config = await loadConfig(extester, input('CONFIG'));
	const setup = config.setup ?? {};
	const run = config.run ?? {};

	// Same precedence as `extest setup-and-run` (loadCodeVersion, codeStream in
	// cli.ts). Version: CODE_VERSION env, then the action input (passed as
	// --code_version), then the config file. Type: the input (passed as --type),
	// then the config file, then CODE_TYPE env. Only the version's last fallback
	// differs on purpose: max, the newest VS Code the installed ExTester supports,
	// instead of extest's latest.
	const requested = (process.env.CODE_VERSION || input('VSCODE_VERSION') || setup.vscodeVersion || run.vscodeVersion || 'max').trim();
	const type = (input('VSCODE_TYPE') || setup.type || run.type || process.env.CODE_TYPE || 'stable').trim().toLowerCase();
	if (!/^[\w.-]+$/.test(requested)) {
		throw new Error(`Not a VS Code version: ${JSON.stringify(requested)}`);
	}
	if (type !== 'stable' && type !== 'insider') {
		throw new Error(`vscode-type must be stable or insider, got: ${type}`);
	}

	const supported = extester.pjson.supportedVersions ?? {};
	let version = requested;
	if (requested.toLowerCase() === 'max') {
		version = supported['vscode-max'];
	} else if (requested.toLowerCase() === 'min') {
		version = supported['vscode-min'];
	} else if (requested === 'latest') {
		try {
			const releases = await getJSON(`https://update.code.visualstudio.com/api/releases/${type}`);
			version = releases[0];
		} catch (err) {
			console.log(`::warning::Could not resolve the latest VS Code ${type} version (${err.message}), the cache is keyed on today's date`);
		}
	}
	if (!version) {
		throw new Error(`Could not resolve VS Code version '${requested}' with vscode-extension-tester ${extester.pjson.version}`);
	}

	const storage = path
		.resolve(
			input('STORAGE') ||
				setup.storage ||
				run.storage ||
				process.env.TEST_RESOURCES ||
				path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'test-resources'),
		)
		.replaceAll('\\', '/');

	// Insider builds (and an unresolved latest) change under the same version
	// number, so their cache entry is refreshed daily.
	const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
	const daily = type === 'insider' || version === 'latest';
	const key = ['extester', process.env.RUNNER_OS || process.platform, process.env.RUNNER_ARCH || process.arch, type, version, daily ? today : '']
		.filter(Boolean)
		.join('-');

	// The version handed to extest. Stable gets the resolved version, so a
	// release published between this step and the download cannot make extest
	// test a VS Code other than the one in the cache key and the output.
	// Insider keeps what was asked for: for insider `latest`, extest reads the
	// Chromium version from VS Code's main branch, which an insider version
	// number would not give it. A release between the steps can still slip in
	// there, and the daily cache key keeps that window to a day.
	const codeVersion = type === 'stable' && version !== 'latest' ? version : requested;

	// One list for the restore and the save step: actions/cache hashes the
	// paths into the cache version, so two lists that drift apart never hit.
	const cachePaths = [`${storage}/VSCode-*`, `${storage}/Visual Studio Code*.app`, `${storage}/chromedriver-*`].join('\n');

	console.log(`ExTester ${extester.pjson.version}, VS Code ${type} ${requested} -> ${version}`);
	console.log(`Storage folder: ${storage}`);
	console.log(`Cache key: ${key}`);

	setOutput('vscode-version', version);
	setOutput('code-version', codeVersion);
	setOutput('cache-paths', cachePaths);
	setOutput('vscode-type', type);
	setOutput('storage', storage);
	setOutput('cache-key', key);
	setOutput(
		'artifact-name',
		input('ARTIFACT_NAME') ||
			['extester', process.env.GITHUB_JOB, process.env.RUNNER_OS, process.env.RUNNER_ARCH, type, version, `attempt${process.env.GITHUB_RUN_ATTEMPT || 1}`]
				.filter(Boolean)
				.join('-')
				.replace(/[^\w.-]/g, '_'),
	);
}

try {
	await main();
} catch (err) {
	console.log(`::error::${err.message}`);
	process.exit(1);
}
