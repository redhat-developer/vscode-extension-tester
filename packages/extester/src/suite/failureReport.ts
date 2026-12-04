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
import type { Runnable } from 'mocha';
import * as path from 'node:path';
import sanitize from 'sanitize-filename';
import type { WebDriver } from 'selenium-webdriver';
import pjson from '../../package.json';

/**
 * Machine-readable report of a failed test or hook, written as JSON to `<storage>/reports/<run>/`
 * with the name of its screenshot, so that
 * CI tooling and AI agents can diagnose the failure without the console log.
 */
export interface FailureReport {
	/** Version of the report format. It changes when a field changes its meaning or is removed. */
	schemaVersion: 1;
	/**
	 * What failed: a test, a hook, or a global fixture of the run (`globalSetup`, `globalTeardown`),
	 * which starts or stops VS Code.
	 */
	type: 'test' | 'hook' | 'globalSetup' | 'globalTeardown';
	/** Title of the test, or of the hook, as Mocha reports it. */
	title: string;
	/** Titles of the suites and of the test or hook, outermost first. */
	titlePath: string[];
	/** Full title of the test or hook, as Mocha reports it. */
	fullTitle: string;
	/** Test file the test or hook is defined in, when Mocha knows it. */
	file?: string;
	/** For a hook failure: the kind and name of the hook, such as `"before each" hook: open editor`. */
	hook?: string;
	/** For a hook failure: the title of the test the hook ran for, if it ran for one. */
	hookTest?: string;
	/** When the failure was reported, as an ISO date. */
	time: string;
	error: {
		name: string;
		message: string;
		stack?: string;
		/** Expected and actual values of an assertion error, as Mocha shows them. */
		expected?: unknown;
		actual?: unknown;
	};
	/** The page object the failure came from: the innermost page object method in the stack. */
	pageObject?: {
		/** Class and method, such as `EditorView.openEditor`, when the stack names them. */
		method?: string;
		/** File, line and column of the frame. */
		location: string;
	};
	/** The locator of the element that could not be found, when the error names one. */
	locator?: {
		using: string;
		value: string;
	};
	/** Absolute path of the screenshot of the failure, when one was taken. */
	screenshot?: string;
	/** A trimmed snippet of the DOM of the area the test was working in, when VS Code was running. */
	dom?: DomSnippet;
	environment: FailureEnvironment;
}

/** The DOM of the area the test was working in. */
export interface DomSnippet {
	/** Which element the snippet is of, such as `div#workbench.parts.editor.part.editor`. */
	root: string;
	/** Whether the snippet was taken inside a frame, such as a webview, the driver was switched to. */
	inFrame: boolean;
	/** The outer HTML of the element, without styles, scripts and SVG content. */
	html: string;
	/** Whether {@link html} was cut at {@link failureReportLimits.domSnippet} characters. */
	truncated: boolean;
}

/** The versions the failure happened with. */
export interface FailureEnvironment {
	vscodeVersion: string;
	vscodeType: string;
	extesterVersion: string;
	platform: NodeJS.Platform;
	arch: string;
	nodeVersion: string;
	/** Version of Chromium in VS Code, when the driver reported it. */
	chromiumVersion?: string;
}

/** One line of the summary of a run, `failures.json`. */
export interface FailureSummaryEntry {
	type: FailureReport['type'];
	fullTitle: string;
	file?: string;
	message: string;
	/** Absolute path of the report of the failure, unless it could not be written. */
	report?: string;
	screenshot?: string;
}

/** The summary of a run, `failures.json`, written when a run has failures. */
export interface FailureSummary {
	schemaVersion: 1;
	time: string;
	environment: FailureEnvironment;
	failures: FailureSummaryEntry[];
}

/**
 * Limits of a failure report. Internal: the tests shorten them.
 */
export const failureReportLimits = {
	/** Most characters of the DOM snippet. */
	domSnippet: 20_000,
	/** Most characters of the error message and stack. Errors that print a whole DOM can be huge. */
	error: 20_000,
};

/** Name of the summary file of a run. */
export const SUMMARY_FILE = 'failures.json';

/** Where reports go and what they say about the run. */
export interface FailureReportsOptions {
	/** Folder of the reports of the run. Read when a report is written. */
	dir: () => string;
	/** Folder of the screenshots of the run. */
	screenshotsDir: () => string;
	/** The driver of VS Code, to read the DOM snippet; undefined, or throwing, when VS Code does not run. */
	driver: () => WebDriver | undefined;
	vscodeVersion: string;
	vscodeType: string;
}

/** What a report says about the failed test or hook, read when the failure is first seen. */
type Subject = Pick<FailureReport, 'type' | 'title' | 'titlePath' | 'fullTitle' | 'file' | 'hook' | 'hookTest'>;

/** A failure seen so far: its error, once Mocha reported it, and what was captured of it. */
interface Failure {
	subject: Subject;
	error?: unknown;
	reported: boolean;
	name?: string;
	screenshot?: string;
	dom?: DomSnippet;
	report?: string;
	time: string;
}

let active: FailureReports | undefined;

/** The reports of the current run, if `extest` writes them. */
export function activeFailureReports(): FailureReports | undefined {
	return active;
}

/**
 * Sets the reports that the tests and hooks of the test files capture their failures into.
 * @param reports The reports of the run, or undefined once the run ended.
 */
export function setActiveFailureReports(reports: FailureReports | undefined): void {
	active = reports;
}

/**
 * Writes a {@link FailureReport} for each failed test and failed hook of a run, and a
 * {@link FailureSummary} of the run.
 *
 * A failure is captured, with its screenshot and DOM snippet, while VS Code still shows it: inside
 * the failed test or hook, before Mocha runs any other hook. Mocha reports its error with the `fail`
 * event of its runner, after the capture. The report is written once both are known. A failure that
 * was not captured inside the test or hook, such as a timeout, is captured by ExTester's own
 * `afterEach` hook when it is a test, and otherwise reported at the end of the run without a
 * screenshot. No method throws: a report that cannot be written must not break the test run.
 */
export class FailureReports {
	private readonly failures = new Map<Runnable, Failure>();
	private chromiumVersion?: string;

	constructor(private readonly options: FailureReportsOptions) {}

	/**
	 * Records the error of a failed test or hook, as Mocha's runner reports it with its `fail` event.
	 * @param runnable The failed test or hook.
	 * @param error Its error.
	 */
	recordError(runnable: Runnable, error: unknown): void {
		try {
			const failure = this.failure(runnable);
			failure.error ??= error;
			failure.reported = true;
			if (failure.name !== undefined) {
				this.write(failure);
			}
		} catch (err) {
			console.error(`Could not record the failure. Reason:\n${err}\n`);
		}
	}

	/**
	 * Captures the failure of a test or hook while VS Code still shows it: the DOM snippet, and the
	 * screenshot that was just taken.
	 * @param runnable The failed test or hook.
	 * @param name Name of its screenshot, without extension; the report gets the same name.
	 * @param screenshotTaken Whether the screenshot was written.
	 * @param signal Aborted when the capture took too long: it then records nothing more.
	 */
	async capture(runnable: Runnable, name: string, screenshotTaken: boolean, signal?: AbortSignal): Promise<void> {
		try {
			const failure = this.failure(runnable);
			// The screenshot was taken within the time limit: keep it, also when the DOM is not read in time.
			if (screenshotTaken) {
				failure.screenshot = path.join(this.options.screenshotsDir(), `${name}.png`);
			}
			failure.name = name;
			let dom: DomSnippet | undefined;
			try {
				dom = await this.readDom();
			} catch (err) {
				console.error(`Could not capture the DOM of the failure. Reason:\n${err}\n`);
			}
			if (signal?.aborted || failure.report !== undefined) {
				// Given up: the report is written without the DOM, which may show what runs next.
				return;
			}
			failure.dom = dom;
			if (failure.reported) {
				this.write(failure);
			}
		} catch (err) {
			console.error(`Could not capture the failure. Reason:\n${err}\n`);
		}
	}

	/**
	 * Records the failure of a global fixture of the run, which Mocha does not report as a failed
	 * test or hook: the start of VS Code and the global setup fixtures when no test ran, or the global
	 * teardown fixtures and the shutdown of VS Code.
	 * @param type Which fixture failed.
	 * @param error Its error.
	 */
	recordGlobalError(type: 'globalSetup' | 'globalTeardown', error: unknown): void {
		try {
			const title = type === 'globalSetup' ? 'global setup' : 'global teardown';
			const failure: Failure = {
				subject: { type, title, titlePath: [title], fullTitle: title },
				error,
				reported: true,
				time: new Date().toISOString(),
			};
			this.failures.set({} as Runnable, failure);
		} catch (err) {
			console.error(`Could not record the failure. Reason:\n${err}\n`);
		}
	}

	/**
	 * Writes the reports of the failures that were not captured, and the summary of the run when it
	 * has failures. The summary lists every failure, also one whose report could not be written.
	 * @returns Path of the summary, or undefined when there is none.
	 */
	finish(): string | undefined {
		try {
			const entries: FailureSummaryEntry[] = [];
			for (const failure of this.failures.values()) {
				if (failure.reported) {
					this.write(failure);
					entries.push({
						type: failure.subject.type,
						fullTitle: failure.subject.fullTitle,
						file: failure.subject.file,
						message: errorMessage(failure.error),
						report: failure.report,
						screenshot: failure.screenshot,
					});
				}
			}
			if (entries.length === 0) {
				return undefined;
			}
			const summary: FailureSummary = {
				schemaVersion: 1,
				time: new Date().toISOString(),
				environment: this.environment(),
				failures: entries,
			};
			const file = path.join(this.options.dir(), SUMMARY_FILE);
			fs.mkdirpSync(path.dirname(file));
			fs.writeFileSync(file, JSON.stringify(summary, undefined, 2));
			return file;
		} catch (err) {
			console.error(`Could not write the summary of the failures. Reason:\n${err}\n`);
			return undefined;
		}
	}

	private failure(runnable: Runnable): Failure {
		let failure = this.failures.get(runnable);
		if (!failure) {
			failure = { subject: describeRunnable(runnable), reported: false, time: new Date().toISOString() };
			this.failures.set(runnable, failure);
		}
		return failure;
	}

	/** Writes the report of a failure, once. */
	private write(failure: Failure): void {
		if (failure.report !== undefined) {
			return;
		}
		try {
			const report = this.report(failure);
			const dir = this.options.dir();
			// A captured failure has the unique name of its screenshot; another one gets a name of its own.
			const file = failure.name === undefined ? uniqueFile(dir, reportName(failure.subject), this.failures) : path.join(dir, `${failure.name}.json`);
			fs.mkdirpSync(dir);
			fs.writeFileSync(file, JSON.stringify(report, undefined, 2));
			failure.report = file;
		} catch (err) {
			console.error(`Could not write the report of the failure. Reason:\n${err}\n`);
		}
	}

	private report(failure: Failure): FailureReport {
		const error = describeError(failure.error);
		return {
			schemaVersion: 1,
			...failure.subject,
			time: failure.time,
			error,
			pageObject: findPageObject(error.stack) ?? findPageObjectInCauses(failure.error),
			locator: findLocator(failure.error),
			screenshot: failure.screenshot,
			dom: failure.dom,
			environment: this.environment(),
		};
	}

	private environment(): FailureEnvironment {
		return {
			vscodeVersion: this.options.vscodeVersion,
			vscodeType: this.options.vscodeType,
			extesterVersion: pjson.version,
			platform: process.platform,
			arch: process.arch,
			nodeVersion: process.version,
			chromiumVersion: this.chromiumVersion,
		};
	}

	/** Reads the DOM snippet of the area the test was working in, if VS Code runs. */
	private async readDom(): Promise<DomSnippet | undefined> {
		let driver: WebDriver | undefined;
		try {
			driver = this.options.driver();
		} catch {
			return undefined;
		}
		if (!driver) {
			return undefined;
		}
		if (this.chromiumVersion === undefined) {
			try {
				const version = (await driver.getCapabilities()).getBrowserVersion();
				this.chromiumVersion = version ?? undefined;
			} catch {
				// the version is optional
			}
		}
		const snippet = (await driver.executeScript(DOM_SNIPPET_SCRIPT, failureReportLimits.domSnippet)) as DomSnippet | null;
		return snippet ?? undefined;
	}
}

/** Whether a runnable is a hook. Mocha sets `type` on tests and hooks, but its types leave it out. */
function isHook(runnable: Runnable): boolean {
	return (runnable as Runnable & { type?: string }).type === 'hook';
}

/**
 * What a report says about a failed test or hook. Read when the failure is seen, while the hook's
 * title and its suite's shared context still name the test it ran for: Mocha changes them later.
 * @param runnable The failed test or hook.
 */
export function describeRunnable(runnable: Runnable): Subject {
	const subject: Subject = {
		type: isHook(runnable) ? 'hook' : 'test',
		title: runnable.title,
		titlePath: runnable.titlePath(),
		fullTitle: runnable.fullTitle(),
		file: runnable.file,
	};
	if (subject.type === 'hook') {
		const hook = runnable as Runnable & { originalTitle?: string; ctx?: { currentTest?: Runnable } };
		const name = hook.originalTitle ?? runnable.title;
		subject.hook = name;
		// Mocha titles a hook that ran for a test `<hook> for "<test>"`.
		const suffix = runnable.title.startsWith(`${name} for "`) && runnable.title.endsWith('"') ? runnable.title.slice(name.length + 6, -1) : undefined;
		subject.hookTest = suffix === undefined ? undefined : (hook.ctx?.currentTest?.title ?? suffix);
	}
	return subject;
}

/**
 * Name of the report of a failure that has no screenshot: named like a screenshot would be.
 * @param subject The failed test or hook.
 */
function reportName(subject: Subject): string {
	const title = subject.type === 'hook' ? subject.titlePath.join('.') : subject.fullTitle;
	return fitFileName(sanitize(title)) || 'failure';
}

/** Most bytes of a file name on Linux, macOS and Windows. */
const MAX_FILE_NAME_BYTES = 255;

/**
 * Cuts the name of a screenshot or report so that `<name>-<n>.json` and `<name>-<n>.png` fit in a
 * file name. `sanitize-filename` cuts names to 255 bytes without room for an extension.
 * @param name The name, without extension.
 */
export function fitFileName(name: string): string {
	const max = MAX_FILE_NAME_BYTES - '-999.json'.length;
	const characters = [...name];
	while (Buffer.byteLength(characters.join('')) > max) {
		characters.pop();
	}
	return characters.join('');
}

/**
 * Path of a new report: `<name>.json`, or `<name>-2.json` and so on when another failure of the run
 * already has that name, such as two tests with the same full title.
 */
function uniqueFile(dir: string, name: string, failures: Map<Runnable, Failure>): string {
	const taken = new Set(
		[...failures.values()]
			.flatMap((failure) => [failure.report, failure.name === undefined ? undefined : path.join(dir, `${failure.name}.json`)])
			.filter((file) => file !== undefined),
	);
	let file = path.join(dir, `${name}.json`);
	let suffix = 1;
	while (taken.has(file)) {
		suffix++;
		file = path.join(dir, `${name}-${suffix}.json`);
	}
	return file;
}

function truncate(text: string, limit: number): string {
	return text.length > limit ? `${text.slice(0, limit)}… [truncated ${text.length - limit} characters]` : text;
}

/** A value as text, also a symbol or an object whose `toString` throws. */
function text(value: unknown): string {
	try {
		return String(value);
	} catch {
		return Object.prototype.toString.call(value);
	}
}

function errorMessage(error: unknown): string {
	return truncate(text(error instanceof Error ? (error.message ?? '') : error), failureReportLimits.error);
}

/** The stack of an error, when it has one that is text. */
function stackOf(error: unknown): string | undefined {
	const stack = error instanceof Error ? (error.stack as unknown) : undefined;
	return typeof stack === 'string' ? stack : undefined;
}

/** The parts of an error that a report keeps. */
export function describeError(error: unknown): FailureReport['error'] {
	if (!(error instanceof Error)) {
		return { name: typeof error, message: errorMessage(error) };
	}
	const { expected, actual, showDiff } = error as Error & { expected?: unknown; actual?: unknown; showDiff?: boolean };
	const described: FailureReport['error'] = {
		name: text(error.name),
		message: errorMessage(error),
		stack: stackOf(error) === undefined ? undefined : truncate(stackOf(error) as string, failureReportLimits.error),
	};
	if (showDiff !== false && (expected !== undefined || actual !== undefined)) {
		described.expected = jsonSafe(expected);
		described.actual = jsonSafe(actual);
	}
	return described;
}

/** A value as JSON can hold it: as is when it serializes, otherwise as a string. */
function jsonSafe(value: unknown): unknown {
	try {
		const json = JSON.stringify(value);
		if (json === undefined) {
			return String(value);
		}
		return json.length > failureReportLimits.error ? truncate(json, failureReportLimits.error) : value;
	} catch {
		return String(value);
	}
}

/** Folders of the page objects, compiled or not, in this repository or installed, on every platform. */
const PAGE_OBJECT_FOLDERS = ['page-objects/out/', 'page-objects/src/', 'page-objects\\out\\', 'page-objects\\src\\'];

/**
 * Finds the page object a failure came from: the innermost frame of the stack in a page object file.
 * A frame reads `at [async] Class.method (file:line:column)`, or `at file:line:column` without a name.
 * @param stack The stack of the error.
 */
export function findPageObject(stack: string | undefined): FailureReport['pageObject'] {
	for (const line of stack?.split('\n') ?? []) {
		const frame = line.trim();
		if (!frame.startsWith('at ') || !PAGE_OBJECT_FOLDERS.some((folder) => frame.includes(folder))) {
			continue;
		}
		const call = frame.slice('at '.length).replace(/^async /, '');
		const open = call.indexOf(' (');
		if (open < 0 || !call.endsWith(')')) {
			return { location: call };
		}
		return { method: call.slice(0, open).replace(/^new /, ''), location: call.slice(open + 2, -1) };
	}
	return undefined;
}

/**
 * Finds the page object a failure came from in the stacks of the errors that caused it. Selenium
 * creates the error of a wait that timed out in a timer, so its own stack does not lead back to the
 * page object that waited; a page object that wraps it in its own error, with the Selenium error as
 * `cause`, is found here.
 * @param error The error.
 */
export function findPageObjectInCauses(error: unknown): FailureReport['pageObject'] {
	const seen = new Set<unknown>([error]);
	for (
		let current = (error as { cause?: unknown } | undefined)?.cause;
		current instanceof Error && !seen.has(current);
		current = (current as Error & { cause?: unknown }).cause
	) {
		seen.add(current);
		const found = findPageObject(stackOf(current));
		if (found) {
			return found;
		}
	}
	return undefined;
}

/** Selenium's message when an element was not found: `Unable to locate element: {"method":"css selector","selector":".x"}`. */
const LOCATE_ELEMENT = /Unable to locate element: (\{.*?\})(?:\s|$)/;

/** Selenium's `By.toString()` in the message of a wait, such as `Waiting for element to be located By(css selector, .x)`. */
const BY = /By\((css selector|xpath|id|name|class name|tag name|link text|partial link text), /;

/**
 * Reads the value of `By(<using>, <value>)` from where the value starts: up to the parenthesis that
 * closes `By(`, counting the parentheses of the value, such as those of XPath's `contains()`. When the
 * value's parentheses are not balanced on the line, it runs to the last `)` of the line.
 * @param line The rest of the line after `By(<using>, `.
 */
function byValue(line: string): string | undefined {
	let depth = 1;
	for (let i = 0; i < line.length; i++) {
		if (line[i] === '(') {
			depth++;
		} else if (line[i] === ')' && --depth === 0) {
			return line.slice(0, i);
		}
	}
	const last = line.lastIndexOf(')');
	return last < 0 ? undefined : line.slice(0, last);
}

/**
 * Finds the locator of the element a failure could not find, in the message of its error or of the
 * errors that caused it.
 * @param error The error.
 */
export function findLocator(error: unknown): FailureReport['locator'] {
	const seen = new Set<unknown>();
	for (let current = error; current instanceof Error && !seen.has(current); current = (current as Error & { cause?: unknown }).cause) {
		seen.add(current);
		const message = text(current.message);
		const locator = locatorOfMissingElement(message) ?? locatorOfWait(message);
		if (locator) {
			return locator;
		}
	}
	return undefined;
}

/** The locator in Selenium's `Unable to locate element: {...}`, if the message has one. */
function locatorOfMissingElement(message: string): FailureReport['locator'] {
	const locate = LOCATE_ELEMENT.exec(message);
	if (!locate) {
		return undefined;
	}
	try {
		const { method, selector } = JSON.parse(locate[1]) as { method?: unknown; selector?: unknown };
		return typeof method === 'string' && typeof selector === 'string' ? { using: method, value: selector } : undefined;
	} catch {
		// not Selenium's format
		return undefined;
	}
}

/** The locator in the `By(<using>, <value>)` of a wait, if the message has one. */
function locatorOfWait(message: string): FailureReport['locator'] {
	const by = BY.exec(message);
	if (!by) {
		return undefined;
	}
	const value = byValue(message.slice(by.index + by[0].length).split('\n')[0]);
	return value === undefined ? undefined : { using: by[1], value };
}

/**
 * Runs in VS Code: finds the area the test was working in and returns its trimmed outer HTML.
 * The area is an open overlay (dialog, quick pick, context menu, hover, suggestions) when there is
 * one, otherwise the workbench part, editor group or view around the focused element, otherwise
 * the whole document of the current frame. VS Code renders context menus in the open shadow root of
 * a `.shadow-root-host` element: overlays are looked for there too.
 *
 * The HTML is written by walking the DOM and stops at the size limit, so a large area such as the
 * whole workbench costs no more than the limit. The content of an open shadow root, at any depth, is
 * kept in a `<template shadowrootmode="open">`. Scripts, styles, canvases, the content of SVG
 * elements, inline style attributes (which Monaco sets on every line) and whitespace between
 * elements are left out; an element that its inline style hid gets `data-hidden`.
 */
const DOM_SNIPPET_SCRIPT = String.raw`
const limit = arguments[0];
const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const shadowRoots = [...document.querySelectorAll('.shadow-root-host')].map((host) => host.shadowRoot).filter(Boolean);
const OVERLAYS = [
	[document, '.monaco-dialog-box'],
	[document, '.quick-input-widget'],
	...shadowRoots.map((shadow) => [shadow, '.monaco-menu']),
	[document, '.context-view .monaco-menu'],
	[document, '.monaco-hover'],
	[document, '.suggest-widget'],
];
const AREAS = ['.editor-group-container', '.pane', '.notification-toast', '.part'];
let root;
for (const [scope, selector] of OVERLAYS) {
	const overlay = [...scope.querySelectorAll(selector)].find(visible);
	if (overlay) { root = overlay; break; }
}
const focused = document.activeElement;
if (!root && focused && focused !== document.body) {
	for (const selector of AREAS) {
		const area = focused.closest(selector);
		if (area) { root = area; break; }
	}
}
root = root || document.querySelector('.monaco-workbench') || document.body || document.documentElement;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SKIP = new Set(['script', 'style', 'link', 'canvas', 'noscript']);
const escapeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttribute = (text) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
let html = '';
let truncated = false;
const write = (text) => {
	if (html.length + text.length > limit) {
		html += text.slice(0, limit - html.length);
		truncated = true;
	} else {
		html += text;
	}
};
const walk = (node) => {
	if (truncated) return;
	if (node.nodeType === Node.TEXT_NODE) {
		if (node.data.trim()) write(escapeText(node.data));
		return;
	}
	if (node.nodeType !== Node.ELEMENT_NODE) return;
	const tag = node.localName;
	if (SKIP.has(tag)) return;
	let attributes = '';
	for (const attribute of node.attributes) {
		if (attribute.name !== 'style') attributes += ' ' + attribute.name + '="' + escapeAttribute(attribute.value) + '"';
	}
	if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) attributes += ' data-hidden=""';
	write('<' + tag + attributes + '>');
	if (VOID.has(tag)) return;
	if (tag !== 'svg') {
		if (node.shadowRoot) {
			write('<template shadowrootmode="open">');
			for (const child of node.shadowRoot.childNodes) walk(child);
			write('</template>');
		}
		for (const child of (tag === 'template' ? node.content : node).childNodes) walk(child);
	}
	write('</' + tag + '>');
};
walk(root);
const id = root.id ? '#' + root.id : '';
const classes = typeof root.className === 'string' && root.className.trim() ? '.' + root.className.trim().split(/\s+/).join('.') : '';
const inShadowRoot = root.getRootNode() instanceof ShadowRoot;
return { root: (inShadowRoot ? 'shadow-root > ' : '') + root.tagName.toLowerCase() + id + classes, inFrame: window !== window.top, html, truncated };
`;
