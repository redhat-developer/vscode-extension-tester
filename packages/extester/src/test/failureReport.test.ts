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
import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { promisify } from 'util';
import type { Runnable } from 'mocha';
import type { WebDriver } from 'selenium-webdriver';
import {
	describeError,
	FailureReport,
	FailureReports,
	FailureSummary,
	findLocator,
	findPageObject,
	findPageObjectInCauses,
	SUMMARY_FILE,
} from '../suite/failureReport';
import pjson from '../../package.json';
import { endRun } from '../suite/runner';

/** The compiled modules the run in another process uses. */
const EXTESTER = path.resolve(__dirname, '..', 'extester');
const RUNNER_MODULE = path.resolve(__dirname, '..', 'suite', 'mocha', 'mochaAdapter');
const HOOK_SCREENSHOTS = path.resolve(__dirname, '..', 'suite', 'hookScreenshots');

/**
 * Runs Mocha on one test file with the failure reports of `extest`: `installFailureReports`,
 * `takeScreenshotsOfFailedHooks` and `endRun`, as `VSRunner` wires them, with stand-ins for
 * `VSBrowser` and its driver. The driver shows what `globalThis.screen` holds: a test sets it, and an
 * `afterEach` hook can clean it up. It fails to run scripts while the screen is `broken`, and never
 * answers while it is `hung`. A screenshot fails while the screen is `no screenshot`. Writes the exit
 * code and the output of the run to `<dir>/result.json`.
 * Arguments: path of Mocha, of ExTester, of the runner module, of the hook screenshots module, test
 * file, run folder.
 */
const RUNNER = `
const fs = require('fs');
const path = require('path');
const [mochaPath, extester, runnerModule, hookScreenshots, testFile, dir] = process.argv.slice(2);
// Mocha 12 exports Mocha as default, older versions as the module itself.
const Mocha = require(mochaPath).default ?? require(mochaPath);
const { VSBrowser } = require(extester);
const { installFailureReports } = require(runnerModule);
const { endRun } = require(path.join(path.dirname(runnerModule), '..', 'runReport'));
const screenshots = require(hookScreenshots);
screenshots.screenshotLimits.timeout = 300;
globalThis.screen = 'start';
const driver = {
	getCapabilities: async () => ({ getBrowserVersion: () => '142.0.1' }),
	executeScript: async () => {
		if (globalThis.screen === 'broken') throw new Error('no such window');
		if (globalThis.screen === 'hung') return new Promise(() => {});
		return { root: 'div.part.editor', inFrame: false, html: '<div>' + globalThis.screen + '</div>', truncated: false };
	},
};
const browser = {
	getReportsDir: () => path.join(dir, 'reports'),
	getScreenshotsDir: () => path.join(dir, 'screenshots'),
	get driver() { return driver; },
	takeScreenshot: async (name) => {
		if (globalThis.screen === 'no screenshot') throw new Error('screenshot failed');
		fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'screenshots', name + '.png'), '');
	},
};
VSBrowser._instance = browser;
const output = [];
const log = console.log;
console.log = (...args) => output.push(args.join(' '));
console.error = () => {};
const mocha = new Mocha({ reporter: function () {} });
mocha.addFile(testFile);
const reporting = installFailureReports(mocha, browser, '1.150.0', 'stable');
screenshots.takeScreenshotsOfFailedHooks(mocha.suite);
const passed = [];
const runner = mocha.run((failures) => {
	const code = endRun(failures, { setupFailed: false, teardownFailed: false }, reporting.reports, browser.getScreenshotsDir());
	fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify({ code, exitCode: process.exitCode, output, passed }));
	process.exit(0);
});
runner.on('pass', (test) => passed.push(test.fullTitle()));
reporting.attach(runner);
`;

describe('Failure reports', function () {
	describe('findLocator', function () {
		it('reads the locator of Selenium NoSuchElementError', function () {
			const error = new Error(
				'no such element: Unable to locate element: {"method":"css selector","selector":".monaco-list-row[aria-label=\\"x\\"]"}\n  (Session info: chrome=142.0)',
			);
			assert.deepStrictEqual(findLocator(error), { using: 'css selector', value: '.monaco-list-row[aria-label="x"]' });
		});

		it('reads the locator of a wait for an element', function () {
			const error = new Error('Waiting for element to be located By(xpath, .//div[contains(@class, "x")])\nWait timed out after 5012ms');
			assert.deepStrictEqual(findLocator(error), { using: 'xpath', value: './/div[contains(@class, "x")]' });
		});

		it('reads the locator of a wait up to the parenthesis that closes it', function () {
			const error = new Error('Waiting for element to be located By(css selector, .tab) (after opening editor)\nWait timed out after 5012ms');
			assert.deepStrictEqual(findLocator(error), { using: 'css selector', value: '.tab' });
			const unbalanced = new Error('Waiting for element to be located By(css selector, a:not(.x)\nWait timed out');
			assert.deepStrictEqual(findLocator(unbalanced), { using: 'css selector', value: 'a:not(.x' });
		});

		it('reads the locator of the cause of an error', function () {
			const cause = new Error('no such element: Unable to locate element: {"method":"xpath","selector":"//a"}');
			const error = Object.assign(new Error('Could not open the editor'), { cause });
			assert.deepStrictEqual(findLocator(error), { using: 'xpath', value: '//a' });
		});

		it('finds no locator in other errors', function () {
			assert.strictEqual(findLocator(new Error('expected 1 to equal 2')), undefined);
			assert.strictEqual(findLocator('a string'), undefined);
		});
	});

	describe('findPageObject', function () {
		it('finds the innermost page object frame, compiled and installed', function () {
			const stack = [
				'NoSuchElementError: no such element',
				'    at Object.throwDecodedError (/p/node_modules/selenium-webdriver/lib/error.js:523:15)',
				'    at async EditorView.openEditor (/p/node_modules/@redhat-developer/page-objects/out/components/editor/EditorView.js:62:9)',
				'    at async Context.<anonymous> (/p/out/ui-test/editor.test.js:20:5)',
			].join('\n');
			assert.deepStrictEqual(findPageObject(stack), {
				method: 'EditorView.openEditor',
				location: '/p/node_modules/@redhat-developer/page-objects/out/components/editor/EditorView.js:62:9',
			});
		});

		it('finds a frame without a function name, on Windows', function () {
			const stack = 'Error: x\n    at C:\\p\\packages\\page-objects\\out\\components\\Foo.js:1:2';
			assert.deepStrictEqual(findPageObject(stack), { location: 'C:\\p\\packages\\page-objects\\out\\components\\Foo.js:1:2' });
		});

		it('finds the page object in the stack of a cause, as of a wrapped Selenium wait timeout', function () {
			const timeout = new Error('Waiting for element to be located By(css selector, .x)');
			timeout.stack = 'TimeoutError: Waiting...\n    at listOnTimeout (node:internal/timers:581:17)';
			const wrapper = Object.assign(new Error('Could not find the section'), { cause: timeout });
			wrapper.stack =
				'Error: Could not find the section\n    at async ViewContent.getSection (/p/node_modules/@redhat-developer/page-objects/out/components/sidebar/ViewContent.js:40:13)';
			const outer = Object.assign(new Error('test failed'), { cause: wrapper });
			assert.deepStrictEqual(findPageObjectInCauses(outer)?.method, 'ViewContent.getSection');
			assert.strictEqual(findPageObjectInCauses(timeout), undefined);
		});

		it('finds no page object in a stack without one', function () {
			assert.strictEqual(findPageObject('Error: x\n    at Context.<anonymous> (/p/test.js:1:2)'), undefined);
			assert.strictEqual(findPageObject(undefined), undefined);
		});
	});

	describe('describeError', function () {
		it('keeps the expected and actual values of an assertion', function () {
			let error: unknown;
			try {
				assert.deepStrictEqual({ a: 1 }, { a: 2 });
			} catch (err) {
				error = err;
			}
			const described = describeError(error);
			assert.strictEqual(described.name, 'AssertionError');
			assert.deepStrictEqual([described.expected, described.actual], [{ a: 2 }, { a: 1 }]);
			assert.ok(described.stack);
		});

		it('describes a thrown value that is not an error', function () {
			assert.deepStrictEqual(describeError('oops'), { name: 'string', message: 'oops' });
		});
	});

	describe('in a Mocha run', function () {
		this.timeout(30_000);
		let folder: string;
		let dir: string;
		const longTitle = 'x'.repeat(300);

		before(async function () {
			folder = await fs.mkdtemp(path.join(os.tmpdir(), 'extester-failure-report-'));
			dir = path.join(folder, 'run');
			await fs.mkdirp(dir);
			await fs.writeFile(path.join(folder, 'runner.js'), RUNNER);
			const testFile = path.join(folder, 'sample.test.js');
			await fs.writeFile(
				testFile,
				[
					"const assert = require('assert');",
					"describe('Suite', function () {",
					"	afterEach(function () { globalThis.screen = 'cleaned up'; });",
					"	it('passes', function () {});",
					"	it('fails', function () { globalThis.screen = 'failed test'; assert.strictEqual(1, 2); });",
					'	it(\'fails with no driver\', function () { globalThis.screen = \'broken\'; throw new Error(\'Unable to locate element: {"method":"css selector","selector":".x"}\'); });',
					"	it('fails without screenshot', async function () { globalThis.screen = 'no screenshot'; throw new Error('failed'); });",
					"	it('fails with a hung driver', function () { globalThis.screen = 'hung'; throw new Error('failed'); });",
					"	it('runs after the hung driver', function () { globalThis.screen = 'fine'; });",
					"	it('times out', function (done) { globalThis.screen = 'waiting'; this.timeout(50); });",
					`	it('${longTitle}', function () { throw new Error('long'); });`,
					"	it('is the same', function () { globalThis.screen = 'first'; throw new Error('first'); });",
					"	it('is the same', function () { globalThis.screen = 'second'; throw new Error('second'); });",
					'	let attempts = 0;',
					"	it('is flaky', function () { this.retries(2); globalThis.screen = 'flaky'; if (++attempts < 2) throw new Error('flaky'); });",
					'});',
					"describe('Hooked', function () {",
					"	beforeEach('prepares', async function () { globalThis.screen = 'hook failed'; throw new Error('hook failed'); });",
					"	it('works', function () {});",
					'});',
				].join('\n'),
			);
			await promisify(execFile)(process.execPath, [
				path.join(folder, 'runner.js'),
				require.resolve('mocha'),
				EXTESTER,
				RUNNER_MODULE,
				HOOK_SCREENSHOTS,
				testFile,
				dir,
			]);
		});

		after(async function () {
			await fs.remove(folder);
		});

		function read(name: string): FailureReport {
			return fs.readJsonSync(path.join(dir, 'reports', `${name}.json`)) as FailureReport;
		}

		function result(): { code: number; exitCode: number; output: string[]; passed: string[] } {
			return fs.readJsonSync(path.join(dir, 'result.json'));
		}

		it('writes a report of a failed test, captured before the afterEach hooks of its suite', function () {
			const report = read('Suite fails');
			assert.strictEqual(report.type, 'test');
			assert.strictEqual(report.fullTitle, 'Suite fails');
			assert.deepStrictEqual(report.titlePath, ['Suite', 'fails']);
			assert.strictEqual(path.basename(report.file ?? ''), 'sample.test.js');
			assert.strictEqual(report.error.name, 'AssertionError');
			assert.deepStrictEqual([report.error.expected, report.error.actual], [2, 1]);
			assert.strictEqual(report.screenshot, path.join(dir, 'screenshots', 'Suite fails.png'));
			assert.deepStrictEqual(report.dom, { root: 'div.part.editor', inFrame: false, html: '<div>failed test</div>', truncated: false });
			assert.deepStrictEqual(report.environment, {
				vscodeVersion: '1.150.0',
				vscodeType: 'stable',
				extesterVersion: pjson.version,
				platform: process.platform,
				arch: process.arch,
				nodeVersion: process.version,
				chromiumVersion: '142.0.1',
			});
			assert.strictEqual(report.hook, undefined);
		});

		it('writes the report without a DOM snippet when the driver fails', function () {
			const report = read('Suite fails with no driver');
			assert.strictEqual(report.dom, undefined);
			assert.deepStrictEqual(report.locator, { using: 'css selector', value: '.x' });
			assert.ok(report.screenshot);
		});

		it('writes the report without a screenshot when the screenshot fails', function () {
			const report = read('Suite fails without screenshot');
			assert.strictEqual(report.screenshot, undefined);
			assert.strictEqual(report.dom?.html, '<div>no screenshot</div>');
		});

		it('gives up a capture that takes too long, keeps its screenshot, and goes on with the run', function () {
			const report = read('Suite fails with a hung driver');
			assert.strictEqual(report.dom, undefined);
			assert.strictEqual(report.screenshot, path.join(dir, 'screenshots', 'Suite fails with a hung driver.png'));
			assert.ok(result().passed.includes('Suite runs after the hung driver'), JSON.stringify(result().passed));
		});

		it('captures a test that timed out in the afterEach hook of the run', function () {
			const report = read('Suite times out');
			assert.match(report.error.message, /Timeout of 50ms exceeded/);
			assert.ok(report.screenshot);
			assert.strictEqual(report.dom?.html, '<div>cleaned up</div>');
		});

		it('cuts the names of the screenshot and the report to fit in a file name, and keeps them the same', function () {
			const names = fs.readdirSync(path.join(dir, 'reports')).filter((name) => name.startsWith('Suite xxx'));
			assert.strictEqual(names.length, 1);
			assert.ok(Buffer.byteLength(names[0]) <= 255, names[0]);
			const report = read(path.basename(names[0], '.json'));
			assert.strictEqual(report.screenshot, path.join(dir, 'screenshots', `${path.basename(names[0], '.json')}.png`));
			assert.ok(fs.existsSync(report.screenshot));
		});

		it('gives failures with the same title a screenshot and a report each', function () {
			const first = read('Suite is the same');
			const second = read('Suite is the same-2');
			assert.deepStrictEqual([first.error.message, first.dom?.html], ['first', '<div>first</div>']);
			assert.deepStrictEqual([second.error.message, second.dom?.html], ['second', '<div>second</div>']);
			assert.strictEqual(first.screenshot, path.join(dir, 'screenshots', 'Suite is the same.png'));
			assert.strictEqual(second.screenshot, path.join(dir, 'screenshots', 'Suite is the same-2.png'));
		});

		it('takes no screenshot of an attempt that Mocha retries', function () {
			assert.ok(result().passed.includes('Suite is flaky'));
			assert.ok(!fs.existsSync(path.join(dir, 'screenshots', 'Suite is flaky.png')));
			assert.ok(!fs.existsSync(path.join(dir, 'reports', 'Suite is flaky.json')));
		});

		it('writes a report of a failed hook, named after its screenshot, with the name of the hook', function () {
			const name = 'Hooked.before each hook prepares for works';
			const report = read(name);
			assert.strictEqual(report.type, 'hook');
			assert.strictEqual(report.hook, '"before each" hook: prepares');
			assert.strictEqual(report.hookTest, 'works');
			assert.strictEqual(report.error.message, 'hook failed');
			assert.strictEqual(report.screenshot, path.join(dir, 'screenshots', `${name}.png`));
			assert.strictEqual(report.dom?.html, '<div>hook failed</div>');
		});

		it('keeps the screenshots folder for screenshots', function () {
			assert.deepStrictEqual(
				fs.readdirSync(path.join(dir, 'screenshots')).filter((file) => !file.endsWith('.png')),
				[],
			);
		});

		it('lists every failure in a summary', function () {
			const summary = fs.readJsonSync(path.join(dir, 'reports', SUMMARY_FILE)) as FailureSummary;
			assert.deepStrictEqual(
				summary.failures.map((failure) => [failure.type, failure.fullTitle]),
				[
					['test', 'Suite fails'],
					['test', 'Suite fails with no driver'],
					['test', 'Suite fails without screenshot'],
					['test', 'Suite fails with a hung driver'],
					['test', 'Suite times out'],
					['test', `Suite ${longTitle}`],
					['test', 'Suite is the same'],
					['test', 'Suite is the same'],
					['hook', 'Hooked "before each" hook: prepares for "works"'],
				],
			);
			assert.ok(summary.failures.every((failure) => failure.report && fs.existsSync(failure.report)));
			assert.strictEqual(summary.environment.vscodeVersion, '1.150.0');
		});

		it('sets the exit code, then prints where the screenshots and the summary are', function () {
			const { code, exitCode, output } = result();
			assert.deepStrictEqual([code, exitCode], [1, 1]);
			assert.deepStrictEqual(output, [
				`\x1b[33mINFO: Screenshots of failures can be found in: ${path.join(dir, 'screenshots')}\x1b[0m`,
				'',
				`\x1b[33mINFO: Machine-readable reports of failures are listed in: ${path.join(dir, 'reports', SUMMARY_FILE)}\x1b[0m`,
				'',
			]);
		});
	});

	describe('FailureReports', function () {
		it('never throws, also for errors with a message or stack that is not text', async function () {
			const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'extester-failure-report-'));
			try {
				const reports = new FailureReports({
					dir: () => folder,
					screenshotsDir: () => folder,
					driver: () => {
						throw new Error('no driver');
					},
					vscodeVersion: '1.150.0',
					vscodeType: 'stable',
				});
				const error = Object.assign(new Error('x'), { message: null, stack: 42 });
				const runnable = { title: 't', titlePath: () => ['t'], fullTitle: () => 't', type: 'test' } as unknown as Runnable;
				const errors: unknown[] = [];
				const originalError = console.error;
				console.error = (...args: unknown[]) => errors.push(args);
				try {
					reports.recordError(runnable, error);
					await reports.capture(runnable, 't', false);
					const summary = reports.finish();
					assert.ok(summary);
					const report = fs.readJsonSync(path.join(folder, 't.json')) as FailureReport;
					assert.strictEqual(report.error.message, '');
					assert.strictEqual(report.error.stack, undefined);
				} finally {
					console.error = originalError;
				}
				assert.deepStrictEqual(errors, []);
			} finally {
				await fs.remove(folder);
			}
		});

		it('reports failures of the global fixtures that Mocha does not report', async function () {
			const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'extester-failure-report-'));
			const originalLog = console.log;
			try {
				const reports = new FailureReports({
					dir: () => folder,
					screenshotsDir: () => folder,
					driver: () => undefined,
					vscodeVersion: '1',
					vscodeType: 'stable',
				});
				console.log = () => {};
				const code = endRun(
					0,
					{ setupFailed: true, setupError: new Error('VS Code did not start'), teardownFailed: true, teardownErrors: [new Error('shutdown failed')] },
					reports,
					folder,
				);
				assert.strictEqual(code, 1);
				const summary = fs.readJsonSync(path.join(folder, SUMMARY_FILE)) as FailureSummary;
				assert.deepStrictEqual(
					summary.failures.map((failure) => [failure.type, failure.fullTitle, failure.message]),
					[
						['globalSetup', 'global setup', 'VS Code did not start'],
						['globalTeardown', 'global teardown', 'shutdown failed'],
					],
				);
				assert.strictEqual((fs.readJsonSync(path.join(folder, 'global setup.json')) as FailureReport).type, 'globalSetup');
			} finally {
				console.log = originalLog;
				process.exitCode = undefined;
				await fs.remove(folder);
			}
		});

		it('keeps the screenshot but not the DOM of a capture that was given up', async function () {
			const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'extester-failure-report-'));
			try {
				const driver = { getCapabilities: async () => ({ getBrowserVersion: () => '1' }), executeScript: async () => ({ html: 'next test' }) };
				const reports = new FailureReports({
					dir: () => folder,
					screenshotsDir: () => folder,
					driver: () => driver as unknown as WebDriver,
					vscodeVersion: '1',
					vscodeType: 'stable',
				});
				const runnable = { title: 't', titlePath: () => ['t'], fullTitle: () => 't', type: 'test' } as unknown as Runnable;
				const controller = new AbortController();
				controller.abort();
				await reports.capture(runnable, 't', true, controller.signal);
				reports.recordError(runnable, new Error('failed'));
				reports.finish();
				const report = fs.readJsonSync(path.join(folder, 't.json')) as FailureReport;
				assert.strictEqual(report.dom, undefined);
				assert.strictEqual(report.screenshot, path.join(folder, 't.png'));
			} finally {
				await fs.remove(folder);
			}
		});
	});
});
