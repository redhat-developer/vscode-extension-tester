/**
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License", destination); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import Mocha from 'mocha';
import * as path from 'path';
import { VSBrowser } from '../browser';
import { exitCode, expandTestFiles, findMochaConfig, GlobalFixture, installGlobalFixtures, screenshotsReport, VSRunner } from '../suite/runner';
import { ReleaseQuality } from '../util/codeUtil';

/**
 * Writes a mocha YAML config with the given content into a fresh temp dir and returns its path.
 */
function writeMocharc(content: string, name = '.mocharc.yml'): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extester-runner-test-'));
	const file = path.join(dir, name);
	fs.writeFileSync(file, content, 'utf8');
	return file;
}

/**
 * Loads a mocha config file through VSRunner's private loader so the assertions target exactly
 * what `new Mocha(...)` receives.
 */
function loadMochaConfig(file: string): Mocha.MochaOptions {
	const runner = new VSRunner('/dev/null', '1.100.0', ReleaseQuality.Stable, file);
	return runner['mochaOptions'];
}

describe('VSRunner mocha config loading (YAML)', () => {
	const tmpDirs: string[] = [];

	afterEach(() => {
		for (const dir of tmpDirs.splice(0)) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	function mocharc(content: string, name?: string): string {
		const file = writeMocharc(content, name);
		tmpDirs.push(path.dirname(file));
		return file;
	}

	it('parses common mocha options from .mocharc.yml', () => {
		const file = mocharc(['timeout: 5000', 'require: ts-node/register', 'spec:', '  - out/**/*.js', 'bail: true', 'slow: 75', 'retries: 2', ''].join('\n'));
		const conf = loadMochaConfig(file);
		assert.deepStrictEqual(conf, {
			timeout: 5000,
			require: 'ts-node/register',
			spec: ['out/**/*.js'],
			bail: true,
			slow: 75,
			retries: 2,
		});
	});

	it('accepts the .yaml extension too', () => {
		const file = mocharc('timeout: 1234\n', '.mocharc.yaml');
		assert.deepStrictEqual(loadMochaConfig(file), { timeout: 1234 });
	});

	it('keeps YAML 1.2 scalar semantics (yes/on stay strings, like mocha itself)', () => {
		const file = mocharc('bail: yes\ncolor: on\nparallel: true\n');
		assert.deepStrictEqual(loadMochaConfig(file), { bail: 'yes', color: 'on', parallel: true });
	});

	it('honours YAML merge keys (<<) the same way mocha does', () => {
		const file = mocharc(['defaults: &defaults', '  timeout: 3000', '  retries: 1', '<<: *defaults', 'bail: true', ''].join('\n'));
		const conf = loadMochaConfig(file);
		assert.deepStrictEqual(conf, { defaults: { timeout: 3000, retries: 1 }, timeout: 3000, retries: 1, bail: true });
		assert.ok(!('<<' in conf), 'merge key must be applied, not kept as a literal "<<" key');
	});

	it('treats an empty config file as "no options" instead of failing', () => {
		const file = mocharc('');
		assert.deepStrictEqual(loadMochaConfig(file), {});
	});

	it('treats a comment-only config file as "no options" instead of failing', () => {
		const file = mocharc('# mocha options go here\n');
		assert.deepStrictEqual(loadMochaConfig(file), {});
	});

	it('rejects a multi-document YAML config when the config was passed explicitly', () => {
		const file = mocharc('timeout: 1000\n---\ntimeout: 2000\n');
		assert.throws(() => loadMochaConfig(file), /Failed to parse mocha configuration/);
	});

	it('still rejects malformed YAML when the config was passed explicitly', () => {
		const file = mocharc('timeout: [unclosed\n');
		assert.throws(() => loadMochaConfig(file), /Failed to parse mocha configuration/);
	});
});

describe('VSRunner mocha config loading (JavaScript, TypeScript and JSONC)', () => {
	const tmpDirs: string[] = [];
	const cwd = process.cwd();

	afterEach(() => {
		process.chdir(cwd);
		for (const dir of tmpDirs.splice(0)) {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	function mocharc(content: string, name: string): string {
		const file = writeMocharc(content, name);
		tmpDirs.push(path.dirname(file));
		return file;
	}

	const tsOptions = ['const options: { timeout: number; bail: boolean } = { timeout: 5000, bail: true };', 'export default options;', ''].join('\n');

	for (const name of ['.mocharc.ts', '.mocharc.cts', '.mocharc.mts']) {
		it(`loads the default export of ${name} with tsx`, () => {
			assert.deepStrictEqual(loadMochaConfig(mocharc(tsOptions, name)), { timeout: 5000, bail: true });
		});
	}

	it('loads a .mocharc.ts that assigns module.exports with export =', () => {
		const file = mocharc('const options: { slow: number } = { slow: 75 };\nexport = options;\n', '.mocharc.ts');
		assert.deepStrictEqual(loadMochaConfig(file), { slow: 75 });
	});

	it('loads .mocharc.cjs', () => {
		assert.deepStrictEqual(loadMochaConfig(mocharc('module.exports = { retries: 2 };\n', '.mocharc.cjs')), { retries: 2 });
	});

	it('loads the default export of .mocharc.mjs where Node.js can require ES modules', function () {
		if (!(process.features as { require_module?: boolean }).require_module) {
			this.skip();
		}
		assert.deepStrictEqual(loadMochaConfig(mocharc('export default { timeout: 7 };\n', '.mocharc.mjs')), { timeout: 7 });
	});

	it('applies MOCHA_GREP to a .mocharc.mjs with only named exports', function () {
		if (!(process.features as { require_module?: boolean }).require_module) {
			this.skip();
		}
		const file = mocharc('export const timeout = 7;\n', '.mocharc.mjs');
		process.env.MOCHA_GREP = 'foo';
		try {
			assert.deepStrictEqual(loadMochaConfig(file), { timeout: 7, grep: 'foo' });
		} finally {
			delete process.env.MOCHA_GREP;
		}
	});

	it('does not change the cached module export of a JavaScript config', () => {
		const file = mocharc('module.exports = { timeout: 3 };\n', '.mocharc.cjs');
		process.env.MOCHA_GREP = 'foo';
		try {
			loadMochaConfig(file);
		} finally {
			delete process.env.MOCHA_GREP;
		}
		assert.deepStrictEqual(require(file), { timeout: 3 });
	});

	it('names the skipped file first when an auto-discovered config cannot be loaded', () => {
		const dir = path.dirname(mocharc('{ "timeout": }\n', '.mocharc.jsonc'));
		process.chdir(dir);
		const logs: string[] = [];
		const log = console.log;
		console.log = (...args: unknown[]) => logs.push(args.join(' '));
		try {
			assert.deepStrictEqual(new VSRunner('/dev/null', '1.100.0', ReleaseQuality.Stable)['mochaOptions'], {});
		} finally {
			console.log = log;
		}
		assert.ok(
			logs.some((line) => line.startsWith(`Ignoring mocha configuration ${path.join(process.cwd(), '.mocharc.jsonc')}: Failed to parse`)),
			logs.join('\n'),
		);
	});

	it('uses the default export of a compiled ES module', () => {
		const file = mocharc('Object.defineProperty(exports, "__esModule", { value: true });\nexports.default = { timeout: 42 };\n', '.mocharc.js');
		assert.deepStrictEqual(loadMochaConfig(file), { timeout: 42 });
	});

	it('parses comments and trailing commas in .mocharc.jsonc', () => {
		const file = mocharc('{\n  // UI tests need time\n  "timeout": 20000,\n  "spec": ["out/**/*.test.js",],\n}\n', '.mocharc.jsonc');
		assert.deepStrictEqual(loadMochaConfig(file), { timeout: 20000, spec: ['out/**/*.test.js'] });
	});

	it('rejects malformed JSONC when the config was passed explicitly', () => {
		const file = mocharc('{ "timeout": }\n', '.mocharc.jsonc');
		assert.throws(() => loadMochaConfig(file), /Failed to parse mocha configuration .*ValueExpected at line 1/);
	});

	it('names tsx when a TypeScript config cannot be compiled', () => {
		const file = mocharc(tsOptions, '.mocharc.ts');
		process.chdir(path.dirname(file));
		assert.throws(() => loadMochaConfig(file), /Failed to load mocha configuration .*"tsx" could not be resolved/s);
	});

	it('rejects an unsupported extension when the config was passed explicitly', () => {
		const file = mocharc('timeout = 1\n', '.mocharc.toml');
		assert.throws(() => loadMochaConfig(file), /Unsupported mocha configuration file extension: .*\.ts, \.cts, \.mts/);
	});

	it('follows the lookup order of Mocha for the names Mocha supports', () => {
		const dir = path.dirname(mocharc('{}', '.mocharc.json'));
		process.chdir(dir);
		for (const name of ['.mocharc.jsonc', '.mocharc.yml', '.mocharc.yaml', '.mocharc.js', '.mocharc.cjs']) {
			fs.writeFileSync(path.join(dir, name), '');
			assert.strictEqual(findMochaConfig(), path.join(process.cwd(), name));
		}
	});

	it('finds .mocharc.ts and .mocharc.jsonc in the working directory', () => {
		const dir = path.dirname(mocharc('{}', '.mocharc.jsonc'));
		process.chdir(dir);
		assert.strictEqual(findMochaConfig(), path.join(process.cwd(), '.mocharc.jsonc'));
		fs.writeFileSync(path.join(dir, '.mocharc.ts'), tsOptions);
		assert.strictEqual(findMochaConfig(), path.join(process.cwd(), '.mocharc.ts'));
	});

	it('prefers a .mocharc.js over the .mocharc.ts it may be compiled from', () => {
		const dir = path.dirname(mocharc(tsOptions, '.mocharc.ts'));
		fs.writeFileSync(path.join(dir, '.mocharc.js'), 'module.exports = { timeout: 1 };\n');
		process.chdir(dir);
		assert.strictEqual(findMochaConfig(), path.join(process.cwd(), '.mocharc.js'));
		assert.deepStrictEqual(new VSRunner('/dev/null', '1.100.0', ReleaseQuality.Stable)['mochaOptions'], { timeout: 1 });
	});

	it('returns an explicit config path unchanged', () => {
		assert.strictEqual(findMochaConfig('custom/.mocharc.ts'), 'custom/.mocharc.ts');
	});
});

describe('expandTestFiles', () => {
	let dir: string;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extester-expand-'));
		// created out of alphabetical order on purpose
		for (const file of ['z.test.js', 'b/y.test.js', 'a.test.js', 'b/c.test.js', 'order-2.test.js', 'order-1.test.js']) {
			fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
			fs.writeFileSync(path.join(dir, file), '');
		}
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	/** glob patterns take forward slashes; results are made relative with forward slashes for the assertions */
	function expand(...patterns: string[]): string[] {
		const base = dir.split(path.sep).join('/');
		return [...expandTestFiles(patterns.map((p) => `${base}/${p}`))].map((file) => path.relative(dir, file).split(path.sep).join('/'));
	}

	it('loads the files of a pattern in alphabetical order', () => {
		assert.deepStrictEqual(expand('**/*.test.js'), ['a.test.js', 'b/c.test.js', 'b/y.test.js', 'order-1.test.js', 'order-2.test.js', 'z.test.js']);
	});

	it('keeps the order of the patterns and loads each file once', () => {
		assert.deepStrictEqual(expand('order-2.test.js', 'order-1.test.js', '*.test.js'), ['order-2.test.js', 'order-1.test.js', 'a.test.js', 'z.test.js']);
	});
});

describe('screenshotsReport', () => {
	let dir: string;

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extester-screenshots-test-'));
	});

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('points to the screenshots folder when screenshots were captured', () => {
		fs.writeFileSync(path.join(dir, 'failed test.png'), '');
		assert.strictEqual(screenshotsReport(dir), `INFO: Screenshots of failures can be found in: ${dir}`);
	});

	it('does not advertise a folder that was never created (#2073)', () => {
		const missing = path.join(dir, 'screenshots', '20250918T180621');
		const report = screenshotsReport(missing);
		assert.ok(!report.includes(missing), report);
		assert.match(report, /No screenshots of failures were captured/);
	});

	it('does not advertise an empty screenshots folder', () => {
		assert.match(screenshotsReport(dir), /No screenshots of failures were captured/);
	});

	it('points to the summary of the failure reports after a blank line', () => {
		fs.writeFileSync(path.join(dir, 'failed test.png'), '');
		const summary = path.join(dir, 'failures.json');
		assert.strictEqual(
			screenshotsReport(dir, summary),
			`INFO: Screenshots of failures can be found in: ${dir}\n\nINFO: Machine-readable reports of failures are listed in: ${summary}`,
		);
	});
});

describe('VSBrowser.quit without a session', () => {
	it('is a no-op when the browser never started (#2073)', async () => {
		const errors: unknown[][] = [];
		const originalError = console.error;
		console.error = (...args: unknown[]) => errors.push(args);
		try {
			await new VSBrowser('1.100.0', ReleaseQuality.Stable).quit();
		} finally {
			console.error = originalError;
		}
		assert.deepStrictEqual(errors, []);
	});
});

describe('installGlobalFixtures', () => {
	let calls: string[];
	let errors: unknown[][];
	let originalError: typeof console.error;

	beforeEach(() => {
		calls = [];
		errors = [];
		originalError = console.error;
		console.error = (...args: unknown[]) => errors.push(args);
	});

	afterEach(() => {
		console.error = originalError;
	});

	/** Track the call order, optionally failing with the given message */
	function step(name: string, failWith?: string): () => Promise<void> {
		return async () => {
			calls.push(name);
			if (failWith) {
				throw new Error(failWith);
			}
		};
	}

	/** Run a nested Mocha instance with fake workbench callbacks and a single passing test, unless `withTest` is false */
	async function run(options: Mocha.MochaOptions, workbench = { setup: step('workbench setup'), teardown: step('workbench teardown') }, withTest = true) {
		// the base reporter prints nothing, keeping the nested run out of the outer reporter's output
		const mocha = new Mocha({ ...options, reporter: Mocha.reporters.Base });
		if (withTest) {
			mocha.suite.addTest(
				new Mocha.Test('test', () => {
					calls.push('test');
				}),
			);
		}
		const state = installGlobalFixtures(mocha, workbench);
		const failures = await new Promise<number>((resolve) => mocha.run(resolve));
		return { failures, state, code: exitCode(failures, state) };
	}

	it('starts the workbench before the user fixtures and shuts it down after them, sharing the context', async () => {
		const globalSetup: GlobalFixture = async function (this: { shared?: string }) {
			calls.push('user setup');
			this.shared = 'value';
		};
		const globalTeardown: GlobalFixture = async function (this: { shared?: string }) {
			calls.push(`user teardown ${this.shared}`);
		};
		const { code } = await run({ globalSetup, globalTeardown });
		assert.deepStrictEqual(calls, ['workbench setup', 'user setup', 'test', 'user teardown value', 'workbench teardown']);
		assert.strictEqual(code, 0);
	});

	it('still shuts down the workbench and fails the run when the workbench does not start', async () => {
		const { failures, state, code } = await run(
			{ globalTeardown: step('user teardown') },
			{ setup: step('workbench setup', 'VS Code did not start'), teardown: step('workbench teardown') },
		);
		assert.deepStrictEqual(calls, ['workbench setup', 'user teardown', 'workbench teardown']);
		assert.strictEqual(failures, 1);
		assert.match(String(state.setupError), /VS Code did not start/);
		assert.strictEqual(code, 1);
	});

	it('still shuts down the workbench and fails the run when a user setup fixture throws', async () => {
		const { failures, code } = await run({ globalSetup: [step('user setup', 'setup failed'), step('second user setup')] });
		assert.deepStrictEqual(calls, ['workbench setup', 'user setup', 'workbench teardown']);
		assert.strictEqual(failures, 1);
		assert.strictEqual(code, 1);
	});

	it('fails the run when the setup fails and there is no test to report it', async () => {
		const { failures, state, code } = await run({ globalSetup: step('user setup', 'setup failed') }, undefined, false);
		assert.deepStrictEqual(calls, ['workbench setup', 'user setup', 'workbench teardown']);
		assert.strictEqual(failures, 0);
		assert.ok(state.setupFailed);
		assert.strictEqual(code, 1);
	});

	it('runs the remaining teardown fixtures and fails the run when a user teardown fixture throws', async () => {
		const { failures, state, code } = await run({ globalTeardown: [step('user teardown', 'teardown failed'), step('second user teardown')] });
		assert.deepStrictEqual(calls, ['workbench setup', 'test', 'user teardown', 'second user teardown', 'workbench teardown']);
		assert.strictEqual(failures, 0);
		assert.ok(state.teardownFailed);
		assert.strictEqual(code, 1);
		assert.match(String(errors[0]?.[1]), /teardown failed/);
	});

	it('fails the run when the workbench does not shut down', async () => {
		const { code } = await run({}, { setup: step('workbench setup'), teardown: step('workbench teardown', 'quit failed') });
		assert.deepStrictEqual(calls, ['workbench setup', 'test', 'workbench teardown']);
		assert.strictEqual(code, 1);
	});

	it('skips disabled user fixtures but still manages the workbench', async () => {
		const { code } = await run({
			globalSetup: step('user setup'),
			globalTeardown: step('user teardown'),
			enableGlobalSetup: false,
			enableGlobalTeardown: false,
		});
		assert.deepStrictEqual(calls, ['workbench setup', 'test', 'workbench teardown']);
		assert.strictEqual(code, 0);
	});
});
