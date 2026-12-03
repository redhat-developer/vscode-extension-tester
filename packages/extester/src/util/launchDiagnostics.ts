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

import * as path from 'node:path';
import * as fs from 'fs-extra';

/**
 * Diagnostics for a VS Code instance that dies before ChromeDriver can attach.
 *
 * Every such early exit — a rejected argument, a single-instance handoff to a
 * leftover VS Code, a native crash — reaches the user as the same opaque
 * "session not created: Chrome instance exited" (or, on Windows, "Chrome failed
 * to start: crashed", because Chromium reports any unrecognised non-zero exit
 * code there as a crash). The helpers below collect what VS Code itself left
 * behind so the error can say why.
 */

/**
 * Environment variables that turn the Electron binary into something other
 * than a browser. `ELECTRON_RUN_AS_NODE` makes Code.exe run as plain Node,
 * which rejects ChromeDriver's Chromium switches and exits immediately;
 * `ELECTRON_NO_ATTACH_CONSOLE` detaches the Windows console and swallows the
 * startup output the diagnostics rely on. Both leak in when tests are started
 * from a process spawned by another Electron/VS Code host.
 */
export const ELECTRON_LAUNCH_BLOCKING_ENV = ['ELECTRON_RUN_AS_NODE', 'ELECTRON_NO_ATTACH_CONSOLE'];

/**
 * Environment variables VS Code resolves its user data folder from before it
 * looks at `--user-data-dir` (microsoft/vscode src/vs/platform/environment/node/userDataPath.ts).
 * With either set, VS Code ignores the folder ExTester passes and writes its
 * DevToolsActivePort file elsewhere, so ChromeDriver waits for it until it
 * gives up with "DevToolsActivePort file doesn't exist" (#2072), or VS Code
 * hands its arguments to the user's own running instance and exits.
 * `VSCODE_PORTABLE` leaks into every terminal and task of a portable VS Code,
 * because VS Code keeps it when it sanitizes the terminal environment.
 */
export const USER_DATA_OVERRIDE_ENV = ['VSCODE_PORTABLE', 'VSCODE_APPDATA'];

/**
 * Copy of `env` without variables that break launching VS Code as a browser
 * or make it ignore the user data folder ExTester launches it with.
 * Matching is case-insensitive because Windows environment names are.
 */
export function browserLaunchEnvironment(env: NodeJS.ProcessEnv): Record<string, string> {
	const blocked = new Set([...ELECTRON_LAUNCH_BLOCKING_ENV, ...USER_DATA_OVERRIDE_ENV]);
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		if (value !== undefined && !blocked.has(key.toUpperCase())) {
			result[key] = value;
		}
	}
	return result;
}

/** True for the selenium error ChromeDriver returns when the browser never came up. */
export function isSessionNotCreated(err: unknown): boolean {
	if (!(err instanceof Error)) {
		return false;
	}
	return err.name === 'SessionNotCreatedError' || /session not created/i.test(err.message);
}

// ChromeDriver's own entries carry --readable-timestamp's prefix, e.g.
// "[11-21-2026 16:23:06.354831][INFO]: ..."
const DRIVER_LINE = /^\[\d{2}-\d{2}-\d{4} \d{2}:\d{2}:\d{2}\.\d+\]\[[A-Z]+\]:/;
const LAUNCH_LINE = /\]: Launching chrome: /;
// native stack trace ChromeDriver appends to some errors
const DRIVER_STACK_LINE = /^(Stacktrace:|#\d+ 0x|\s*\(No symbol\))/;

/**
 * Extract what the browser process itself printed during its last launch from
 * a ChromeDriver log written with --enable-chrome-logs: everything after the
 * last "Launching chrome:" entry that is not ChromeDriver's own output.
 *
 * @param logText ChromeDriver log contents
 * @param maxLines keep only the last maxLines lines of browser output
 */
export function extractBrowserOutput(logText: string, maxLines: number = 40): string[] {
	const lines = logText.split(/\r?\n/);
	const start = lastLaunchIndex(lines);
	if (start < 0) {
		return [];
	}
	const output: string[] = [];
	// ChromeDriver pretty-prints JSON payloads over several lines after an
	// entry ending in "{" or "["; skip them until the closing bracket at column 0.
	let jsonCloser: string | undefined;
	for (const line of lines.slice(start + 1)) {
		if (jsonCloser) {
			jsonCloser = line === jsonCloser ? undefined : jsonCloser;
		} else if (DRIVER_LINE.test(line)) {
			jsonCloser = jsonBlockCloser(line);
		} else if (isBrowserLine(line)) {
			output.push(line);
		}
	}
	return output.slice(-maxLines);
}

/** Index of the last ChromeDriver "Launching chrome:" entry, or -1. */
function lastLaunchIndex(lines: string[]): number {
	for (let i = lines.length - 1; i >= 0; i--) {
		if (DRIVER_LINE.test(lines[i]) && LAUNCH_LINE.test(lines[i])) {
			return i;
		}
	}
	return -1;
}

/** Closing bracket of a JSON payload a ChromeDriver entry opens, if any. */
function jsonBlockCloser(driverLine: string): string | undefined {
	const trimmed = driverLine.trimEnd();
	if (trimmed.endsWith('{')) {
		return '}';
	}
	return trimmed.endsWith('[') ? ']' : undefined;
}

/** A non-driver line worth reporting: not blank and not part of a native stack trace. */
function isBrowserLine(line: string): boolean {
	return line.trim() !== '' && !DRIVER_STACK_LINE.test(line);
}

/**
 * Newest VS Code main-process log (`<user-data-dir>/logs/<session>/main.log`)
 * written at or after `sinceMs`, or undefined when VS Code did not get that far.
 */
export function findLatestMainLog(userDataDir: string, sinceMs: number): string | undefined {
	const logsDir = path.join(userDataDir, 'logs');
	if (!fs.existsSync(logsDir)) {
		return undefined;
	}
	let latest: { file: string; mtime: number } | undefined;
	for (const session of fs.readdirSync(logsDir)) {
		const file = path.join(logsDir, session, 'main.log');
		try {
			const mtime = fs.statSync(file).mtimeMs;
			if (mtime >= sinceMs && (!latest || mtime > latest.mtime)) {
				latest = { file, mtime };
			}
		} catch {
			// session without a main.log
		}
	}
	return latest?.file;
}

/** Files under `dir` (recursively) modified at or after `sinceMs`. */
export function listNewFiles(dir: string, sinceMs: number): string[] {
	if (!fs.existsSync(dir)) {
		return [];
	}
	const found: string[] = [];
	const walk = (current: string) => {
		for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
			const full = path.join(current, entry.name);
			if (entry.isDirectory()) {
				walk(full);
			} else if (entry.isFile() && fs.statSync(full).mtimeMs >= sinceMs) {
				found.push(full);
			}
		}
	};
	walk(dir);
	return found.sort((a, b) => a.localeCompare(b));
}

/** Indent each line for nesting under a section heading. */
function indent(lines: string[]): string {
	return lines.map((line) => '  ' + line).join('\n');
}

function tail(file: string, maxLines: number): string[] {
	try {
		const lines = fs
			.readFileSync(file, 'utf-8')
			.split(/\r?\n/)
			.filter((line) => line.trim() !== '');
		return lines.slice(-maxLines);
	} catch {
		return [];
	}
}

export interface LaunchFailureContext {
	/** the selenium error ChromeDriver returned */
	error: Error;
	/** path of the VS Code binary ChromeDriver launched */
	codePath: string;
	/** ChromeDriver log file (written with --enable-chrome-logs) */
	chromeDriverLog: string;
	/** the --user-data-dir VS Code was launched with */
	userDataDir: string;
	/** the --crash-reporter-directory VS Code was launched with */
	crashesDir: string;
	/** epoch ms just before the launch, to ignore artifacts of earlier runs */
	launchStartedMs: number;
	platform?: NodeJS.Platform;
	/** environment the launch ran in, defaults to process.env */
	env?: NodeJS.ProcessEnv;
}

// ChromeDriver ~128 to ~146 replaced "Chrome instance exited" with this text
// whenever --user-data-dir was passed, whatever the real reason for the exit was.
const USER_DATA_DIR_IN_USE = /user data directory is already in use/i;
// ChromeDriver gave up waiting for the browser while it was still running
const DEVTOOLS_PORT_TIMEOUT = /DevToolsActivePort file doesn't exist/i;

/**
 * Concrete problems detectable from the error and the environment, as opposed
 * to the generic list of common causes.
 */
export function detectLaunchProblems(errorMessage: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
	const problems: string[] = [];
	if (platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) {
		problems.push(
			'Neither DISPLAY nor WAYLAND_DISPLAY is set, so VS Code has no display to open its window on and exits right away. On headless Linux (CI runners, containers) run the tests under Xvfb, e.g. `xvfb-run -a npx extest setup-and-run ...`.',
		);
	}
	if (USER_DATA_DIR_IN_USE.test(errorMessage)) {
		problems.push(
			'ChromeDriver says the user data directory is "already in use", but this ChromeDriver version reports that for any VS Code exit during launch, because ExTester always passes --user-data-dir. Another instance using the folder is only one possible reason; the VS Code output and logs here show the actual one.',
		);
	}
	if (DEVTOOLS_PORT_TIMEOUT.test(errorMessage)) {
		problems.push(
			'VS Code was still running when ChromeDriver stopped waiting for the DevToolsActivePort file that VS Code writes into its user data folder. Either VS Code used another user data folder than the --user-data-dir ExTester passed (ExTester removes VSCODE_PORTABLE and VSCODE_APPDATA from the launch environment because they override it), or its startup was blocked, e.g. by a system permission dialog or security software. On macOS, check System Settings > Privacy & Security for a prompt about the VS Code app in the storage folder.',
		);
	}
	return problems;
}

/**
 * Build the message for a VS Code instance that exited before ChromeDriver
 * could attach: the original error, VS Code's own startup output, its main
 * log, new crash dumps, and the usual causes.
 */
export function formatLaunchFailure(ctx: LaunchFailureContext): string {
	const platform = ctx.platform ?? process.platform;
	const timedOut = DEVTOOLS_PORT_TIMEOUT.test(ctx.error.message);
	const sections: string[] = [
		timedOut
			? 'VS Code did not finish starting: ChromeDriver gave up waiting for it to report its DevTools port.'
			: 'VS Code exited during launch, before ChromeDriver could connect to it.',
		`ChromeDriver reported: ${ctx.error.message.split('\n')[0]}`,
	];
	const problems = detectLaunchProblems(ctx.error.message, platform, ctx.env ?? process.env);
	if (problems.length > 0) {
		sections.push(`Detected:\n${indent(problems.map((problem) => '- ' + problem))}`);
	}
	if (platform === 'win32' && !timedOut) {
		sections.push(
			`Note: on Windows ChromeDriver reports almost any non-zero exit code as "crashed"; this usually means VS Code refused to start, not that it hit a native crash.`,
		);
	}

	let browserOutput: string[] = [];
	try {
		browserOutput = extractBrowserOutput(fs.readFileSync(ctx.chromeDriverLog, 'utf-8'));
	} catch {
		// log missing or unreadable — fall through to the other sources
	}
	if (browserOutput.length > 0) {
		sections.push(`VS Code output (from ${ctx.chromeDriverLog}):\n${indent(browserOutput)}`);
	} else {
		sections.push(`VS Code printed nothing during launch. Full ChromeDriver log: ${ctx.chromeDriverLog}`);
	}

	const mainLog = findLatestMainLog(ctx.userDataDir, ctx.launchStartedMs);
	if (mainLog) {
		const lines = tail(mainLog, 20);
		if (lines.length > 0) {
			sections.push(`VS Code main log (${mainLog}):\n${indent(lines)}`);
		}
	}

	// Crashpad also keeps its own settings.dat and metadata here; only .dmp files are dumps
	const dumps = listNewFiles(ctx.crashesDir, ctx.launchStartedMs).filter((file) => file.endsWith('.dmp'));
	if (dumps.length > 0) {
		sections.push(`Crash dumps written during launch:\n${indent(dumps)}`);
	}

	sections.push(
		[
			'Common causes:',
			'  - a VS Code instance from a previous run is still using the same storage folder; close leftover Code/ChromeDriver processes',
			`  - the VS Code binary is missing, incomplete or blocked (antivirus, missing execute permission): ${ctx.codePath}`,
			platform === 'win32'
				? '  - the runner has no interactive desktop session or GPU and is missing the Visual C++ runtime that VS Code needs'
				: '  - required system libraries or a display (e.g. Xvfb on headless Linux) are missing',
			`  - the exact launch command is in the ChromeDriver log: ${ctx.chromeDriverLog}`,
		].join('\n'),
	);
	return sections.join('\n\n');
}
