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
import { globSync } from 'glob';
import * as path from 'node:path';
import { logging } from 'selenium-webdriver';
import { VSBrowser } from '../browser';
import { CodeShortcut, createCodeShortcut } from '../util/codeShortcut';
import { CodeUtil, CustomPageObjectsOptions, ReleaseQuality, SeedFilesOptions } from '../util/codeUtil';
import { Coverage } from '../util/coverage';
import { registerTypeScript } from '../util/typescript';
import { createTestRunnerAdapter, DEFAULT_TEST_RUNNER, TestRunnerAdapter } from './adapter';

export { exitCode, type GlobalFixturesState, type WorkbenchLifecycle } from './adapter';
export { endRun, screenshotsReport } from './runReport';
export {
	DEFAULT_MOCHA_CONFIG_FILES,
	findMochaConfig,
	installFailureReports,
	installGlobalFixtures,
	readMochaConfig,
	type FailureReporting,
	type GlobalFixture,
	type ReportingBrowser,
} from './mocha/mochaAdapter';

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
 * Expand test file glob patterns into the ordered set of files the test runner will load.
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
 * Runs the UI tests: owns the VS Code workbench (launch, shutdown, coverage, cleanup) and hands its
 * lifecycle to a test runner adapter, which loads and runs the test files.
 */
export class VSRunner {
	private readonly adapter: TestRunnerAdapter;
	private readonly chromeBin: string;
	private readonly customSettings: object;
	private readonly codeVersion: string;
	private readonly cleanup: boolean;
	private readonly releaseType: ReleaseQuality;
	private readonly customPageObjects?: CustomPageObjectsOptions;
	private readonly locale: string | undefined;
	private readonly seedFiles?: SeedFilesOptions;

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
		this.adapter = createTestRunnerAdapter(DEFAULT_TEST_RUNNER, { configFile: config });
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
	 * Start VS Code and run the tests with the test runner adapter
	 * @param testFilesPattern glob pattern of test files to run
	 * @param logLevel The logging level for the Webdriver
	 * @return The exit code of the test run
	 */
	async runTests(testFilesPattern: string[], code: CodeUtil, resources: string[], logLevel: logging.Level = logging.Level.INFO): Promise<number> {
		const testFiles = [...expandTestFiles(testFilesPattern)];
		const unregister = registerTypeScript(withLocators(this.adapter.typeScriptInputs(testFiles), this.customPageObjects));
		try {
			const self = this;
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

			return await this.adapter.run({
				testFiles,
				browser,
				workbench: { setup: setupWorkbench, teardown: teardownWorkbench },
				codeVersion: this.codeVersion,
				releaseType: this.releaseType,
			});
		} finally {
			unregister?.();
		}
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
