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
 * window, also when it is maximized.
 */
export const RESIZE_SCRIPT = 'window.resizeTo(arguments[0], arguments[1]);';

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
	return size.width >= area.width && size.height >= area.height;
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
export async function fillWorkArea(driver: ScriptDriver, area: WorkArea, timeout: number, pollInterval = 100): Promise<WindowSize> {
	await driver.executeScript(MOVE_SCRIPT, area.left, area.top);
	return resizeWindow(driver, area.width, area.height, timeout, pollInterval);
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

/** Reads the current window size. */
export async function readWindowSize(driver: ScriptDriver): Promise<WindowSize> {
	const state = await driver.executeScript<WindowState>(WINDOW_STATE_SCRIPT);
	return { width: state.outer[0], height: state.outer[1] };
}

/**
 * Resizes the window and waits until the workbench layout has settled: the window and the
 * workbench report the same size in two reads in a row, and the workbench fills the viewport.
 * The window need not reach the requested size: the OS or VS Code may stop it at another one,
 * for example when it does not fit on the screen or is smaller than VS Code's minimum size.
 *
 * @returns the size the window ended up with
 */
export async function resizeWindow(driver: ScriptDriver, width: number, height: number, timeout: number, pollInterval = 100): Promise<WindowSize> {
	validateWindowSize(width, height);
	await driver.executeScript(RESIZE_SCRIPT, width, height);

	let previous: WindowState | undefined;
	// the wait resolves with the state the condition last returned
	const settled = (await driver.wait<WindowState | false>(
		async () => {
			const state = await driver.executeScript<WindowState>(WINDOW_STATE_SCRIPT);
			const stable = previous !== undefined && sameState(previous, state);
			previous = state;
			// the requested size also needs a second read: the workbench lays out after the resize event
			return stable && workbenchFitsViewport(state) ? state : false;
		},
		timeout,
		`The VS Code window did not settle at ${width}x${height} within ${timeout} ms`,
		pollInterval,
	)) as WindowState;
	const actual = { width: settled.outer[0], height: settled.outer[1] };
	if (actual.width !== width || actual.height !== height) {
		console.log(
			'\x1b[33m%s\x1b[0m',
			`WARNING: The VS Code window is ${actual.width}x${actual.height} instead of the requested ${width}x${height}. ` +
				'The window cannot be larger than the screen or smaller than VS Code allows (400x270).',
		);
	}
	return actual;
}
