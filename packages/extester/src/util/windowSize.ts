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

/** Size of the VS Code window in CSS pixels. */
export interface WindowSize {
	width: number;
	height: number;
}

/** What the page reports about its window and the workbench layout, in CSS pixels. */
export interface WindowState {
	/** outer size of the window (`outerWidth` x `outerHeight`) */
	outer: [number, number];
	/** size of the viewport (`innerWidth` x `innerHeight`) */
	inner: [number, number];
	/** size of the `.monaco-workbench` element, or undefined when there is none */
	workbench?: [number, number];
}

/** The part of the WebDriver API the window size helpers use. */
export interface ScriptDriver {
	executeScript<T>(script: string, ...args: unknown[]): Promise<T>;
	wait<T>(condition: () => Promise<T>, timeout?: number, message?: string, pollTimeout?: number): Promise<T>;
}

/**
 * Reads the window state in the page. Runs in the top document: VS Code's own
 * renderer, not a webview frame.
 */
export const WINDOW_STATE_SCRIPT = `
const wb = document.querySelector('.monaco-workbench');
const rect = wb ? wb.getBoundingClientRect() : undefined;
return {
	outer: [window.outerWidth, window.outerHeight],
	inner: [window.innerWidth, window.innerHeight],
	workbench: rect ? [Math.round(rect.width), Math.round(rect.height)] : undefined,
};`;

/**
 * Resizes the window. ChromeDriver's window commands (`driver.manage().window()`) do not work
 * against VS Code: they rely on the CDP command `Browser.getWindowForTarget`, which Electron
 * does not implement. `window.resizeTo` in the renderer does work and resizes the native
 * window. A window the OS has maximized ignores it on Windows (and with some Linux window
 * managers): unmaximize it first, with the restore button of the title bar.
 */
export const RESIZE_SCRIPT = 'window.resizeTo(arguments[0], arguments[1]);';

/** How many pixels a window may miss the work area by and still count as maximized (Xvfb keeps it 1px short). */
export const WORK_AREA_TOLERANCE = 2;

/** The screen's work area (the screen without the taskbar, Dock or menu bar) in CSS pixels. */
export interface WorkArea {
	left: number;
	top: number;
	width: number;
	height: number;
}

/** Reads the work area of the screen the window is on. Not affected by VS Code's zoom level. */
export const WORK_AREA_SCRIPT = 'return { left: screen.availLeft, top: screen.availTop, width: screen.availWidth, height: screen.availHeight };';

/** Moves the window; like `resizeTo`, `moveTo` works in VS Code where WebDriver's window commands do not. */
export const MOVE_SCRIPT = 'window.moveTo(arguments[0], arguments[1]);';

/** VS Code's size for a new empty window, used to restore a window that started maximized. */
export const DEFAULT_RESTORED_SIZE: WindowSize = { width: 1200, height: 800 };

/**
 * Whether a window of the given size fills the work area, as a maximized window does.
 * VS Code's own `maximized` workbench class is not used: it is not updated when the window is resized from the page.
 */
export function fillsWorkArea(size: WindowSize, area: WorkArea): boolean {
	return size.width >= area.width - WORK_AREA_TOLERANCE && size.height >= area.height - WORK_AREA_TOLERANCE;
}

/**
 * The size to restore a maximized window to when there is no size from before it was maximized
 * (VS Code starts maximized): VS Code's default window size, but at most 80% of the work area so
 * the restored window does not fill the screen again.
 */
export function defaultRestoredSize(area: WorkArea): WindowSize {
	return {
		width: Math.min(DEFAULT_RESTORED_SIZE.width, Math.round(area.width * 0.8)),
		height: Math.min(DEFAULT_RESTORED_SIZE.height, Math.round(area.height * 0.8)),
	};
}

/** Reads the work area of the screen. */
export async function readWorkArea(driver: ScriptDriver): Promise<WorkArea> {
	return driver.executeScript<WorkArea>(WORK_AREA_SCRIPT);
}

/**
 * Makes the window fill the work area, as maximizing it does. VS Code offers no way to call the
 * OS maximize from the page (on macOS, and with the default native window controls on Windows
 * and Linux, the maximize button is not part of the page), so the window is moved to the top
 * left corner of the work area and resized to it.
 *
 * @returns the size the window ended up with
 */
export async function fillWorkArea(
	driver: ScriptDriver,
	area: WorkArea,
	timeout: number,
	pollInterval = 100,
	inset: WindowSize = NO_INSET,
): Promise<WindowSize> {
	await driver.executeScript(MOVE_SCRIPT, area.left, area.top);
	return resizeWindow(driver, area.width, area.height, timeout, { pollInterval, tolerance: WORK_AREA_TOLERANCE, inset });
}

/** Throws when the size is not a positive whole number of pixels. */
export function validateWindowSize(width: number, height: number): void {
	for (const [name, value] of [
		['width', width],
		['height', height],
	] as const) {
		if (!Number.isInteger(value) || value <= 0) {
			throw new RangeError(`Window ${name} must be a positive integer, got ${value}`);
		}
	}
}

function sameState(a: WindowState, b: WindowState): boolean {
	return (
		a.outer[0] === b.outer[0] &&
		a.outer[1] === b.outer[1] &&
		a.inner[0] === b.inner[0] &&
		a.inner[1] === b.inner[1] &&
		a.workbench?.[0] === b.workbench?.[0] &&
		a.workbench?.[1] === b.workbench?.[1]
	);
}

/**
 * Whether the workbench has been laid out to fill the viewport (or there is no workbench).
 * Allows 1px for rounding: with a zoom level other than 0 (`window.zoomLevel`) the viewport
 * size is a rounded number of zoomed CSS pixels.
 */
function workbenchFitsViewport(state: WindowState): boolean {
	return state.workbench === undefined || (Math.abs(state.workbench[0] - state.inner[0]) <= 1 && Math.abs(state.workbench[1] - state.inner[1]) <= 1);
}

/** No frame around the window: the outer size is the window size (macOS, Linux). */
export const NO_INSET: WindowSize = { width: 0, height: 0 };

/** The most a window frame can plausibly add, to keep a bad measurement from skewing every size. */
const MAX_INSET = 32;

/** The window size of a window state: its outer size without the frame inset. */
export function sizeOf(state: WindowState, inset: WindowSize = NO_INSET): WindowSize {
	return { width: state.outer[0] - inset.width, height: state.outer[1] - inset.height };
}

/** Reads the current window size. */
export async function readWindowSize(driver: ScriptDriver, inset: WindowSize = NO_INSET): Promise<WindowSize> {
	return sizeOf(await driver.executeScript<WindowState>(WINDOW_STATE_SCRIPT), inset);
}

/** How far the window is resized to measure its frame inset. */
const MEASURE_STEP = 100;

/** Smallest size the window is shrunk to while measuring, safely above VS Code's 400x270 minimum. */
const MEASURE_MIN: WindowSize = { width: 500, height: 370 };

/**
 * Measures how much larger `outerWidth`/`outerHeight` are than the size `resizeTo` sets. On
 * Windows the outer size includes the invisible resize borders (8px left, right and bottom at
 * 100% scaling), while `resizeTo` sets the visible size, so the two have to be told apart.
 *
 * A window the OS has maximized covers exactly the work area with its visible part, so its
 * inset is the outer size minus the work area. Otherwise the window is resized to a slightly
 * smaller size, which shows how much larger the outer size is than the size requested, and then
 * resized back. Shrinking, not growing: a window that already fills the screen cannot grow.
 *
 * @param maximizedIn the work area when the OS has the window maximized
 * @returns the inset, or undefined when it could not be measured: the OS ignored the probe
 * resize, or the result is not a plausible frame
 */
export async function measureFrameInset(driver: ScriptDriver, timeout: number, maximizedIn?: WorkArea, pollInterval = 100): Promise<WindowSize | undefined> {
	const outer = await readWindowSize(driver);
	let inset: WindowSize;
	if (maximizedIn) {
		inset = { width: outer.width - maximizedIn.width, height: outer.height - maximizedIn.height };
	} else {
		const step = (value: number, min: number) => (value - MEASURE_STEP >= min ? value - MEASURE_STEP : value + MEASURE_STEP);
		const probe = { width: step(outer.width, MEASURE_MIN.width), height: step(outer.height, MEASURE_MIN.height) };
		const message = `The VS Code window did not settle within ${timeout} ms`;
		await driver.executeScript(RESIZE_SCRIPT, probe.width, probe.height);
		const measured = sizeOf(await waitForLayout(driver, timeout, message, pollInterval, outer));
		if (measured.width === outer.width && measured.height === outer.height) {
			// the OS ignored the probe (a maximized window): nothing measured, nothing to undo
			return undefined;
		}
		inset = { width: measured.width - probe.width, height: measured.height - probe.height };
		if (!plausibleInset(inset)) {
			// the OS did not apply the probe size exactly: put the window back as it was
			await driver.executeScript(RESIZE_SCRIPT, outer.width, outer.height);
			await waitForLayout(driver, timeout, message, pollInterval, measured);
			return undefined;
		}
		// back to the size the window had: its outer size without the inset
		await driver.executeScript(RESIZE_SCRIPT, outer.width - inset.width, outer.height - inset.height);
		await waitForLayout(driver, timeout, message, pollInterval, measured);
	}
	return plausibleInset(inset) ? inset : undefined;
}

function plausibleInset(inset: WindowSize): boolean {
	return inset.width >= 0 && inset.height >= 0 && inset.width <= MAX_INSET && inset.height <= MAX_INSET;
}

/**
 * Waits until the window and the workbench layout have settled: the window and the workbench
 * report the same size in two reads in a row, and the workbench fills the viewport.
 *
 * The OS applies a resize asynchronously, so right after a resize request the old size can
 * still look settled. With `changedFrom`, an unchanged outer size only counts as settled once
 * the grace period (half the timeout by default) has passed: by then the window either changed
 * or the OS kept it at its size. A busy machine that applies the resize late is still waited for.
 *
 * @param changedFrom the outer size before the resize, when a change is expected
 * @param grace how long an unchanged size does not count as settled, in milliseconds
 * @returns the settled state
 */
export async function waitForLayout(
	driver: ScriptDriver,
	timeout: number,
	message: string,
	pollInterval = 100,
	changedFrom?: WindowSize,
	grace = timeout / 2,
): Promise<WindowState> {
	const startedMs = Date.now();
	let previous: WindowState | undefined;
	// the wait resolves with the state the condition last returned
	return (await driver.wait<WindowState | false>(
		async () => {
			const state = await driver.executeScript<WindowState>(WINDOW_STATE_SCRIPT);
			const stable = previous !== undefined && sameState(previous, state);
			previous = state;
			const unchanged = state.outer[0] === changedFrom?.width && state.outer[1] === changedFrom?.height;
			if (unchanged && Date.now() - startedMs < grace) {
				return false;
			}
			// a new size also needs a second read: the workbench lays out after the resize event
			return stable && workbenchFitsViewport(state) ? state : false;
		},
		timeout,
		message,
		pollInterval,
	)) as WindowState;
}

/** Optional settings of {@link resizeWindow}. */
export interface ResizeOptions {
	/** how often to read the window state while waiting, in milliseconds (default: 100) */
	pollInterval?: number;
	/** how many pixels the window may miss the requested size by without a warning (default: 0) */
	tolerance?: number;
	/** the frame the outer size includes, see {@link measureFrameInset} (default: none) */
	inset?: WindowSize;
	/** how long to wait for the OS to apply the resize before taking an unchanged size as final (default: half the timeout) */
	grace?: number;
}

/**
 * Resizes the window and waits until the workbench layout has settled: the window and the
 * workbench report the same size in two reads in a row, and the workbench fills the viewport.
 * The window need not reach the requested size: the OS or VS Code may stop it at another one,
 * for example when it does not fit on the screen or is smaller than VS Code's minimum size.
 *
 * @returns the size the window ended up with
 */
export async function resizeWindow(driver: ScriptDriver, width: number, height: number, timeout: number, options: ResizeOptions = {}): Promise<WindowSize> {
	const { pollInterval = 100, tolerance = 0, inset = NO_INSET, grace } = options;
	validateWindowSize(width, height);
	const outerBefore = await readWindowSize(driver);
	const before = { width: outerBefore.width - inset.width, height: outerBefore.height - inset.height };
	await driver.executeScript(RESIZE_SCRIPT, width, height);
	// a window already at the requested size does not change
	const expectChange = before.width !== width || before.height !== height;
	const settled = await waitForLayout(
		driver,
		timeout,
		`The VS Code window did not settle at ${width}x${height} within ${timeout} ms`,
		pollInterval,
		expectChange ? outerBefore : undefined,
		grace,
	);
	const actual = sizeOf(settled, inset);
	if (Math.abs(actual.width - width) > tolerance || Math.abs(actual.height - height) > tolerance) {
		const unchanged = actual.width === before.width && actual.height === before.height;
		console.log(
			'\x1b[33m%s\x1b[0m',
			`WARNING: The VS Code window is ${actual.width}x${actual.height} instead of the requested ${width}x${height}. ` +
				(unchanged
					? 'The window did not change its size: on Windows, and with some Linux window managers, a maximized window cannot be resized ' +
						'unless VS Code draws its own window controls: keep ExTester\'s default "window.controlsStyle": "custom" in the VS Code settings.'
					: 'The window cannot be larger than the screen or smaller than VS Code allows (400x270).'),
		);
	}
	return actual;
}
