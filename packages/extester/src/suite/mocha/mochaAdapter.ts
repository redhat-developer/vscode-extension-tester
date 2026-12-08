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

import * as fs from 'fs-extra';
import * as yaml from 'js-yaml';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import Mocha from 'mocha';
import * as path from 'node:path';
import type { VSBrowser } from '../../browser';
import { registerTypeScript } from '../../util/typescript';
import { GlobalFixturesState, RunContext, TestRunnerAdapter, TestRunnerOptions, WorkbenchLifecycle } from '../adapter';
import { FailureReports, setActiveFailureReports } from '../failureReport';
import { captureFailure, takeScreenshotsOfFailedHooks, takeScreenshotsOfFailedTests } from '../hookScreenshots';
import { endRun } from '../runReport';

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

/** A Mocha global setup or teardown fixture */
export type GlobalFixture = (this: object) => unknown;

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
 * Runs the tests with Mocha, in the ExTester process. The workbench starts in a Mocha global
 * setup fixture and stops in a global teardown fixture, around the user-provided ones.
 */
export class MochaAdapter implements TestRunnerAdapter {
	readonly name = 'mocha';
	private readonly mochaOptions: Mocha.MochaOptions;
	/** The Mocha configuration file the options were loaded from, if any */
	private mochaConfigFile?: string;

	constructor(options: TestRunnerOptions = {}) {
		this.mochaOptions = this.loadConfig(options.configFile);
	}

	typeScriptInputs(testFiles: string[]): string[] {
		// Keep a TypeScript Mocha config's loader for the whole run: its global fixtures run
		// later and may load more TypeScript, even when every test file is JavaScript.
		return this.mochaConfigFile ? [...testFiles, this.mochaConfigFile] : testFiles;
	}

	run({ testFiles, browser, workbench, codeVersion, releaseType }: RunContext): Promise<number> {
		return new Promise<number>((resolve) => {
			const mocha = new Mocha(this.mochaOptions);

			// A screenshot and a JSON report of each failed test and hook (#2740)
			const reporting = installFailureReports(mocha, browser, codeVersion, releaseType);

			testFiles.forEach((file) => mocha.addFile(file));

			const fixtures = installGlobalFixtures(mocha, workbench);
			// Every hook of the test files, loaded by mocha.run, takes a screenshot when it fails; the hooks above do not.
			takeScreenshotsOfFailedHooks(mocha.suite);

			const runner = mocha.run((failures) => {
				if (fixtures.setupFailed && failures === 0) {
					// no test ran, so the root hook never reported the error
					console.error('Error in global setup:', fixtures.setupError);
				}
				resolve(endRun(failures, fixtures, reporting.reports, browser.getScreenshotsDir()));
			});
			reporting.attach(runner);
		});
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
}
