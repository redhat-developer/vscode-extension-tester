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
import { exitCode, GlobalFixturesState } from './adapter';
import { FailureReports, setActiveFailureReports } from './failureReport';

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

/**
 * Ends a run: sets the exit code, records the failures of the global fixtures that Mocha did not
 * report, then writes the summary of the failure reports and prints where
 * the screenshots and reports are. The exit code is set first, so that nothing after it can change it.
 * @param failures Number of failed tests and hooks the test runner reported.
 * @param fixtures State of the workbench setup and teardown and of the global fixtures.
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
