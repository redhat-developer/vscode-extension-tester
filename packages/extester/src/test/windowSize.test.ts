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
import {
	MOVE_SCRIPT,
	RESIZE_SCRIPT,
	ScriptDriver,
	WINDOW_STATE_SCRIPT,
	WORK_AREA_SCRIPT,
	WindowState,
	WorkArea,
	defaultRestoredSize,
	fillWorkArea,
	fillsWorkArea,
	measureFrameInset,
	readWindowSize,
	readWorkArea,
	resizeWindow,
	validateWindowSize,
} from '../util/windowSize';

/**
 * A driver whose window reports the given states one after another (the last one repeats),
 * and that records the resize calls.
 */
const WORK_AREA: WorkArea = { left: 47, top: 33, width: 1465, height: 949 };

function fakeDriver(states: WindowState[]): ScriptDriver & { resizes: unknown[][]; moves: unknown[][]; reads: number } {
	const driver = {
		resizes: [] as unknown[][],
		moves: [] as unknown[][],
		reads: 0,
		async executeScript<T>(script: string, ...args: unknown[]): Promise<T> {
			if (script === RESIZE_SCRIPT) {
				driver.resizes.push(args);
				return undefined as T;
			}
			if (script === MOVE_SCRIPT) {
				driver.moves.push(args);
				return undefined as T;
			}
			if (script === WORK_AREA_SCRIPT) {
				return WORK_AREA as T;
			}
			assert.strictEqual(script, WINDOW_STATE_SCRIPT);
			const state = states[Math.min(driver.reads, states.length - 1)];
			driver.reads++;
			return state as T;
		},
		async wait<T>(condition: () => Promise<T>, timeout = 0, message = 'timed out'): Promise<T> {
			// poll without sleeping until the timeout has passed
			const end = Date.now() + timeout;
			do {
				const result = await condition();
				if (result) {
					return result;
				}
			} while (Date.now() <= end);
			throw new Error(message);
		},
	};
	return driver;
}

function state(outer: [number, number], inner: [number, number] = outer, workbench: [number, number] | undefined = inner): WindowState {
	return { outer, inner, workbench };
}

describe('windowSize', function () {
	let log: typeof console.log;
	let logged: string[];

	beforeEach(function () {
		log = console.log;
		logged = [];
		console.log = (...args: unknown[]) => void logged.push(args.join(' '));
	});

	afterEach(function () {
		console.log = log;
	});

	describe('validateWindowSize', function () {
		it('accepts positive integers', function () {
			assert.doesNotThrow(() => validateWindowSize(1024, 768));
		});

		for (const [width, height] of [
			[0, 768],
			[1024, -1],
			[1024.5, 768],
			[Number.NaN, 768],
			[1024, Number.POSITIVE_INFINITY],
		]) {
			it(`rejects ${width}x${height}`, function () {
				assert.throws(() => validateWindowSize(width, height), RangeError);
			});
		}
	});

	describe('readWindowSize', function () {
		it('returns the outer window size', async function () {
			const driver = fakeDriver([state([1465, 949], [1465, 920])]);
			assert.deepStrictEqual(await readWindowSize(driver), { width: 1465, height: 949 });
		});
	});

	describe('resizeWindow', function () {
		it('resizes the window and returns once the layout is stable', async function () {
			const driver = fakeDriver([
				state([1465, 949]),
				// the window has the new size, the workbench is still laid out at the old one
				state([1024, 768], [1024, 768], [1465, 949]),
				state([1024, 768]),
				state([1024, 768]),
			]);
			assert.deepStrictEqual(await resizeWindow(driver, 1024, 768, 100, { pollInterval: 0 }), { width: 1024, height: 768 });
			assert.deepStrictEqual(driver.resizes, [[1024, 768]]);
			assert.strictEqual(driver.reads, 4);
			assert.deepStrictEqual(logged, []);
		});

		it('returns the size the window stopped at and warns about it', async function () {
			const driver = fakeDriver([state([1465, 949]), state([1920, 1080])]);
			assert.deepStrictEqual(await resizeWindow(driver, 4000, 3000, 100, { pollInterval: 0 }), { width: 1920, height: 1080 });
			assert.strictEqual(logged.length, 1);
			assert.match(logged[0], /1920x1080 instead of the requested 4000x3000\. The window cannot be larger than the screen/);
		});

		it('allows the workbench to differ from the viewport by a rounding pixel', async function () {
			const driver = fakeDriver([state([800, 600], [1051, 788], [1050, 789])]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, { pollInterval: 0 }), { width: 800, height: 600 });
		});

		it('points to window.controlsStyle when the window keeps its size', async function () {
			const driver = fakeDriver([state([1024, 720])]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, { pollInterval: 0, grace: 0 }), { width: 1024, height: 720 });
			assert.strictEqual(logged.length, 1);
			assert.match(logged[0], /did not change its size.*"window\.controlsStyle": "custom"/);
		});

		it('does not warn about a size within the tolerance', async function () {
			const driver = fakeDriver([state([1919, 1079])]);
			assert.deepStrictEqual(await resizeWindow(driver, 1920, 1080, 100, { pollInterval: 0, tolerance: 2, grace: 0 }), { width: 1919, height: 1079 });
			assert.deepStrictEqual(logged, []);
		});

		it('waits for the OS to apply the resize instead of taking the old size as settled', async function () {
			const old = state([800, 600]);
			const driver = fakeDriver([old, old, old, old, state([1024, 768]), state([1024, 768])]);
			// a 50 ms poll interval gives a 500 ms grace period; the fake polls without sleeping
			assert.deepStrictEqual(await resizeWindow(driver, 1024, 768, 10_000, { pollInterval: 50 }), { width: 1024, height: 768 });
		});

		it('does not need a workbench', async function () {
			const driver = fakeDriver([state([800, 600], [800, 600], undefined)]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, { pollInterval: 0 }), { width: 800, height: 600 });
		});

		it('times out while the workbench does not fill the window', async function () {
			const driver = fakeDriver([state([800, 600], [800, 600], [1465, 949])]);
			await assert.rejects(resizeWindow(driver, 800, 600, 10, { pollInterval: 0 }), /did not settle at 800x600 within 10 ms/);
		});

		it('rejects an invalid size before touching the window', async function () {
			const driver = fakeDriver([state([800, 600])]);
			await assert.rejects(resizeWindow(driver, 0, 600, 100, { pollInterval: 0 }), RangeError);
			assert.deepStrictEqual(driver.resizes, []);
		});
	});

	describe('work area', function () {
		it('reads the work area', async function () {
			assert.deepStrictEqual(await readWorkArea(fakeDriver([state([800, 600])])), WORK_AREA);
		});

		it('counts a window that fills the work area as maximized', function () {
			assert.strictEqual(fillsWorkArea({ width: 1465, height: 949 }, WORK_AREA), true);
			assert.strictEqual(fillsWorkArea({ width: 1512, height: 982 }, WORK_AREA), true);
			// Xvfb keeps a window that fills the screen 1px short
			assert.strictEqual(fillsWorkArea({ width: 1464, height: 948 }, WORK_AREA), true);
		});

		it('does not count a smaller window as maximized', function () {
			assert.strictEqual(fillsWorkArea({ width: 1462, height: 949 }, WORK_AREA), false);
			assert.strictEqual(fillsWorkArea({ width: 1465, height: 900 }, WORK_AREA), false);
		});

		it("restores to VS Code's default window size when it fits", function () {
			assert.deepStrictEqual(defaultRestoredSize({ left: 0, top: 0, width: 1920, height: 1040 }), { width: 1200, height: 800 });
		});

		it('restores to 80% of a small work area', function () {
			assert.deepStrictEqual(defaultRestoredSize({ left: 0, top: 0, width: 1024, height: 728 }), { width: 819, height: 582 });
		});

		it('moves the window to the work area and resizes it to fill it', async function () {
			const driver = fakeDriver([state([1465, 949])]);
			assert.deepStrictEqual(await fillWorkArea(driver, WORK_AREA, 100, 0), { width: 1465, height: 949 });
			assert.deepStrictEqual(driver.moves, [[47, 33]]);
			assert.deepStrictEqual(driver.resizes, [[1465, 949]]);
		});
	});

	describe('frame inset (Windows)', function () {
		const area: WorkArea = { left: 0, top: 0, width: 1024, height: 720 };

		it('measures the inset of a maximized window against the work area', async function () {
			const driver = fakeDriver([state([1040, 728])]);
			assert.deepStrictEqual(await measureFrameInset(driver, 100, area, 0), { width: 16, height: 8 });
			assert.deepStrictEqual(driver.resizes, []);
		});

		it('measures the inset of a normal window by shrinking it and resizing it back', async function () {
			const driver = fakeDriver([state([816, 608]), state([732, 516]), state([732, 516]), state([816, 608]), state([816, 608])]);
			assert.deepStrictEqual(await measureFrameInset(driver, 100, undefined, 0), { width: 16, height: 8 });
			assert.deepStrictEqual(driver.resizes, [
				[716, 508],
				[800, 600],
			]);
		});

		it('measures the inset of a window that fills the screen without being maximized', async function () {
			// the window cannot grow beyond the screen, but it can shrink
			const driver = fakeDriver([state([1040, 728]), state([956, 636]), state([956, 636]), state([1040, 728]), state([1040, 728])]);
			assert.deepStrictEqual(await measureFrameInset(driver, 100, undefined, 0), { width: 16, height: 8 });
			assert.deepStrictEqual(driver.resizes, [
				[940, 628],
				[1024, 720],
			]);
		});

		it('grows a small window to measure the inset', async function () {
			const driver = fakeDriver([state([416, 278]), state([532, 386]), state([532, 386]), state([416, 278]), state([416, 278])]);
			assert.deepStrictEqual(await measureFrameInset(driver, 100, undefined, 0), { width: 16, height: 8 });
			assert.deepStrictEqual(driver.resizes, [
				[516, 378],
				[400, 270],
			]);
		});

		it('measures no inset where there is no frame', async function () {
			const driver = fakeDriver([state([800, 600]), state([700, 500]), state([700, 500]), state([800, 600]), state([800, 600])]);
			assert.deepStrictEqual(await measureFrameInset(driver, 100, undefined, 0), { width: 0, height: 0 });
			assert.deepStrictEqual(driver.resizes, [
				[700, 500],
				[800, 600],
			]);
		});

		it('does not take a negative difference for the inset', async function () {
			// Xvfb keeps a window that fills the screen 1px short
			const driver = fakeDriver([state([1023, 719])]);
			assert.strictEqual(await measureFrameInset(driver, 100, area, 0), undefined);
		});

		it('measures nothing when the OS ignores the probe resize', async function () {
			const driver = fakeDriver([state([1040, 728])]);
			assert.strictEqual(await measureFrameInset(driver, 100, undefined, 0), undefined);
			// nothing changed, so nothing to resize back
			assert.deepStrictEqual(driver.resizes, [[940, 628]]);
		});

		it('does not take an implausible frame for the inset', async function () {
			const driver = fakeDriver([state([1040, 728]), state([1000, 700]), state([1000, 700]), state([1040, 728]), state([1040, 728])]);
			assert.strictEqual(await measureFrameInset(driver, 100, undefined, 0), undefined);
			assert.deepStrictEqual(driver.resizes, [
				[940, 628],
				[1040, 728],
			]);
		});

		it('resizes to the size without the inset', async function () {
			const driver = fakeDriver([state([1040, 728]), state([816, 608])]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, { pollInterval: 0, inset: { width: 16, height: 8 } }), {
				width: 800,
				height: 600,
			});
			assert.deepStrictEqual(logged, []);
		});
	});
});
