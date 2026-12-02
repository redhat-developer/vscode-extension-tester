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
import { RESIZE_SCRIPT, ScriptDriver, WINDOW_STATE_SCRIPT, WindowState, readWindowSize, resizeWindow, validateWindowSize } from '../util/windowSize';

/**
 * A driver whose window reports the given states one after another (the last one repeats),
 * and that records the resize calls.
 */
function fakeDriver(states: WindowState[]): ScriptDriver & { resizes: unknown[][]; reads: number } {
	const driver = {
		resizes: [] as unknown[][],
		reads: 0,
		async executeScript<T>(script: string, ...args: unknown[]): Promise<T> {
			if (script === RESIZE_SCRIPT) {
				driver.resizes.push(args);
				return undefined as T;
			}
			assert.strictEqual(script, WINDOW_STATE_SCRIPT);
			const state = states[Math.min(driver.reads, states.length - 1)];
			driver.reads++;
			return state as T;
		},
		async wait<T>(condition: () => Promise<T>, timeout = 0, message = 'timed out'): Promise<T> {
			// poll without sleeping; give up after as many polls as the timeout has milliseconds
			for (let i = 0; i <= timeout; i++) {
				const result = await condition();
				if (result) {
					return result;
				}
			}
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
			assert.deepStrictEqual(await resizeWindow(driver, 1024, 768, 100, 0), { width: 1024, height: 768 });
			assert.deepStrictEqual(driver.resizes, [[1024, 768]]);
			assert.strictEqual(driver.reads, 4);
			assert.deepStrictEqual(logged, []);
		});

		it('returns the size the window stopped at and warns about it', async function () {
			const driver = fakeDriver([state([1920, 1080])]);
			assert.deepStrictEqual(await resizeWindow(driver, 4000, 3000, 100, 0), { width: 1920, height: 1080 });
			assert.strictEqual(logged.length, 1);
			assert.match(logged[0], /1920x1080 instead of the requested 4000x3000/);
		});

		it('allows the workbench to differ from the viewport by a rounding pixel', async function () {
			const driver = fakeDriver([state([800, 600], [1051, 788], [1050, 789])]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, 0), { width: 800, height: 600 });
		});

		it('does not need a workbench', async function () {
			const driver = fakeDriver([state([800, 600], [800, 600], undefined)]);
			assert.deepStrictEqual(await resizeWindow(driver, 800, 600, 100, 0), { width: 800, height: 600 });
		});

		it('times out while the workbench does not fill the window', async function () {
			const driver = fakeDriver([state([800, 600], [800, 600], [1465, 949])]);
			await assert.rejects(resizeWindow(driver, 800, 600, 10, 0), /did not settle at 800x600 within 10 ms/);
		});

		it('rejects an invalid size before touching the window', async function () {
			const driver = fakeDriver([state([800, 600])]);
			await assert.rejects(resizeWindow(driver, 0, 600, 100, 0), RangeError);
			assert.deepStrictEqual(driver.resizes, []);
		});
	});
});
