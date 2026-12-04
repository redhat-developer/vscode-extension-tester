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

import * as childProcess from 'child_process';
import * as fs from 'fs-extra';
import * as path from 'path';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { satisfies } from 'compare-versions';
import { HIDDEN_WINDOW_ENV } from './hiddenWindow';
import * as vsce from '@vscode/vsce';
import type { IPackageOptions } from '@vscode/vsce';
import { VSRunner } from '../suite/runner';
import { Unpack } from './unpack';
import { logging } from 'selenium-webdriver';
import { Download } from './download';
import { DEFAULT_STORAGE_FOLDER } from '../extester';

export enum ReleaseQuality {
	Stable = 'stable',
	Insider = 'insider',
}

export interface CustomPageObjectsOptions {
	/**
	 * Path to a JavaScript or TypeScript module that exports a `locators` object
	 * matching the LocatorDiff shape. These locators are deep-merged
	 * into the built-in locators after version resolution, before tests run.
	 */
	locatorsPath: string;
}

export interface RunOptions {
	/** version of VS Code to test against, defaults to latest */
	vscodeVersion?: string;
	/** path to custom settings json file */
	settings?: string;
	/** remove the extension's directory as well (if present) */
	cleanup?: boolean;
	/** path to a custom mocha configuration file */
	config?: string;
	/** logging level of the Webdriver */
	logLevel?: logging.Level;
	/** try to perform all setup without internet connection, needs all requirements pre-downloaded manually */
	offline?: boolean;
	/** list of resources to be opened by VS Code */
	resources: string[];
	/** custom page objects locator contribution to load at startup */
	customPageObjects?: CustomPageObjectsOptions;
	/** Display language locale for VS Code (e.g. 'ru', 'zh-cn', 'fr'). Requires the matching language pack extension to be installed. */
	locale?: string;
	/** path to a custom keybindings.json file (JSONC array) seeded into the test instance */
	keybindings?: string;
	/** path to a folder of snippet files seeded into the test instance's User/snippets */
	snippets?: string;
	/** experimental: launch VS Code (1.147+) with a window that is never shown or focused */
	hiddenWindow?: boolean;
}

/** User files seeded into the test instance's user data dir at startup */
export interface SeedFilesOptions {
	/** path to a custom keybindings.json file (JSONC array) */
	keybindings?: string;
	/** path to a folder of snippet files */
	snippets?: string;
}

/**
 * Validate and seed a custom keybindings file into the test instance's user
 * dir. The file is JSONC (like VS Code's own keybindings.json) and must have
 * an array root; it is copied verbatim so comments survive.
 *
 * @param sourcePath path to the user-supplied keybindings file
 * @param userDir the `User` directory inside the test instance's user data dir
 */
export function seedKeybindingsFile(sourcePath: string, userDir: string): void {
	let text = '';
	try {
		text = fs.readFileSync(sourcePath).toString();
	} catch (err) {
		throw new Error(`Unable to read keybindings from ${sourcePath}:\n ${err}`);
	}
	const errors: ParseError[] = [];
	const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
	if (errors.length > 0) {
		const { error, offset } = errors[0];
		const line = text.slice(0, offset).split('\n').length;
		throw new Error(`Error parsing the keybindings file from ${sourcePath}:\n ${printParseErrorCode(error)} at line ${line} (offset ${offset})`);
	}
	if (!Array.isArray(parsed)) {
		const rootType = parsed === null ? 'null' : typeof parsed;
		throw new Error(`Keybindings file ${sourcePath} must contain a JSON array at the root, got ${rootType}`);
	}
	fs.mkdirpSync(userDir);
	fs.copyFileSync(sourcePath, path.join(userDir, 'keybindings.json'));
	console.log(`Writing keybindings to ${path.join(userDir, 'keybindings.json')}`);
}

/**
 * Seed a folder of snippet files into the test instance's `User/snippets`
 * directory (both `<language>.json` and `*.code-snippets` files work there).
 *
 * @param sourceDir folder containing the snippet files
 * @param userDir the `User` directory inside the test instance's user data dir
 */
export function seedSnippetsDir(sourceDir: string, userDir: string): void {
	let stat: fs.Stats;
	try {
		stat = fs.statSync(sourceDir);
	} catch (err) {
		throw new Error(`Unable to read snippets from ${sourceDir}:\n ${err}`);
	}
	if (!stat.isDirectory()) {
		throw new Error(`Snippets path ${sourceDir} must be a directory`);
	}
	const target = path.join(userDir, 'snippets');
	fs.copySync(sourceDir, target);
	console.log(`Writing snippets to ${target}`);
}

/**
 * Remove a directory, retrying once after a short delay when the OS reports
 * it busy (EBUSY/EPERM — typically a straggling process from a previous run
 * still holding a handle). If the retry fails too, throw with a clear message:
 * continuing with a half-wiped settings dir produces nondeterministic state
 * that is far harder to debug than a failed startup.
 */
export async function removeDirWithRetry(dir: string): Promise<void> {
	try {
		fs.removeSync(dir);
		return;
	} catch (e: unknown) {
		const code = (e as NodeJS.ErrnoException).code;
		if (code !== 'EBUSY' && code !== 'EPERM') {
			throw e;
		}
	}
	await new Promise((resolve) => setTimeout(resolve, 500));
	try {
		fs.removeSync(dir);
	} catch (e: unknown) {
		throw new Error(
			`Could not clean the settings directory ${dir} (${(e as NodeJS.ErrnoException).code}). ` +
				`A process from a previous run may still be holding files there — close any leftover VS Code/ChromeDriver processes and retry.`,
		);
	}
}

/**
 * Framework-injected user settings for the tested VS Code instance.
 * Custom settings from --code_settings are merged ON TOP of these.
 *
 * INVARIANT: every value here must stay scalar. VS Code replaces
 * object-valued settings whole at each scope, so the shallow spread in
 * VSBrowser.start() is only faithful while no default is an object or
 * array — a unit test guards this.
 *
 * @param codeVersion literal VS Code version being launched (gates
 * settings that only exist in newer versions)
 */
export function getDefaultSettings(codeVersion: string): Record<string, string | boolean | number> {
	return {
		// Never let the tested VS Code instance update itself mid-run: on macOS
		// the background updater replaces application files while tests execute,
		// which manifests as "Your Code installation appears to be corrupt" and a
		// dead extension host ("version mismatch") partway through a session.
		'update.mode': 'none',
		'update.showReleaseNotes': false,
		// current enum form — the deprecated boolean `false` triggers a VS Code
		// settings migration that rewrites settings.json shortly after launch
		'extensions.autoUpdate': 'off',
		'extensions.autoCheckUpdates': false,
		'workbench.editor.enablePreview': false,
		'workbench.startupEditor': 'none',
		'window.titleBarStyle': 'custom',
		'window.commandCenter': false,
		'window.dialogStyle': 'custom',
		// VS Code draws its own minimize/maximize/restore buttons in the title bar on Windows
		// and Linux (ignored on macOS). With the default native controls they are not part of
		// the page, so tests could not unmaximize the window: VSBrowser.setSize/restore and the
		// WindowControls page object need these buttons.
		'window.controlsStyle': 'custom',
		'window.restoreFullscreen': true,
		'window.newWindowDimensions': 'maximized',
		'security.workspace.trust.enabled': false,
		'files.simpleDialog.enable': true,
		'terminal.integrated.copyOnSelection': true,
		'workbench.secondarySideBar.defaultVisibility': 'hidden',
		'workbench.welcomePage.experimentalOnboarding': false,
		'workbench.welcomePage.walkthroughs.openOnInstall': false,
		'workbench.editor.useModal': 'off',
		'workbench.enableExperiments': false,
		'workbench.experimental.modernUI': false,
		// Disable workbench animations: VS Code >=1.133 fades the quick input
		// out over 0.15s on close, so an isDisplayed() check right after
		// accepting a pick still sees the widget. Whether motion is on depends
		// on the OS reduced-motion preference (GitHub windows/macos runners
		// report it, Xvfb linux does not), making runs environment-dependent.
		'workbench.reduceMotion': 'on',
		// Workbench chrome hovers (tab/tree-row/action-bar/status-bar tooltips)
		// are DOM overlays that appear while the WebDriver pointer rests on the
		// last click point and never auto-hide, deadlocking the next click's
		// pre-dispatch hit-test (ElementClickInterceptedError). There is no
		// off-switch upstream, but the delay has no maximum — push it out of
		// reach (7 days). Editor content hovers stay untouched: extension
		// authors legitimately test their HoverProviders.
		'workbench.hover.delay': 604_800_000,
		// Same hazard class: sticky scroll is a permanent overlay that eats
		// clicks aimed at the top editor lines once the editor is scrolled.
		'editor.stickyScroll.enabled': false,
		...(satisfies(codeVersion, '>=1.101.0') ? { 'window.menuStyle': 'custom' } : {}),
	};
}

/**
 * List the keys in `custom` that change a value in `defaults`.
 * Used to warn when user-supplied settings override the framework's
 * injected defaults, several of which the page objects depend on.
 */
export function overriddenDefaultKeys(defaults: Record<string, unknown>, custom: Record<string, unknown>): string[] {
	return Object.keys(custom).filter((key) => key in defaults && defaults[key] !== custom[key]);
}

/**
 * Check whether a folder about to be opened carries workspace settings
 * (`.vscode/settings.json`) that shadow user-supplied custom settings.
 * Workspace scope wins over user scope in VS Code, so a shadowed custom
 * setting silently stops applying the moment the folder is opened — while
 * the injected user-scope settings.json still shows the custom value.
 *
 * Best-effort: unreadable or malformed workspace files yield no results,
 * never an error.
 *
 * @param resourcePath path to the resource being opened
 * @param custom the user-supplied custom settings
 * @returns the shadowed keys with the workspace value that wins
 */
export function findShadowedSettings(resourcePath: string, custom: Record<string, unknown>): { key: string; workspaceValue: unknown }[] {
	try {
		if (!fs.statSync(resourcePath).isDirectory()) {
			return [];
		}
		const workspaceFile = path.join(resourcePath, '.vscode', 'settings.json');
		if (!fs.existsSync(workspaceFile)) {
			return [];
		}
		// lenient parse: workspace files are JSONC and may be malformed — this
		// only powers a warning, so never let it fail the run
		const workspace: unknown = parseJsonc(fs.readFileSync(workspaceFile).toString(), [], { allowTrailingComma: true });
		if (workspace === null || typeof workspace !== 'object' || Array.isArray(workspace)) {
			return [];
		}
		const workspaceSettings = workspace as Record<string, unknown>;
		return Object.keys(custom)
			.filter((key) => key in workspaceSettings && workspaceSettings[key] !== custom[key])
			.map((key) => ({ key, workspaceValue: workspaceSettings[key] }));
	} catch {
		return [];
	}
}

/**
 * Settings that ExTester's always-on launch flags override regardless of what
 * settings.json says. CLI flags take precedence over settings in VS Code, so a
 * custom value trying to re-enable one of these features is silently dead.
 */
const FLAG_SHADOWED_SETTINGS: { key: string; flag: string; conflicts: (value: unknown) => boolean }[] = [
	{ key: 'security.workspace.trust.enabled', flag: '--disable-workspace-trust', conflicts: (value) => value === true },
	{ key: 'update.mode', flag: '--disable-updates', conflicts: (value) => value !== 'none' },
	{ key: 'telemetry.telemetryLevel', flag: '--disable-telemetry', conflicts: (value) => value !== 'off' },
	{ key: 'workbench.enableExperiments', flag: '--disable-experiments', conflicts: (value) => value === true },
	{ key: 'workbench.startupEditor', flag: '--skip-welcome', conflicts: (value) => value === 'welcomePage' },
];

/**
 * List warnings for custom settings that have no effect because an always-on
 * ExTester launch flag overrides them (CLI flags win over settings.json).
 */
export function flagConflictWarnings(custom: Record<string, unknown>): string[] {
	return FLAG_SHADOWED_SETTINGS.filter(({ key, conflicts }) => key in custom && conflicts(custom[key])).map(
		({ key, flag }) => `${key}=${JSON.stringify(custom[key])} has no effect: overridden by the always-on launch flag ${flag}`,
	);
}

/**
 * Check that VS Code's IPC socket inside the user data dir fits the OS
 * AF_UNIX path limit (~104 bytes on macOS, ~108 on Linux). A too-deep
 * storage path makes the VS Code main process die instantly with
 * `listen EINVAL`, which ChromeDriver only surfaces as the cryptic
 * "session not created: Chrome instance exited".
 *
 * @param settingsDir the directory passed as --user-data-dir
 * @param platform target platform, defaults to the current one
 * @returns an actionable error message, or undefined when the path fits
 */
export function validateUserDataDirLength(settingsDir: string, platform: NodeJS.Platform = process.platform): string | undefined {
	if (platform === 'win32') {
		return undefined;
	}
	// widest socket name VS Code creates in the dir, e.g. "1.135-main.sock"
	const socketPath = `${settingsDir}/9.999-main.sock`;
	const limit = platform === 'darwin' ? 103 : 107;
	if (Buffer.byteLength(socketPath) > limit) {
		return (
			`The storage path is too long for VS Code's IPC socket (${Buffer.byteLength(socketPath)} > ${limit} bytes): ${settingsDir}\n` +
			`VS Code would fail to start with "Chrome instance exited". Use a shorter storage folder via -s/--storage or the TEST_RESOURCES environment variable.`
		);
	}
	return undefined;
}

/**
 * Applies the `EXTENSION_DEV_PATH` environment variable for a test run.
 *
 * `EXTENSION_DEV_PATH` is a documented, user-facing variable that makes ExTester
 * launch VS Code with `--extensionDevelopmentPath`, which loads an extension straight
 * from a folder instead of from an installed `.vsix`.
 *
 * When coverage is enabled the instrumented extension is whatever lives in the current
 * working directory, so that value has to win. In every other case the variable is left
 * exactly as the caller exported it: deleting it here silently dropped
 * `--extensionDevelopmentPath` from the launch arguments, so a user-supplied path had no
 * effect on the run.
 *
 * Either way the outcome is logged, because a set variable changes which build of the
 * extension VS Code loads: under `setup-and-run` it wins over the `.vsix` that was just
 * installed, and under `--coverage` it silently replaced the user's value.
 *
 * @param coverage whether the run instruments the extension in the current working directory
 * @param cwd the directory of the extension being instrumented
 * @param env the environment to mutate, defaults to `process.env`
 * @param log where to print the outcome, defaults to `console.log`
 */
export function applyExtensionDevPath(
	coverage: boolean | undefined,
	cwd: string,
	env: NodeJS.ProcessEnv = process.env,
	log: (...args: unknown[]) => void = console.log,
): void {
	if (coverage) {
		const userPath = env.EXTENSION_DEV_PATH;
		if (userPath && path.resolve(userPath) !== path.resolve(cwd)) {
			log('\x1b[33m%s\x1b[0m', `WARNING: --coverage overrides EXTENSION_DEV_PATH=${userPath} with the current working directory ${cwd}`);
		}
		env.EXTENSION_DEV_PATH = cwd;
	} else if (env.EXTENSION_DEV_PATH) {
		log(`EXTENSION_DEV_PATH is set: VS Code will load the extension under test from ${env.EXTENSION_DEV_PATH} instead of an installed .vsix`);
	}
}

/** defaults for the [[RunOptions]] */
export const DEFAULT_RUN_OPTIONS = {
	vscodeVersion: 'latest',
	settings: '',
	logLevel: logging.Level.INFO,
	offline: false,
	resources: [],
} satisfies RunOptions;

/**
 * Handles the VS Code instance used for testing.
 * Includes downloading, unpacking, launching, and version checks.
 */
/**
 * Resolve the VS Code executable inside a macOS app bundle.
 *
 * VS Code 1.131+ names the binary after the product (`Code` for stable,
 * `Code - Insiders` for the insider stream); builds before that ship it as
 * `Electron`. Returns undefined while the bundle does not exist yet.
 * Exported for unit tests; the class resolves lazily through it after download.
 */
export function resolveMacExecutable(codeFolder: string, type: ReleaseQuality): string | undefined {
	const macOsDir = path.join(codeFolder, 'Contents', 'MacOS');
	const candidates = type === ReleaseQuality.Insider ? ['Code - Insiders', 'Electron'] : ['Code', 'Electron'];
	for (const name of candidates) {
		const candidate = path.join(macOsDir, name);
		if (fs.existsSync(candidate)) {
			return candidate;
		}
	}
	// Unknown name (a future rename): an app bundle carries exactly one executable in Contents/MacOS.
	if (fs.existsSync(macOsDir)) {
		const files = fs.readdirSync(macOsDir).filter((entry) => fs.statSync(path.join(macOsDir, entry)).isFile());
		if (files.length === 1) {
			return path.join(macOsDir, files[0]);
		}
	}
	return undefined;
}

/** One component entry in VS Code's cgmanifest.json */
type ManifestRegistration = { version?: string; component?: { git?: { name?: string } } };

export class CodeUtil {
	private readonly codeFolder: string;
	private readonly downloadPlatform: string;
	private readonly downloadFolder: string;
	private readonly releaseType: ReleaseQuality;
	private executablePath!: string;
	private macExecutableResolved = false;
	private cliPath!: string;
	private cliPathResolved = false;
	private cliEnv!: string;
	private availableVersions: string[];
	private readonly extensionsFolder: string | undefined;
	private readonly coverage: boolean | undefined;
	private readonly env: NodeJS.ProcessEnv = { ...process.env };
	private cachedCodeVersion: string | undefined;

	/**
	 * Create an instance of code handler
	 * @param folder Path to folder where all the artifacts will be stored.
	 * @param extensionsFolder Path to use as extensions directory by VS Code.
	 * Defaults to the `EXTENSIONS_FOLDER` environment variable when not given.
	 */
	constructor(folder: string = DEFAULT_STORAGE_FOLDER, type: ReleaseQuality = ReleaseQuality.Stable, extensionsFolder?: string, coverage?: boolean) {
		this.availableVersions = [];
		this.downloadPlatform = this.getPlatform();
		this.downloadFolder = path.resolve(folder);
		const extensionsDir = extensionsFolder ?? process.env.EXTENSIONS_FOLDER;
		this.extensionsFolder = extensionsDir ? path.resolve(extensionsDir) : undefined;
		this.coverage = coverage;
		this.releaseType = type;

		if (type === ReleaseQuality.Stable) {
			this.codeFolder = path.join(this.downloadFolder, process.platform === 'darwin' ? 'Visual Studio Code.app' : `VSCode-${this.downloadPlatform}`);
		} else {
			this.codeFolder = path.join(
				this.downloadFolder,
				process.platform === 'darwin' ? 'Visual Studio Code - Insiders.app' : `VSCode-${this.downloadPlatform}-insider`,
			);
		}
		this.findExecutables();
		// remove unsafe env variables from current process to avoid spam messages like:
		// Node.js environment variables are disabled because this process is invoked by other apps.
		// See https://github.com/microsoft/vscode/issues/204005
		for (const key in this.env) {
			if (key.startsWith('NODE_')) {
				delete this.env[key];
			}
		}
	}

	/**
	 * Get all versions for the given release stream
	 */
	async getVSCodeVersions(): Promise<string[]> {
		const apiUrl = `https://update.code.visualstudio.com/api/releases/${this.releaseType}`;
		return await Download.getJSON<string[]>(apiUrl);
	}

	/**
	 * Resolve `latest` to the newest version of this release stream. Any other
	 * version is checked against the stream, as {@link downloadVSCode} checks it.
	 * @throws when the version is not available in this release stream
	 */
	async resolveVersion(version: string): Promise<string> {
		await this.checkCodeVersion(version);
		return version === 'latest' ? this.availableVersions[0] : version;
	}

	/**
	 * Get the folder that holds all test resources
	 */
	getStorageFolder(): string {
		return this.downloadFolder;
	}

	/**
	 * Get the release stream this instance downloads from
	 */
	getReleaseType(): ReleaseQuality {
		return this.releaseType;
	}

	/**
	 * Download and unpack VS Code for testing purposes
	 *
	 * @param version VS Code version to get, default latest
	 * @param noCache whether to skip using cached version
	 */
	async downloadVSCode(version: string = 'latest', noCache: boolean = false): Promise<void> {
		await this.checkCodeVersion(version);
		const literalVersion = version === 'latest' ? this.availableVersions[0] : version;
		if (this.releaseType === ReleaseQuality.Stable && literalVersion !== this.availableVersions[0]) {
			console.log(
				'\x1b[33m%s\x1b[0m',
				`\n\nWARNING: You are using the outdated VS Code version '${literalVersion}'. The latest stable version is '${this.availableVersions[0]}'.\n\n`,
			);
		}

		console.log(`Downloading VS Code: ${literalVersion} / ${this.releaseType}`);
		if (!fs.existsSync(this.getExecutablePath()) || this.getExistingCodeVersion() !== literalVersion || noCache) {
			this.cachedCodeVersion = undefined;
			fs.mkdirpSync(this.downloadFolder);

			const url = ['https://update.code.visualstudio.com', version, this.downloadPlatform, this.releaseType].join('/');
			const isTarGz = this.downloadPlatform.includes('linux');
			const fileExtension = isTarGz ? 'tar.gz' : 'zip';
			let versionPart = '';
			if (this.releaseType === ReleaseQuality.Stable) {
				versionPart = `-${this.releaseType}`;
			}

			let fileName;
			if (noCache) {
				fileName = this.releaseType + '.' + fileExtension;
			} else {
				fileName = literalVersion + versionPart + '.' + fileExtension;
			}
			const zipPath = path.join(this.downloadFolder, fileName);

			if (!noCache && fs.existsSync(zipPath)) {
				console.log(`VS Code archive ${fileName} already exists in storage folder, skipping download`);
			} else {
				console.log(`Downloading VS Code from: ${url}`);
				await Download.getFile(url, zipPath, true);
				console.log(`Downloaded VS Code into ${zipPath}`);
			}

			// A corrupted archive (truncated download, stale cache entry) produces a broken
			// VS Code install that fails much later in confusing ways ("installation appears
			// to be corrupt", extension host not starting). Verify the archive up front and
			// re-download once before unpacking.
			if (!this.verifyArchiveIntegrity(zipPath)) {
				console.warn(`VS Code archive ${fileName} is corrupted, re-downloading...`);
				await fs.remove(zipPath);
				await Download.getFile(url, zipPath, true);
				if (!this.verifyArchiveIntegrity(zipPath)) {
					throw new Error(`Downloaded VS Code archive is corrupted: ${zipPath}`);
				}
			}

			const tempPrefix = path.join(this.downloadFolder, 'vscode-temp-');
			console.log(`Unpacking VS Code into ${this.downloadFolder}`);
			const target = await fs.mkdtemp(tempPrefix);

			try {
				await Unpack.unpack(zipPath, target);
				let rootDir = target;
				const files = await fs.readdir(target);
				if (files.length === 1) {
					rootDir = path.join(target, files[0]);
				}
				await fs.move(rootDir, this.codeFolder, { overwrite: true });
				if (process.platform === 'darwin') {
					// Remove macOS quarantine attribute that may be inherited from the downloaded
					// zip on newer macOS versions (Sequoia / Tahoe), which would prevent
					// the hardened-runtime app bundle from launching via ChromeDriver.
					try {
						childProcess.execSync(`xattr -r -d com.apple.quarantine "${this.codeFolder}"`, { stdio: 'ignore', timeout: 30_000 });
					} catch {
						// xattr -d exits non-zero when the attribute is absent. Verify that
						// quarantine is actually gone; only fail if it persists.
						try {
							const attrs = childProcess.execSync(`xattr "${this.codeFolder}"`, { timeout: 10_000 }).toString();
							if (attrs.includes('com.apple.quarantine')) {
								throw new Error(`Failed to remove quarantine attribute from ${this.codeFolder}`);
							}
						} catch (verifyErr) {
							if (verifyErr instanceof Error && verifyErr.message.includes('Failed to remove quarantine')) {
								throw verifyErr;
							}
							// xattr listing itself failed — attribute is likely absent
						}
					}
				}
				console.log('Success!');
				if (noCache) {
					await fs.remove(zipPath);
					console.log('Removed downloaded archive as --no_cache is active');
				}
			} finally {
				await fs.remove(target);
			}
		} else {
			console.log('VS Code exists in local cache, skipping download');
		}
	}

	/**
	 * Check that a downloaded VS Code archive is a readable, complete archive.
	 * Returns true when the archive passes the check or when no suitable
	 * verification tool is available on the current platform.
	 */
	private verifyArchiveIntegrity(archive: string): boolean {
		if (process.platform === 'win32') {
			// No archive test tool is guaranteed to exist on Windows — skip verification
			return true;
		}
		try {
			if (archive.endsWith('.tar.gz')) {
				childProcess.execSync(`tar -tzf "${archive}"`, { stdio: 'ignore', timeout: 120_000 });
			} else {
				childProcess.execSync(`unzip -t -qq "${archive}"`, { stdio: 'ignore', timeout: 120_000 });
			}
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Install your extension into the test instance of VS Code
	 */
	installExtension(vsix?: string, id?: string, preRelease?: boolean): void {
		const pjson = require(path.resolve('package.json'));
		if (id) {
			return this.installExt(id, preRelease);
		}
		const vsixPath = path.resolve(vsix || `${pjson.name}-${pjson.version}.vsix`);
		this.installExt(vsixPath);
	}

	/**
	 * Install extension dependencies from marketplace
	 */
	installDependencies(): void {
		const pjson = require(path.resolve('package.json'));
		const deps = pjson.extensionDependencies;
		if (!deps) {
			return;
		}
		for (const id of deps as string[]) {
			this.installExt(id);
		}
	}

	private getCliPath(): string {
		if (process.platform === 'win32' && !this.cliPathResolved) {
			this.cliPathResolved = true;
			this.cliPath = this.findWindowsCliPath();
		}
		return this.cliPath;
	}

	private getCliInitCommand(): string {
		// --no-deprecation: VS Code's own cliProcessMain.js still calls url.parse(), which Node 22+
		// (bundled since VS Code ~1.100) reports as DEP0169 on stderr during --install-extension.
		// Cannot use the targeted --disable-warning=DEP0169 flag: it requires Node >= 20.11,
		// but the minimum supported VS Code (1.90) ships Node 20.9.
		return `${this.cliEnv} "${this.getExecutablePath()}" --no-deprecation "${this.getCliPath()}"`;
	}

	private installExt(pathOrID: string, preRelease?: boolean): void {
		let command = `${this.getCliInitCommand()} --force --install-extension "${pathOrID}"`;
		if (preRelease) {
			command += ' --pre-release';
		}
		if (this.extensionsFolder) {
			command += ` --extensions-dir="${this.extensionsFolder}"`;
		}
		command += ` --user-data-dir="${path.join(this.downloadFolder, 'settings')}"`;
		childProcess.execSync(command, { stdio: 'inherit', timeout: 120_000 });
	}

	/**
	 * Write user-supplied custom settings into the test instance's user data
	 * dir so that CLI-driven steps running before the browser starts (e.g.
	 * marketplace extension installs, which honor settings like `http.proxy`)
	 * see them too. `VSBrowser.start()` later wipes the dir and rewrites the
	 * file merged with the framework defaults.
	 *
	 * @param settingsPath path to the custom settings file; no-op when empty
	 */
	writeUserSettings(settingsPath: string): void {
		if (!settingsPath) {
			return;
		}
		const settings = this.parseSettings(settingsPath);
		const target = path.join(this.downloadFolder, 'settings', 'User', 'settings.json');
		fs.mkdirpSync(path.dirname(target));
		fs.writeJSONSync(target, settings, { spaces: '\t' });
		console.log(`Writing code settings for setup phase to ${target}`);
	}

	/**
	 * Open files/folders in running vscode
	 * @param paths vararg paths to files or folders to open
	 */
	open(...paths: string[]): void {
		const segments = paths.map((f) => `"${f}"`).join(' ');
		const userDataDir = path.join(this.downloadFolder, 'settings');
		// Unlike --install-extension, an open request is not handled by cli.js itself: it
		// spawns a second, detached Electron process (without ELECTRON_RUN_AS_NODE) that
		// forwards the paths to the running instance over IPC. That process initializes the
		// Chromium sandbox before any VS Code code runs, so on Linux hosts where the sandbox
		// is unavailable (chrome-sandbox not setuid root, or unprivileged user namespaces
		// blocked by AppArmor on Ubuntu 24.04+) it aborts immediately. Because it is detached
		// with its output ignored, the CLI still exits 0 and nothing gets opened. The test
		// instance itself is launched with --no-sandbox, so the forwarding process needs it too.
		const command = `${this.getCliInitCommand()} -r ${segments} --no-sandbox --user-data-dir="${userDataDir}"`;
		childProcess.execSync(command, { timeout: 30000 });
	}

	/**
	 * Download a vsix file
	 * @param vsixURL URL of the vsix file
	 */
	async downloadExtension(vsixURL: string): Promise<string> {
		fs.mkdirpSync(this.downloadFolder);
		const fileName = path.basename(vsixURL);
		const target = path.join(this.downloadFolder, fileName);
		if (!fileName.endsWith('.vsix')) {
			throw new Error('The URL does not point to a vsix file');
		}

		console.log(`Downloading ${fileName}`);
		await Download.getFile(vsixURL, target);
		console.log('Success!');
		return target;
	}

	/**
	 * Package extension into a vsix file
	 * @param packageOptions vsce IPackageOptions to pass directly to vsce.createVSIX()
	 */
	async packageExtension(packageOptions?: IPackageOptions): Promise<void> {
		await vsce.createVSIX(packageOptions ?? {});
	}

	/**
	 * Uninstall the tested extension from the test instance of VS Code
	 *
	 * @param cleanup remove the extension's directory as well.
	 */
	uninstallExtension(cleanup?: boolean): void {
		if (cleanup) {
			// resolved only when actually uninstalling — the no-op path must work
			// from a directory without a package.json (e.g. plain test runs)
			const pjson = require(path.resolve('package.json'));
			const extension = `${pjson.publisher}.${pjson.name}`;
			let command = `${this.getCliInitCommand()} --uninstall-extension "${extension}"`;
			if (this.extensionsFolder) {
				command += ` --extensions-dir="${this.extensionsFolder}"`;
			}
			childProcess.execSync(command, { stdio: 'inherit', timeout: 60_000 });
		}
	}

	/**
	 * Run tests in your test environment using mocha
	 *
	 * @param testFilesPattern glob pattern of test files to run
	 * @param runOptions additional options for customizing the test run
	 *
	 * @return The exit code of the mocha process
	 */
	async runTests(testFilesPattern: string[], runOptions: RunOptions = DEFAULT_RUN_OPTIONS): Promise<number> {
		if (!runOptions.offline) {
			await this.checkCodeVersion(runOptions.vscodeVersion ?? DEFAULT_RUN_OPTIONS.vscodeVersion);
		} else {
			this.availableVersions = [this.getExistingCodeVersion()];
		}
		const literalVersion =
			runOptions.vscodeVersion === undefined || runOptions.vscodeVersion === 'latest' ? this.availableVersions[0] : runOptions.vscodeVersion;

		// Save the original environment so we can restore it after the test run
		const savedEnv = { ...process.env };

		const key = 'PATH';
		process.env[key] = [this.downloadFolder, process.env[key]].join(path.delimiter);
		process.env.TEST_RESOURCES = this.downloadFolder;
		if (this.extensionsFolder) {
			process.env.EXTENSIONS_FOLDER = this.extensionsFolder;
		} else {
			delete process.env.EXTENSIONS_FOLDER;
		}
		applyExtensionDevPath(this.coverage, process.cwd());
		if (runOptions.hiddenWindow) {
			process.env[HIDDEN_WINDOW_ENV] = 'true';
		}
		const runner = new VSRunner(
			this.getExecutablePath(),
			literalVersion,
			this.releaseType,
			runOptions.config,
			runOptions.customPageObjects,
			this.parseSettings(runOptions.settings ?? DEFAULT_RUN_OPTIONS.settings),
			runOptions.cleanup,
			runOptions.locale,
			{ keybindings: runOptions.keybindings, snippets: runOptions.snippets },
		);
		try {
			return await runner.runTests(testFilesPattern, this, runOptions.resources, runOptions.logLevel);
		} finally {
			// Restore the original process environment
			for (const envKey of Object.keys(process.env)) {
				if (!(envKey in savedEnv)) {
					delete process.env[envKey];
				}
			}
			Object.assign(process.env, savedEnv);
		}
	}

	/**
	 * Finds the version of chromium used for given VS Code version.
	 * Works only for versions 1.30+, older versions need to be checked manually
	 *
	 * @param codeVersion version of VS Code, default latest
	 * @param quality release stream, default stable
	 */
	async getChromiumVersion(codeVersion: string = 'latest'): Promise<string> {
		await this.checkCodeVersion(codeVersion);
		const literalVersion = codeVersion === 'latest' ? this.availableVersions[0] : codeVersion;

		// Prefer asking the installed binary itself: in ELECTRON_RUN_AS_NODE mode
		// process.versions.chrome carries the exact bundled Chromium version, which
		// avoids the network round-trip and cgmanifest's structure assumptions.
		const localChromium = this.getVersionFromMatchingInstall(literalVersion, () => this.getChromiumVersionFromBinary());
		if (localChromium) {
			return localChromium;
		}

		try {
			// the download must stay inside the try block so that a network failure
			// can still fall back to the offline lookup below
			const manifest = await this.downloadCgManifest(codeVersion, literalVersion);
			const version = CodeUtil.parseChromiumVersionFromManifest(manifest);
			if (!version) {
				throw new Error('No Chromium registration found in cgmanifest.json');
			}
			return version;
		} catch {
			let version = '';
			if (await fs.pathExists(this.codeFolder)) {
				version = this.getChromiumVersionOffline();
			}
			if (version === '') {
				throw new Error('Unable to determine required ChromeDriver version');
			}
			return version;
		}
	}

	/**
	 * Finds the version of Electron used for given VS Code version. Needed where
	 * ChromeDriver has to come from Electron's releases (Linux on ARM).
	 *
	 * @param codeVersion version of VS Code, default latest
	 */
	async getElectronVersion(codeVersion: string = 'latest'): Promise<string> {
		await this.checkCodeVersion(codeVersion);
		const literalVersion = codeVersion === 'latest' ? this.availableVersions[0] : codeVersion;

		const localElectron = this.getVersionFromMatchingInstall(literalVersion, () => this.getRuntimeVersionFromBinary('electron'));
		if (localElectron) {
			return localElectron;
		}

		let manifest: unknown;
		try {
			manifest = await this.downloadCgManifest(codeVersion, literalVersion);
		} catch {
			// reported below with the version that was asked for
		}
		const version = CodeUtil.parseComponentVersionFromManifest(manifest, 'electron');
		if (!version) {
			throw new Error(`Unable to determine the Electron version of VS Code ${literalVersion}`);
		}
		return version;
	}

	/**
	 * Run a version lookup against the installed VS Code binary, but only when
	 * the installed version is the one being asked about.
	 */
	private getVersionFromMatchingInstall(literalVersion: string, lookup: () => string | undefined): string | undefined {
		try {
			if (this.getExistingCodeVersion() === literalVersion) {
				return lookup();
			}
		} catch {
			// no usable local installation
		}
		return undefined;
	}

	/**
	 * Download VS Code's cgmanifest.json, which registers the bundled Chromium
	 * and Electron versions, for the release branch of a given version.
	 */
	private async downloadCgManifest(codeVersion: string, literalVersion: string): Promise<unknown> {
		let revision = literalVersion;
		if (literalVersion.endsWith('-insider')) {
			if (codeVersion === 'latest') {
				revision = 'main';
			} else {
				revision = literalVersion.substring(0, literalVersion.indexOf('-insider'));
				revision = `release/${revision.substring(0, revision.lastIndexOf('.'))}`;
			}
		} else {
			revision = `release/${revision.substring(0, revision.lastIndexOf('.'))}`;
		}

		const manifestPath = path.join(this.downloadFolder, 'manifest.json');
		await Download.getFile(`https://raw.githubusercontent.com/Microsoft/vscode/${revision}/cgmanifest.json`, manifestPath);
		return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
	}

	/**
	 * Pull the bundled Chromium version out of VS Code's cgmanifest.json.
	 * The chromium registration is matched by name — its position in the
	 * registrations array is not guaranteed — keeping the historical
	 * first-entry behavior as a fallback.
	 */
	static parseChromiumVersionFromManifest(manifest: unknown): string | undefined {
		return CodeUtil.parseComponentVersionFromManifest(manifest, 'chromium') ?? CodeUtil.getManifestRegistrations(manifest)[0]?.version;
	}

	/**
	 * Pull the version of a named component (e.g. electron) out of VS Code's
	 * cgmanifest.json. Returns undefined when it is not registered.
	 */
	static parseComponentVersionFromManifest(manifest: unknown, name: string): string | undefined {
		return CodeUtil.getManifestRegistrations(manifest).find((reg) => reg?.component?.git?.name === name)?.version;
	}

	private static getManifestRegistrations(manifest: unknown): ManifestRegistration[] {
		const registrations = (manifest as { registrations?: ManifestRegistration[] } | undefined)?.registrations;
		return Array.isArray(registrations) ? registrations : [];
	}

	/**
	 * Read the Chromium version straight from the installed VS Code binary:
	 * in ELECTRON_RUN_AS_NODE mode process.versions still exposes the baked-in
	 * chrome version. Returns undefined when the binary cannot be executed or
	 * does not report one.
	 */
	private getChromiumVersionFromBinary(): string | undefined {
		return this.getRuntimeVersionFromBinary('chrome');
	}

	/**
	 * Read a runtime version (chrome or electron) from the installed VS Code
	 * binary's process.versions in ELECTRON_RUN_AS_NODE mode.
	 */
	private getRuntimeVersionFromBinary(component: 'chrome' | 'electron'): string | undefined {
		const script = `console.log(process.versions.${component})`;
		let out: Buffer;
		try {
			const command = `${this.cliEnv} "${this.getExecutablePath()}"`;
			out = childProcess.execSync(`${command} -e "${script}"`, { env: this.env, timeout: 30_000 });
		} catch {
			return undefined;
		}
		const version = out.toString().trim().split('\n').pop()?.trim() ?? '';
		// Chromium versions have four parts, Electron versions three
		const pattern = component === 'chrome' ? /^\d+(\.\d+){3}$/ : /^\d+(\.\d+){2}$/;
		return pattern.test(version) ? version : undefined;
	}

	/**
	 * Check if VS Code exists in local cache along with an appropriate version of chromedriver
	 * without internet connection
	 */
	checkOfflineRequirements(): string {
		try {
			this.getExistingCodeVersion();
		} catch (err) {
			console.log('ERROR: Cannot find a local copy of VS Code in offline mode, exiting.');
			throw err;
		}
		return this.getChromiumVersionOffline();
	}

	/**
	 * Attempt to get chromium version from a downloaded copy of vs code
	 */
	getChromiumVersionOffline(): string {
		const manifestPath = path.join(this.codeFolder, 'resources', 'app', 'ThirdPartyNotices.txt');
		const text = fs.readFileSync(manifestPath).toString();
		const matches = new RegExp(/chromium\sversion\s(.*)\s\(/).exec(text);
		if (matches?.[1]) {
			return matches[1];
		}
		return '';
	}

	/**
	 * Get the root folder of VS Code instance
	 */
	getCodeFolder(): string {
		return this.codeFolder;
	}

	/**
	 * Getter for coverage enablement option
	 */
	get coverageEnabled() {
		return this.coverage;
	}

	/**
	 * Check if given version is available in the given stream
	 */
	private async checkCodeVersion(vscodeVersion: string): Promise<void> {
		if (this.availableVersions.length < 1) {
			this.availableVersions = await this.getVSCodeVersions();
		}
		if (vscodeVersion !== 'latest' && !this.availableVersions.includes(vscodeVersion)) {
			throw new Error(`Version ${vscodeVersion} is not available in ${this.releaseType} stream`);
		}
	}

	/**
	 * Check what VS Code version is present in the testing folder
	 */
	private getExistingCodeVersion(): string {
		if (this.cachedCodeVersion) {
			return this.cachedCodeVersion;
		}
		const command = `${this.cliEnv} "${this.getExecutablePath()}" "${this.getCliPath()}"`;
		const out = childProcess.execSync(`${command} -v`, { env: this.env, timeout: 30_000 });
		this.cachedCodeVersion = out.toString().split('\n')[0];
		return this.cachedCodeVersion;
	}

	/**
	 * Construct the platform string based on OS
	 */
	private getPlatform(): string {
		let platform: string = process.platform;
		const arch = process.arch;
		this.cliEnv = 'ELECTRON_RUN_AS_NODE=1';

		if (platform === 'linux') {
			platform += `-${CodeUtil.getLinuxDownloadArch(arch)}`;
		} else if (platform === 'win32') {
			switch (arch) {
				case 'arm64': {
					platform += '-arm64';
					break;
				}
				case 'x64': {
					platform += '-x64';
					break;
				}
				default: {
					throw new Error(`Unknown Platform: ${arch}`);
				}
			}
			platform += '-archive';
			this.cliEnv = `set ${this.cliEnv} &&`;
		} else if (platform === 'darwin') {
			platform += '-universal';
		}

		return platform;
	}

	/**
	 * VS Code's name for a Linux architecture in its download URLs and archive
	 * folders. Node calls 32-bit ARM 'arm', VS Code publishes it as 'armhf'
	 * (linux-arm is a 404); every other architecture keeps Node's name.
	 */
	static getLinuxDownloadArch(arch: string = process.arch): string {
		return arch === 'arm' ? 'armhf' : arch;
	}

	/**
	 * Get the executable path, resolving the macOS binary name lazily after download.
	 * VS Code 1.131+ renamed Contents/MacOS/Electron to the product name
	 * (Contents/MacOS/Code, or Contents/MacOS/Code - Insiders for the insider stream).
	 * On other platforms the path is fixed at construction time.
	 * Resolution is deferred until the bundle actually exists on disk
	 * (i.e. after VS Code has been downloaded and unpacked).
	 */
	private getExecutablePath(): string {
		if (process.platform === 'darwin' && !this.macExecutableResolved) {
			const resolved = resolveMacExecutable(this.codeFolder, this.releaseType);
			if (resolved) {
				this.executablePath = resolved;
				this.macExecutableResolved = true;
			}
			// not downloaded yet — leave executablePath as-is and retry next call
		}
		return this.executablePath;
	}

	/**
	 * Setup paths specific to used OS
	 */
	private findExecutables(): void {
		this.cliPath = path.join(this.codeFolder, 'resources', 'app', 'out', 'cli.js');
		switch (process.platform) {
			case 'darwin':
				// Resolved lazily in getExecutablePath() after download — see resolveMacExecutable()
				this.executablePath = path.join(this.codeFolder, 'Contents', 'MacOS', 'Electron');
				this.cliPath = path.join(this.codeFolder, 'Contents', 'Resources', 'app', 'out', 'cli.js');
				break;
			case 'win32':
				this.executablePath = path.join(this.codeFolder, 'Code.exe');
				if (this.releaseType === ReleaseQuality.Insider) {
					this.executablePath = path.join(this.codeFolder, 'Code - Insiders.exe');
				}
				// CLI path resolved lazily in getCliPath() after download (1.109+ uses random subfolder)
				break;
			case 'linux':
				this.executablePath = path.join(this.codeFolder, 'code');
				if (this.releaseType === ReleaseQuality.Insider) {
					this.executablePath = path.join(this.codeFolder, 'code-insiders');
				}
				break;
		}
	}

	/**
	 * Resolve CLI path on Windows. Since VS Code 1.109 the resources folder may live under
	 * a randomly named parent folder (commit-hash based). Prefer legacy path, then search.
	 */
	private findWindowsCliPath(): string {
		const legacyPath = path.join(this.codeFolder, 'resources', 'app', 'out', 'cli.js');
		if (fs.existsSync(legacyPath)) {
			return legacyPath;
		}
		try {
			const entries = fs.readdirSync(this.codeFolder, { withFileTypes: true });
			for (const entry of entries) {
				if (entry.isDirectory()) {
					const candidate = path.join(this.codeFolder, entry.name, 'resources', 'app', 'out', 'cli.js');
					if (fs.existsSync(candidate)) {
						return candidate;
					}
				}
			}
		} catch {
			// fallback to legacy path even if missing, caller will get a clear error
		}
		return legacyPath;
	}

	/**
	 * Parse a VS Code settings file. Accepts JSONC (comments and trailing
	 * commas), matching what VS Code itself allows in settings.json, so users
	 * can pass a copy of their own settings file directly.
	 * @param path path to the settings file
	 */
	private parseSettings(path: string): object {
		if (!path) {
			return {};
		}
		let text = '';
		try {
			text = fs.readFileSync(path).toString();
		} catch (err) {
			throw new Error(`Unable to read settings from ${path}:\n ${err}`);
		}
		// VS Code treats an empty settings.json as valid
		if (text.trim() === '') {
			return {};
		}
		const errors: ParseError[] = [];
		const parsed: unknown = parseJsonc(text, errors, { allowTrailingComma: true });
		if (errors.length > 0) {
			const { error, offset } = errors[0];
			const line = text.slice(0, offset).split('\n').length;
			throw new Error(`Error parsing the settings file from ${path}:\n ${printParseErrorCode(error)} at line ${line} (offset ${offset})`);
		}
		if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
			const rootType = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
			throw new Error(`Settings file ${path} must contain a JSON object at the root, got ${rootType}`);
		}
		return parsed;
	}
}
