// Resolves what the ExTester action needs before any download happens: the
// storage folder, the concrete VS Code version and the cache key. Runs with
// the project's working directory as cwd and reads the action inputs from
// environment variables. Writes step outputs to $GITHUB_OUTPUT.
// ESM (.mjs) on purpose: the action runs from inside the repository it ships
// in, whose package.json has "type": "module".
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
	const line = `${name}=${value}\n`;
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

/** extester.config.json, loaded the way the extest CLI loads it where that is available. */
async function loadConfig(extester, configPath) {
	try {
		const { loadConfig } = require(path.join(extester.dir, 'out', 'config.js'));
		return (await loadConfig(configPath || undefined)) ?? {};
	} catch (err) {
		if (configPath && fs.existsSync(configPath) === false) {
			throw new Error(`Config file not found: ${configPath}`, { cause: err });
		}
		// ExTester versions without extester.config.json support, or an unreadable file
		const file = configPath || 'extester.config.json';
		if (!fs.existsSync(file)) {
			return {};
		}
		try {
			return JSON.parse(fs.readFileSync(file, 'utf8'));
		} catch {
			return {};
		}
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

	// Same precedence as `extest setup-and-run`: CODE_VERSION env, then the
	// action input (passed as --code_version), then the config file, then max:
	// the newest VS Code the installed ExTester supports.
	const requested = process.env.CODE_VERSION || input('VSCODE_VERSION') || setup.vscodeVersion || run.vscodeVersion || 'max';
	const type = (input('VSCODE_TYPE') || setup.type || run.type || 'stable').toLowerCase();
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

	console.log(`ExTester ${extester.pjson.version}, VS Code ${type} ${requested} -> ${version}`);
	console.log(`Storage folder: ${storage}`);
	console.log(`Cache key: ${key}`);

	setOutput('extester-version', extester.pjson.version);
	setOutput('vscode-version', version);
	setOutput('requested-version', requested);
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
