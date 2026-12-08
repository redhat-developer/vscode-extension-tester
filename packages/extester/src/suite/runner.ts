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

import type { EditorProfile } from '../editor/types';
import * as fs from 'fs-extra';
import { globSync } from 'glob';
import * as yaml from 'js-yaml';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import Mocha from 'mocha';
import * as path from 'node:path';
import { logging } from 'selenium-webdriver';
import { VSBrowser } from '../browser';
import { CodeShortcut, createCodeShortcut } from '../util/codeShortcut';
import { CodeUtil, CustomPageObjectsOptions, ReleaseQuality, SeedFilesOptions } from '../util/codeUtil';
import { Coverage } from '../util/coverage';
import { registerTypeScript } from '../util/typescript';
import { FailureReports, setActiveFailureReports } from './failureReport';
import { captureFailure, takeScreenshotsOfFailedHooks, takeScreenshotsOfFailedTests } from './hookScreenshots';

// For some reason these properties are not yet included in @types/mocha,
// so we need to augment the MochaOptions interface ourselves.
declare module 'mocha' {
	interface MochaOptions {
		// https://legacy.mochajs.org/api/mocha#enableGlobalSetup
		enableGlobalSetup?: boolean;
		// https://legacy.mochajs.org/api/mocha#enableGlobalTeardown
		enableGlobalTeardown?: boolean;
		// https://legacy.mochajs.org/api/mocha#globalSetup
		globalSetup?: unknown;
		// https://legacy.mochajs.org/api/mocha#globalTeardown
		globalTeardown?: unknown;
	}
}

/** YAML 1.2 core schema plus merge keys, matching how mocha parses .mocharc.yml */
const MOCHARC_YAML_SCHEMA = yaml.CORE_SCHEMA.withTags(yaml.mergeTag);

/**
 * Compares test file paths by their characters, with forward slashes on every platform,
 * so the files sort the same way on Windows, macOS and Linux and in every locale.
 */
function compareTestFiles(a: string, b: string): number {
	const keyA = a.split(path.sep).join('/');
	const keyB = b.split(path.sep).join('/');
	if (keyA === keyB) {
		return 0;
	}
	return keyA < keyB ? -1 : 1;
}

/**
 * Expand test file glob patterns into the ordered set of files Mocha will load.
 * Patterns keep the order they are given in. The files one pattern matches load in
 * alphabetical order of their paths, because glob itself does not guarantee any order.
 * @param testFilesPattern glob patterns of test files, optionally wrapped in single quotes
 */
export function expandTestFiles(testFilesPattern: string[]): Set<string> {
	const testFiles = new Set<string>();
	for (const pattern of testFilesPattern) {
		const universalPattern = pattern.replace(/'/g, '');
		globSync(universalPattern)
			.sort(compareTestFiles)
			.forEach((file) => testFiles.add(file));
	}
	return testFiles;
}

/**
 * All module paths ExTester loads before running tests: the test files plus the custom locators, if any
 */
export function withLocators(testFiles: Iterable<string>, customPageObjects?: CustomPageObjectsOptions): string[] {
	const locatorsPath = customPageObjects?.locatorsPath;
	return locatorsPath ? [...testFiles, locatorsPath] : [...testFiles];
}

/**
 * Build the message printed after a failed run, pointing to the failure screenshots and reports.
 * Screenshots are only captured once VS Code is up (failed tests, or failed hooks wrapped
 * by ExTester), so failures before that (e.g. VS Code/ChromeDriver failing to start in the
 * root `before all` hook) leave no screenshots behind — advertising an empty folder there
 * sends users looking for files that were never written.
 * @param screenshotsDir folder the screenshots of this run are written to
 * @param summary path of the summary of the failure reports, if one was written
 * @returns message to print
 */
export function screenshotsReport(screenshotsDir: string, summary?: string): string {
	let hasScreenshots = false;
	try {
		hasScreenshots = fs.readdirSync(screenshotsDir).length > 0;
	} catch {
		// folder was never created: no screenshot was taken
	}
	const screenshots = hasScreenshots
		? `INFO: Screenshots of failures can be found in: ${screenshotsDir}`
		: 'INFO: No screenshots of failures were captured. Screenshots are taken only for failed tests and failed hooks imported from vscode-extension-tester while VS Code is running; see the errors above.';
	return summary ? `${screenshots}\n\nINFO: Machine-readable reports of failures are listed in: ${summary}` : screenshots;
}

/** A Mocha global setup or teardown fixture */
export type GlobalFixture = (this: object) => unknown;

/** Callbacks starting and stopping the VS Code workbench around the test run */
export interface WorkbenchLifecycle {
	setup: () => Promise<void>;
	teardown: () => Promise<void>;
}

/** Outcome of the global fixtures, filled in while Mocha runs them */
export interface GlobalFixturesState {
	/** whether starting the workbench or a user-provided global setup fixture failed */
	setupFailed: boolean;
	/** error thrown while starting the workbench or by a user-provided global setup fixture */
	setupError?: unknown;
	/** whether a user-provided global teardown fixture or the workbench shutdown failed */
	teardownFailed: boolean;
	/** errors thrown by user-provided global teardown fixtures and by the workbench shutdown */
	teardownErrors?: unknown[];
}

/**
 * Wrap the workbench lifecycle and the user-provided global fixtures into a single Mocha global
 * setup fixture and a single global teardown fixture.
 *
 * Mocha does not catch errors thrown by global fixtures on every supported version, and it stops
 * at the first failing one, so:
 * - errors from the setup are stored and rethrown from a root `before all` hook, failing the tests
 *   the same way a failed root hook would, while the teardown still runs
 * - each user-provided teardown fixture is isolated, and the workbench is always shut down last
 *
 * User-provided fixtures are skipped when disabled with `enableGlobalSetup` / `enableGlobalTeardown`,
 * the workbench fixtures always run.
 * @param mocha Mocha instance, with the user configuration already applied
 * @param workbench callbacks starting and stopping the workbench
 * @returns state of the fixtures, read once the run finishes
 */
export function installGlobalFixtures(mocha: Mocha, workbench: WorkbenchLifecycle): GlobalFixturesState {
	const state: GlobalFixturesState = { setupFailed: false, teardownFailed: false, teardownErrors: [] };
	const userSetupFixtures = userFixtures(mocha.options.globalSetup, mocha.options.enableGlobalSetup);
	const userTeardownFixtures = userFixtures(mocha.options.globalTeardown, mocha.options.enableGlobalTeardown);

	// the workbench starts before any user-provided fixture runs
	mocha.globalSetup(async function (this: object) {
		try {
			await workbench.setup();
			await runInSequence(userSetupFixtures, this);
		} catch (err) {
			state.setupFailed = true;
			state.setupError = err;
		}
	});

	// report a failed setup as a root hook failure, so that the tests fail and the teardown still runs
	mocha.suite.beforeAll('ExTester global setup', function () {
		if (state.setupFailed) {
			throw state.setupError;
		}
	});

	// user-provided fixtures can still interact with the workbench, which is shut down last
	mocha.globalTeardown(async function (this: object) {
		try {
			await runInSequence(userTeardownFixtures, this, (err) => {
				console.error('Error in global teardown fixture:', err);
				state.teardownFailed = true;
				state.teardownErrors?.push(err);
			});
		} finally {
			try {
				await workbench.teardown();
			} catch (err) {
				console.error('Error shutting down the workbench:', err);
				state.teardownFailed = true;
				state.teardownErrors?.push(err);
			}
		}
	});

	mocha.enableGlobalSetup(true);
	mocha.enableGlobalTeardown(true);
	return state;
}

/**
 * Compute the exit code of a test run
 * @param failures number of failures reported by Mocha
 * @param state outcome of the global fixtures
 * @returns 1 if a test, a hook or a global fixture failed, 0 otherwise
 */
export function exitCode(failures: number, state: GlobalFixturesState): number {
	return failures > 0 || state.setupFailed || state.teardownFailed ? 1 : 0;
}

/**
 * Run fixtures one after another, each one starting once the previous one has settled
 * @param fixtures fixtures to run
 * @param context `this` of every fixture, shared between the setup and the teardown
 * @param onError called with the error of a failing fixture, the remaining ones still run;
 * without it, the first error stops the sequence and is rethrown
 */
function runInSequence(fixtures: GlobalFixture[], context: object, onError?: (err: unknown) => void): Promise<void> {
	return fixtures.reduce<Promise<void>>(async (previous, fixture) => {
		await previous;
		try {
			await fixture.call(context);
		} catch (err) {
			if (!onError) {
				throw err;
			}
			onError(err);
		}
	}, Promise.resolve());
}

function userFixtures(fixtures: unknown, enabled: boolean | undefined): GlobalFixture[] {
	if (enabled === false || !fixtures) {
		return [];
	}
	return (Array.isArray(fixtures) ? fixtures : [fixtures]) as GlobalFixture[];
}

/**
 * Mocha configuration files looked up in the current working directory when none is given,
 * in order of priority. The names Mocha supports keep Mocha's own order, so the Mocha CLI and
 * ExTester pick the same file. The JavaScript and TypeScript names only ExTester supports follow
 * `.mocharc.js`, so an existing `.mocharc.js` keeps winning over a `.mocharc.ts` it may have been
 * compiled from.
 */
export const DEFAULT_MOCHA_CONFIG_FILES = [
	'.mocharc.cjs',
	'.mocharc.js',
	'.mocharc.mjs',
	'.mocharc.cts',
	'.mocharc.ts',
	'.mocharc.mts',
	'.mocharc.yaml',
	'.mocharc.yml',
	'.mocharc.jsonc',
	'.mocharc.json',
];

const SUPPORTED_MOCHA_CONFIG = '.js, .cjs, .mjs, .ts, .cts, .mts, .json, .jsonc, .yml or .yaml';

/**
 * Resolve the Mocha configuration file a run uses.
 * @param config path given with `-m` / `run.mochaConfig`, returned as is when set
 * @returns the given path, else the first default `.mocharc.*` file in the current working directory, else `undefined`
 */
export function findMochaConfig(config?: string): string | undefined {
	if (config) {
		return config;
	}
	const cwd = path.resolve('.');
	return DEFAULT_MOCHA_CONFIG_FILES.map((name) => path.join(cwd, name)).find((file) => fs.existsSync(file));
}

/** Use the default export of an ES module (`export default {...}`) as the options object. */
function unwrapDefaultExport(mod: unknown): Mocha.MochaOptions {
	if (mod && typeof mod === 'object' && 'default' in mod && (mod as { __esModule?: boolean }).__esModule) {
		return ((mod as { default: unknown }).default ?? {}) as Mocha.MochaOptions;
	}
	return (mod ?? {}) as Mocha.MochaOptions;
}

function parseYamlConfig(file: string): Mocha.MochaOptions {
	// js-yaml 5 throws on an empty stream and its default (YAML 1.2 core) schema no longer applies merge
	// keys (`<<`). Keep the js-yaml 4 behaviour mocha itself still has: merge keys are honoured, and an
	// empty or comment-only file means "no options".
	const docs = yaml.loadAll(fs.readFileSync(file, 'utf-8'), { schema: MOCHARC_YAML_SCHEMA });
	if (docs.length > 1) {
		throw new Error('expected a single YAML document');
	}
	return (docs[0] as Mocha.MochaOptions | null | undefined) ?? {};
}

function parseJsoncConfig(file: string): Mocha.MochaOptions {
	const text = fs.readFileSync(file, 'utf-8');
	const errors: ParseError[] = [];
	const parsed = parseJsonc(text, errors, { allowTrailingComma: true }) as Mocha.MochaOptions | undefined;
	if (errors.length > 0) {
		const { error, offset } = errors[0];
		const line = text.slice(0, offset).split('\n').length;
		throw new Error(`${printParseErrorCode(error)} at line ${line}`);
	}
	return parsed ?? {};
}

/**
 * Load a JavaScript or TypeScript configuration module. TypeScript is compiled with the
 * consumer's `tsx`, the same way as TypeScript tests, unless a require hook is already installed.
 * The loader is removed again right after, so it cannot leak into the test run.
 */
function requireConfig(file: string): Mocha.MochaOptions {
	const unregister = registerTypeScript([file]);
	try {
		return unwrapDefaultExport(require(path.resolve(file)));
	} finally {
		unregister?.();
	}
}

function parseConfig(file: string, parse: (file: string) => Mocha.MochaOptions): Mocha.MochaOptions {
	try {
		return parse(file);
	} catch (err) {
		throw new Error(`Failed to parse mocha configuration ${file}: ${err}`);
	}
}

/**
 * Read a Mocha configuration file in any supported format.
 * @throws an error naming the file when it has an unsupported extension or cannot be parsed or loaded
 */
export function readMochaConfig(file: string): Mocha.MochaOptions {
	if (/\.(?:yml|yaml)$/.test(file)) {
		return parseConfig(file, parseYamlConfig);
	}
	if (file.endsWith('.jsonc')) {
		return parseConfig(file, parseJsoncConfig);
	}
	if (/\.(?:[cm]?js|json|[cm]?ts)$/.test(file)) {
		try {
			return requireConfig(file);
		} catch (err) {
			throw new Error(`Failed to load mocha configuration ${file}: ${err}`);
		}
	}
	throw new Error(`Unsupported mocha configuration file extension: ${file}. Use ${SUPPORTED_MOCHA_CONFIG}.`);
}

/** What failure reports need of the browser. */
export type ReportingBrowser = Pick<VSBrowser, 'getReportsDir' | 'getScreenshotsDir' | 'driver'>;

/** The failure reports of a run, and how they hear of failures. */
export interface FailureReporting {
	reports: FailureReports;
	/** Records the errors that Mocha's runner reports. */
	attach(runner: Mocha.Runner): void;
}

/**
 * Takes a screenshot of each failed test and captures it for its JSON report, inside the test when
 * it fails, and writes the reports of the run (#2740). Call before Mocha loads the test files.
 * @param mocha The Mocha instance of the run.
 * @param browser The browser of the run.
 * @param vscodeVersion Version of VS Code, for the reports.
 * @param vscodeType Release type of VS Code, for the reports.
 */
export function installFailureReports(mocha: Mocha, browser: ReportingBrowser, vscodeVersion: string, vscodeType: string): FailureReporting {
	const reports = new FailureReports({
		dir: () => browser.getReportsDir(),
		screenshotsDir: () => browser.getScreenshotsDir(),
		driver: () => browser.driver,
		vscodeVersion,
		vscodeType,
	});
	setActiveFailureReports(reports);
	// A test is captured when it fails, before the afterEach hooks of its suites clean up. A test that
	// timed out is captured here, after them. A capture that was given up is not tried again.
	mocha.suite.afterEach(async function () {
		// Screenshot only genuinely failed tests — 'pending' (skipped) tests
		// would otherwise produce misleading failure screenshots in CI artifacts.
		const test = this.currentTest;
		if (test?.state === 'failed') {
			await captureFailure(this.test, test);
		}
	});
	takeScreenshotsOfFailedTests(mocha.suite);
	return {
		reports,
		attach: (runner) => {
			runner.on(Mocha.Runner.constants.EVENT_TEST_FAIL, (runnable, err) => reports.recordError(runnable, err));
		},
	};
}

/**
 * Ends a run: sets the exit code, records the failures of the global fixtures that Mocha did not
 * report, then writes the summary of the failure reports and prints where
 * the screenshots and reports are. The exit code is set first, so that nothing after it can change it.
 * @param failures Number of failures Mocha reported.
 * @param fixtures State of the global fixtures.
 * @param reports The failure reports of the run.
 * @param screenshotsDir Folder of the screenshots of the run.
 * @returns The exit code.
 */
export function endRun(
	failures: number,
	fixtures: GlobalFixturesState,
	reports: Pick<FailureReports, 'finish' | 'recordGlobalError'>,
	screenshotsDir: string,
): number {
	const code = exitCode(failures, fixtures);
	process.exitCode = code;
	setActiveFailureReports(undefined);
	try {
		// Mocha reports a failed setup as the failure of a root hook, but only when a test was to run.
		if (fixtures.setupFailed && failures === 0) {
			reports.recordGlobalError('globalSetup', fixtures.setupError);
		}
		for (const error of fixtures.teardownErrors ?? []) {
			reports.recordGlobalError('globalTeardown', error);
		}
		const summary = reports.finish();
		if (code) {
			// Color each line: CI logs such as GitHub Actions reset the color at every line break.
			for (const line of screenshotsReport(screenshotsDir, summary).split('\n')) {
				console.log(line ? `\x1b[33m${line}\x1b[0m` : line);
			}
			console.log();
		}
	} catch (err) {
		console.error('Could not report the failures:', err);
	}
	return code;
}

/**
 * Mocha runner wrapper
 */
export class VSRunner {
	private readonly mochaOptions: Mocha.MochaOptions;
	private readonly chromeBin: string;
	private readonly customSettings: object;
	private readonly codeVersion: string;
	private readonly cleanup: boolean;
	private readonly releaseType: ReleaseQuality;
	private readonly customPageObjects?: CustomPageObjectsOptions;
	private readonly locale: string | undefined;
	private readonly seedFiles?: SeedFilesOptions;
	/** The Mocha configuration file the options were loaded from, if any */
	private mochaConfigFile?: string;

	constructor(
		bin: string,
		codeVersion: string,
		releaseType: ReleaseQuality,
		config?: string,
		customPageObjects?: CustomPageObjectsOptions,
		customSettings: object = {},
		cleanup: boolean = false,
		locale?: string,
		seedFiles?: SeedFilesOptions,
		private readonly profile?: EditorProfile,
	) {
		this.mochaOptions = this.loadConfig(config);
		this.chromeBin = bin;
		this.customSettings = customSettings;
		this.codeVersion = codeVersion;
		this.cleanup = cleanup;
		this.releaseType = releaseType;
		this.customPageObjects = customPageObjects;
		this.locale = locale;
		this.seedFiles = seedFiles;
	}

	/**
	 * Set up mocha suite, add vscode instance handling, run tests
	 * @param testFilesPattern glob pattern of test files to run
	 * @param logLevel The logging level for the Webdriver
	 * @return The exit code of the mocha process
	 */
	runTests(testFilesPattern: string[], code: CodeUtil, resources: string[], logLevel: logging.Level = logging.Level.INFO): Promise<number> {
		let unregister: (() => void) | undefined;
		return new Promise<number>((resolve) => {
			const testFiles = expandTestFiles(testFilesPattern);
			// Keep a TypeScript Mocha config's loader for the whole run: its global fixtures run
			// later and may load more TypeScript, even when every test file is JavaScript.
			const loaderInputs = withLocators(testFiles, this.customPageObjects);
			unregister = registerTypeScript(this.mochaConfigFile ? [...loaderInputs, this.mochaConfigFile] : loaderInputs);

			const self = this;
			const mocha = new Mocha(this.mochaOptions);
			const browser: VSBrowser = new VSBrowser(
				this.codeVersion,
				this.releaseType,
				this.customSettings,
				logLevel,
				this.customPageObjects,
				this.locale,
				this.seedFiles,
			);
			if (this.profile) {
				browser.setEditorProfile(this.profile);
			}
			let coverage: Coverage | undefined;
			let shortcut: CodeShortcut | undefined;

			// A screenshot and a JSON report of each failed test and hook (#2740)
			const reporting = installFailureReports(mocha, browser, this.codeVersion, this.releaseType);

			testFiles.forEach((file) => mocha.addFile(file));

			const setupWorkbench = this.withTimeout(
				async () => {
					if (code.coverageEnabled) {
						coverage = new Coverage();
						await coverage.loadConfig();
						process.env.NODE_V8_COVERAGE = coverage?.targetDir;
					}

					const start = Date.now();
					let binPath = self.chromeBin;
					if (process.platform === 'darwin') {
						shortcut = await createCodeShortcut(code.getCodeFolder(), self.chromeBin);
						binPath = shortcut.binPath;
					}

					// resources are passed to the launch itself: opening them with a
					// second-instance CLI call during startup triggers webview resource
					// corruption on VS Code >= 1.123.0 (microsoft/vscode#330243, #2454)
					await browser.start(binPath, resources);
					await browser.waitForWorkbench();

					console.log(`Browser ready in ${Date.now() - start} ms`);
					console.log('Launching tests...');
				},
				180000,
				'Workbench setup timed out after 180 seconds',
			);

			const teardownWorkbench = this.withTimeout(
				async () => {
					try {
						await browser.quit();
					} catch (err) {
						console.error('Error shutting down browser:', err);
					}

					await shortcut?.dispose();

					if (code.coverageEnabled) {
						try {
							await coverage?.write();
						} catch (err) {
							console.error('Error writing coverage data:', err);
						}
					}

					try {
						code.uninstallExtension(self.cleanup);
					} catch (err) {
						console.error('Error uninstalling extension:', err);
					}
				},
				180000,
				'Workbench teardown timed out after 180 seconds',
			);

			const fixtures = installGlobalFixtures(mocha, { setup: setupWorkbench, teardown: teardownWorkbench });
			// Every hook of the test files, loaded by mocha.run, takes a screenshot when it fails; the hooks above do not.
			takeScreenshotsOfFailedHooks(mocha.suite);

			// Finally run tests
			const runner = mocha.run((failures) => {
				if (fixtures.setupFailed && failures === 0) {
					// no test ran, so the root hook never reported the error
					console.error('Error in global setup:', fixtures.setupError);
				}
				resolve(endRun(failures, fixtures, reporting.reports, browser.getScreenshotsDir()));
			});
			reporting.attach(runner);
		}).finally(() => unregister?.());
	}

	private loadConfig(config?: string): Mocha.MochaOptions {
		const isExplicit = !!config;
		const file = findMochaConfig(config);
		let conf: Mocha.MochaOptions = {};

		if (file && fs.existsSync(file) && fs.statSync(file).isFile()) {
			console.log(`Loading mocha configuration from ${file}`);
			try {
				// Copy the options: the module export may be cached, frozen or an ES module namespace.
				conf = { ...readMochaConfig(file) };
				this.mochaConfigFile = file;
			} catch (err) {
				if (isExplicit) {
					throw err;
				}
				const message = err instanceof Error ? err.message : String(err);
				console.log(`Ignoring mocha configuration ${file}: ${message}`);
			}
		}

		if (process.env.MOCHA_GREP) {
			conf.grep = process.env.MOCHA_GREP;
		}
		if (process.env.MOCHA_INVERT) {
			conf.invert = process.env.MOCHA_INVERT === 'true';
		}

		return conf;
	}

	private withTimeout(fn: () => Promise<void>, ms: number, message: string): () => Promise<void> {
		return async () => {
			let timeout: NodeJS.Timeout | undefined;

			// Keep this promise before calling fn to ensure the timeout is set up,
			// as fn might be entirely synchronous even though it returns a Promise.
			const timerPromise = new Promise<never>((_, reject) => {
				timeout = setTimeout(() => reject(new Error(message)), ms);
			});

			try {
				await Promise.race([fn(), timerPromise]);
			} finally {
				clearTimeout(timeout);
			}
		};
	}
}
