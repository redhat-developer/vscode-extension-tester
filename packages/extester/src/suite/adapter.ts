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

import type { VSBrowser } from '../browser';
import type { ReleaseQuality } from '../util/codeUtil';

/** Test frameworks ExTester can run the UI tests with */
export const TEST_RUNNERS = ['mocha'] as const;

/** Name of a test framework ExTester can run the UI tests with */
export type TestRunnerName = (typeof TEST_RUNNERS)[number];

/** Test framework used when none is chosen */
export const DEFAULT_TEST_RUNNER: TestRunnerName = 'mocha';

/**
 * Validate a test runner name, e.g. one read from the command line or a configuration file
 * @param value requested test runner, `undefined` or empty for the default one
 * @returns the test runner name
 * @throws when the value names no supported test runner
 */
export function parseTestRunner(value: string | undefined): TestRunnerName {
	if (value === undefined || value.trim() === '') {
		return DEFAULT_TEST_RUNNER;
	}
	const name = value.trim().toLowerCase();
	if ((TEST_RUNNERS as readonly string[]).includes(name)) {
		return name as TestRunnerName;
	}
	throw new Error(`Unknown test runner "${value}". Use one of: ${TEST_RUNNERS.join(', ')}.`);
}

/** Callbacks starting and stopping the VS Code workbench around the test run */
export interface WorkbenchLifecycle {
	/** start VS Code and ChromeDriver and wait for the workbench */
	setup: () => Promise<void>;
	/** quit VS Code and ChromeDriver, write coverage, remove temporary files */
	teardown: () => Promise<void>;
}

/** Outcome of the workbench setup and teardown, and of the global fixtures around them, filled in while the test runner runs them */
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
 * Compute the exit code of a test run
 * @param failures number of failed tests and hooks reported by the test runner
 * @param state outcome of the workbench setup and teardown and of the global fixtures
 * @returns 1 if a test, a hook, the workbench setup or teardown, or a global fixture failed, 0 otherwise
 */
export function exitCode(failures: number, state: GlobalFixturesState): number {
	return failures > 0 || state.setupFailed || state.teardownFailed ? 1 : 0;
}

/** Everything a test runner adapter needs for one run */
export interface RunContext {
	/** test files to run, already expanded from the glob patterns, in run order */
	testFiles: string[];
	/** the browser the workbench lifecycle starts and stops */
	browser: VSBrowser;
	/**
	 * starts and stops VS Code. The adapter decides when to call it, calls each callback once,
	 * and always calls the teardown once the setup was called, even when the setup failed
	 */
	workbench: WorkbenchLifecycle;
	/** version of VS Code under test, for the failure reports */
	codeVersion: string;
	/** release type of VS Code under test, for the failure reports */
	releaseType: ReleaseQuality;
}

/**
 * Bridge between ExTester and one test framework. ExTester owns VS Code: it prepares the browser
 * and hands the workbench lifecycle over. The adapter loads the test files, hooks the lifecycle
 * into the framework, takes screenshots and reports of failures, and returns the exit code.
 */
export interface TestRunnerAdapter {
	readonly name: TestRunnerName;
	/**
	 * Files that the ExTester process loads itself during the run, so its TypeScript loader must
	 * cover them for the whole run: the test files when the framework loads them in this process,
	 * and the framework's configuration file. Custom locators are added by ExTester.
	 * @param testFiles test files of the run
	 */
	typeScriptInputs(testFiles: string[]): string[];
	/**
	 * Run the tests. Sets `process.exitCode` and resolves to the same exit code: 1 if a test, a hook,
	 * the workbench setup or teardown failed, 0 otherwise (see {@link exitCode}).
	 */
	run(context: RunContext): Promise<number>;
}

/** Options common to the adapters */
export interface TestRunnerOptions {
	/** the framework's configuration file, `undefined` to look up the default one */
	configFile?: string;
}

/**
 * Create the adapter of a test runner. Each adapter module is loaded on demand, so only the
 * framework that is actually used needs to be installed.
 * @param name test runner to create
 * @param options adapter options
 */
export function createTestRunnerAdapter(name: TestRunnerName, options: TestRunnerOptions = {}): TestRunnerAdapter {
	switch (name) {
		case 'mocha': {
			const { MochaAdapter } = loadAdapterModule(() => require('./mocha/mochaAdapter') as typeof import('./mocha/mochaAdapter'), 'mocha');
			return new MochaAdapter(options);
		}
		default:
			throw new Error(`Unknown test runner "${String(name)}"`);
	}
}

/**
 * Load an adapter module, turning a missing test framework into an actionable error
 * @param load loads the adapter module, which imports the framework
 * @param framework package of the framework
 */
export function loadAdapterModule<T>(load: () => T, framework: string): T {
	try {
		return load();
	} catch (error) {
		const err = error as NodeJS.ErrnoException;
		if (err.code === 'MODULE_NOT_FOUND' && err.message.includes(`'${framework}'`)) {
			throw new Error(
				`ExTester cannot find "${framework}". The selected test runner needs it installed in the package containing your tests:\n` +
					`  npm install --save-dev ${framework}`,
			);
		}
		throw error;
	}
}
