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

import type { AsyncFunc, Context, Done, Func, Hook, Runnable, Suite } from 'mocha';
import sanitize from 'sanitize-filename';
import { VSBrowser } from '../browser';
import { activeFailureReports, fitFileName } from './failureReport';

/** A hook callback: it takes Mocha's `done`, or returns nothing or a promise. */
export type HookCallback = Func | AsyncFunc;

/**
 * Limits of the screenshot of a failed hook. Internal: the tests shorten them.
 */
export const screenshotLimits = {
	/**
	 * How long the screenshot may take, in milliseconds. Mocha waits for it, even beyond the timeout of
	 * the hook, and then reports the error of the hook.
	 */
	timeout: 10_000,
};

/** Marks a callback that already takes a screenshot when it fails, so that it is not wrapped twice. */
const TAKES_SCREENSHOT = Symbol('extester.takesScreenshot');

type MarkedCallback = HookCallback & { [TAKES_SCREENSHOT]?: true };

/**
 * The events by which a Mocha suite reports a hook added to it, whatever interface added it. These
 * are the values of `Suite.constants`, the same in every Mocha version that ExTester supports.
 */
const HOOK_EVENTS = ['beforeAll', 'beforeEach', 'afterAll', 'afterEach'];

/** The event by which a Mocha suite reports a suite added to it. */
const SUITE_EVENT = 'suite';

/**
 * Takes a screenshot when a hook of the suite, or of a suite added to it later, fails: every hook,
 * whichever Mocha interface defines it (`before` or `suiteSetup`, for example), and whether it is
 * Mocha's own hook function or one imported from ExTester. Hooks added before this call, such as
 * ExTester's own hooks of the root suite, are left as they are.
 *
 * @param suite The suite, usually Mocha's root suite before the test files are loaded.
 */
export function takeScreenshotsOfFailedHooks(suite: Suite): void {
	for (const event of HOOK_EVENTS) {
		suite.on(event, (hook: Hook) => {
			if (hook.fn) {
				hook.fn = withScreenshot(hook.fn);
			}
		});
	}
	suite.on(SUITE_EVENT, (child: Suite) => takeScreenshotsOfFailedHooks(child));
}

/** The event by which a Mocha suite reports a test added to it. */
const TEST_EVENT = 'test';

/**
 * Takes a screenshot, and captures the failure for its report, when a test of the suite, or of a
 * suite added to it later, fails: inside the test, before any `afterEach` hook cleans up what the
 * test left on the screen. Tests added before this call are left as they are.
 *
 * @param suite The suite, usually Mocha's root suite before the test files are loaded.
 */
export function takeScreenshotsOfFailedTests(suite: Suite): void {
	suite.on(TEST_EVENT, (test: Runnable) => {
		if (test.fn) {
			test.fn = withScreenshot(test.fn);
		}
	});
	suite.on(SUITE_EVENT, (child: Suite) => takeScreenshotsOfFailedTests(child));
}

/**
 * Wraps a hook or test callback so that a screenshot is taken when it fails, before Mocha goes on. The
 * wrapper has the same `this` and takes `done` when the callback does, so Mocha runs it as it runs
 * the callback, and `this.timeout()` and `this.skip()` work as usual. Skipping takes no screenshot.
 *
 * Failures that the callback does not report itself get no screenshot: a timeout, which Mocha
 * reports while the callback still runs, and an error thrown later outside the callback, such as
 * in a `setTimeout` callback of a hook that takes `done`, which Mocha catches as uncaught.
 *
 * @param fn The hook callback.
 * @returns The wrapped callback, or `fn` itself when it already takes a screenshot.
 */
export function withScreenshot(fn: HookCallback): HookCallback {
	if ((fn as MarkedCallback)[TAKES_SCREENSHOT]) {
		return fn;
	}
	let wrapped: MarkedCallback;
	if (fn.length > 0) {
		// Mocha passes `done` only to a callback that declares it.
		wrapped = function (this: Context, done: Done) {
			// The hooks and tests of a suite share `this`: read the hook before Mocha can go on to another.
			const hook = this?.test;
			const fail = (error: unknown) => void captureFailure(hook, hook).then(() => done(error));
			try {
				return (fn as Func).call(this, (error?: unknown) => (error ? fail(error) : done()));
			} catch (error) {
				// `this.skip()` already ended the hook. Mocha turns a falsy exception into its own error.
				if (!error || hook?.isPending()) {
					throw error;
				}
				fail(error);
			}
		};
	} else {
		wrapped = async function (this: Context) {
			// The hooks and tests of a suite share `this`: read the hook before Mocha can go on to another.
			const hook = this?.test;
			try {
				await (fn as AsyncFunc).call(this);
			} catch (error) {
				if (!hook?.isPending()) {
					await captureFailure(hook, hook);
				}
				throw error;
			}
		};
	}
	// Mocha titles a hook without a title after its callback, as in `"before all" hook: openEditor`.
	Object.defineProperty(wrapped, 'name', { value: fn.name });
	wrapped[TAKES_SCREENSHOT] = true;
	return wrapped;
}

/** The failed tests and hooks whose failure was captured, or whose capture was tried. */
const captured = new WeakSet<Runnable>();

/**
 * Whether the failure of a test or hook was captured, or its capture was tried.
 * @param runnable The test or hook.
 */
export function isCaptured(runnable: Runnable): boolean {
	return captured.has(runnable);
}

/** The names of the screenshots of this run, so that two failures with the same title do not share one. */
const names = new Set<string>();

/**
 * Name of the screenshot, and of the report, of a failed test or hook, without extension: the full
 * title of a test, or the titles of the suites of a hook and its own title, joined with dots. It is
 * cut to fit in a file name with its extension, and gets `-2`, `-3` and so on when another failure
 * of the run already has it.
 * @param runnable The test or hook.
 */
export function screenshotName(runnable: Runnable): string {
	const base =
		fitFileName(sanitize((runnable as Runnable & { type?: string }).type === 'hook' ? runnable.titlePath().join('.') : runnable.fullTitle())) || 'failure';
	let name = base;
	let suffix = 1;
	while (names.has(name)) {
		suffix++;
		name = `${base}-${suffix}`;
	}
	names.add(name);
	return name;
}

/**
 * Whether Mocha runs a test again after this attempt failed, because of its `retries`. Mocha reports
 * only the last attempt as failed, so the others get no screenshot.
 */
function willRetry(runnable: Runnable): boolean {
	// Hooks get the retries of their suite, but Mocha never runs a hook again.
	const retryable = runnable as Runnable & { type?: string; currentRetry?: () => number; retries: () => number };
	return retryable.type !== 'hook' && typeof retryable.currentRetry === 'function' && retryable.currentRetry() < retryable.retries();
}

/**
 * Takes the screenshot of a failed test or hook, then captures the failure for its report, if
 * `extest` writes reports. Once the time limit has passed, a capture that still runs records nothing
 * more, so that it cannot record what the next test shows.
 */
async function capture(failed: Runnable, name: string, signal: AbortSignal): Promise<void> {
	let taken = false;
	try {
		await VSBrowser.instance.takeScreenshot(name);
		taken = true;
	} finally {
		if (!signal.aborted) {
			await activeFailureReports()?.capture(failed, name, taken, signal);
		}
	}
}

/**
 * Takes a screenshot of a failed test or hook, and captures the failure for its report, once.
 *
 * Mocha's timer of the running test or hook keeps running meanwhile, and would replace the error
 * with a timeout. Setting the timeout of a runnable restarts its timer, so it gets the time of the
 * capture, which is given up after {@link screenshotLimits}, and then its own timeout again.
 *
 * @param timer The running test or hook, whose timer Mocha runs: the failed one, or a hook after it.
 * @param failed The failed test or hook.
 */
export async function captureFailure(timer: Runnable | undefined, failed: Runnable | undefined): Promise<void> {
	// After a timeout, Mocha reported the runnable and went on: the window shows what runs now.
	if (!timer || !failed || timer.timedOut || captured.has(failed) || willRetry(failed)) {
		return;
	}
	captured.add(failed);
	const limit = screenshotLimits.timeout;
	const timeout = timer.timeout();
	if (timeout > 0) {
		timer.timeout(limit + 1000);
	}
	const controller = new AbortController();
	let timerId: NodeJS.Timeout | undefined;
	try {
		await Promise.race([
			capture(failed, screenshotName(failed), controller.signal),
			new Promise((_resolve, reject) => {
				timerId = setTimeout(() => {
					controller.abort();
					reject(new Error(`It did not end within ${limit} ms.`));
				}, limit);
			}),
		]);
	} catch (screenshotError) {
		console.error(`Could not take screenshot. Reason:\n${screenshotError}\n\n`);
	} finally {
		clearTimeout(timerId);
		if (timeout > 0) {
			timer.timeout(timeout);
		}
	}
}
