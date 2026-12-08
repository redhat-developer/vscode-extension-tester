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
import * as path from 'node:path';
import { EditorCli } from '../editorCli';
import { userDataDir } from '../../launch/launchConfiguration';
import { EditorDistribution, EditorProfile, EditorSource, ReleaseQuality, RuntimeComponent, VersionRequest } from '../types';

/**
 * Resolve the VS Code executable inside a macOS app bundle.
 *
 * VS Code names the binary after the product (`Code` for stable, `Code - Insiders`
 * for the insider stream) since 1.131, older than any version ExTester supports.
 * A bundle with another name is still found when it holds a single binary.
 * Returns undefined while the bundle does not exist yet.
 */
export function resolveMacExecutable(codeFolder: string, type: ReleaseQuality): string | undefined {
	const macOsDir = path.join(codeFolder, 'Contents', 'MacOS');
	const named = path.join(macOsDir, type === ReleaseQuality.Insider ? 'Code - Insiders' : 'Code');
	if (fs.existsSync(named)) {
		return named;
	}
	// Another name (an old build, a future rename): an app bundle carries exactly one executable in Contents/MacOS.
	if (fs.existsSync(macOsDir)) {
		const files = fs.readdirSync(macOsDir).filter((entry) => fs.statSync(path.join(macOsDir, entry)).isFile());
		if (files.length === 1) {
			return path.join(macOsDir, files[0]);
		}
	}
	return undefined;
}

/**
 * Resolve the CLI on Windows. Since VS Code 1.109 the resources folder may live under a
 * randomly named parent folder (commit-hash based). Prefers the legacy path, then searches.
 */
function findWindowsCliPath(codeFolder: string): string {
	const legacyPath = path.join(codeFolder, 'resources', 'app', 'out', 'cli.js');
	if (fs.existsSync(legacyPath)) {
		return legacyPath;
	}
	try {
		for (const entry of fs.readdirSync(codeFolder, { withFileTypes: true })) {
			const candidate = path.join(codeFolder, entry.name, 'resources', 'app', 'out', 'cli.js');
			if (entry.isDirectory() && fs.existsSync(candidate)) {
				return candidate;
			}
		}
	} catch {
		// fallback to legacy path even if missing, caller will get a clear error
	}
	return legacyPath;
}

/**
 * The editor ExTester downloads with the profile's {@link EditorDistribution} into the storage
 * folder, one copy per release stream.
 *
 * Its executable lookup is the authoritative one for downloaded VS Code, until it reads the
 * installation with readInstallationLayout (editor/installation.ts), which finds installed
 * editors. Until then a layout fix belongs in both; the 'executable discovery parity' tests
 * check that they agree on VS Code's layouts.
 */
export class DownloadSource implements EditorSource {
	readonly root: string;
	private readonly distribution: EditorDistribution;
	private available: string[] = [];
	private executable: string;
	private executableResolved = false;
	private cli: string;
	private cliResolved = false;

	private readonly platform: NodeJS.Platform;
	private readonly listVersions: () => Promise<string[]>;

	/**
	 * @param options.platform platform of the layout, defaults to the current one
	 * @param options.versions lists the stream's versions for the checks, defaults to {@link versions};
	 * CodeUtil routes it through CodeUtil.getVSCodeVersions so that overriding that method still works
	 */
	constructor(
		readonly profile: EditorProfile,
		private readonly storage: string,
		readonly quality: ReleaseQuality,
		options: { platform?: NodeJS.Platform; versions?: () => Promise<string[]> } = {},
	) {
		this.platform = options.platform ?? process.platform;
		this.listVersions = options.versions ?? (async () => await this.versions());
		const platform = this.platform;
		if (!profile.distribution) {
			throw new Error(`${profile.displayName} cannot be downloaded: set the path of an installed copy`);
		}
		this.distribution = profile.distribution;
		this.root = this.distribution.installFolder(storage, quality);
		const insider = quality === ReleaseQuality.Insider;
		switch (platform) {
			case 'darwin':
				// resolved lazily in executablePath() after download, see resolveMacExecutable()
				this.executable = path.join(this.root, 'Contents', 'MacOS', insider ? 'Code - Insiders' : 'Code');
				this.cli = path.join(this.root, 'Contents', 'Resources', 'app', 'out', 'cli.js');
				break;
			case 'win32':
				this.executable = path.join(this.root, insider ? 'Code - Insiders.exe' : 'Code.exe');
				// resolved lazily in cliPath() after download (1.109+ uses a random subfolder)
				this.cli = path.join(this.root, 'resources', 'app', 'out', 'cli.js');
				break;
			default:
				this.executable = path.join(this.root, insider ? 'code-insiders' : 'code');
				this.cli = path.join(this.root, 'resources', 'app', 'out', 'cli.js');
		}
	}

	/**
	 * On macOS the executable is resolved once the bundle exists on disk, see
	 * resolveMacExecutable(). Elsewhere it is fixed.
	 */
	executablePath(): string {
		if (this.platform === 'darwin' && !this.executableResolved) {
			const resolved = resolveMacExecutable(this.root, this.quality);
			if (resolved) {
				this.executable = resolved;
				this.executableResolved = true;
			}
			// not downloaded yet: keep the default and retry next call
		}
		return this.executable;
	}

	cliPath(): string {
		if (this.platform === 'win32' && !this.cliResolved) {
			this.cliResolved = true;
			this.cli = findWindowsCliPath(this.root);
		}
		return this.cli;
	}

	async versions(): Promise<string[]> {
		return await this.distribution.versions(this.quality);
	}

	/** The stream's versions, fetched once */
	private async availableVersions(): Promise<string[]> {
		if (this.available.length < 1) {
			this.available = await this.listVersions();
		}
		return this.available;
	}

	async resolveVersion(requested: string, offline = false): Promise<string> {
		if (offline) {
			// the editor on disk is the only version there is
			return requested === 'latest' ? this.currentVersion() : requested;
		}
		const available = await this.availableVersions();
		if (requested !== 'latest' && !available.includes(requested)) {
			throw new Error(`Version ${requested} is not available in ${this.quality} stream`);
		}
		return requested === 'latest' ? available[0] : requested;
	}

	async prepare(requested: string, noCache: boolean): Promise<void> {
		const resolved = await this.resolveVersion(requested);
		const latest = (await this.availableVersions())[0];
		if (this.quality === ReleaseQuality.Stable && resolved !== latest) {
			console.log(
				'\x1b[33m%s\x1b[0m',
				`\n\nWARNING: You are using the outdated VS Code version '${resolved}'. The latest stable version is '${latest}'.\n\n`,
			);
		}

		console.log(`Downloading VS Code: ${resolved} / ${this.quality}`);
		if (noCache || !fs.existsSync(this.executablePath()) || this.currentVersion() !== resolved) {
			await this.distribution.download({ requested, resolved, quality: this.quality }, this.storage, noCache);
			// the download replaces the folder: find the executable and the CLI again
			this.executableResolved = false;
			this.cliResolved = false;
		} else {
			console.log('VS Code exists in local cache, skipping download');
		}
	}

	currentVersion(): string {
		return new EditorCli({ executablePath: this.executablePath(), cliPath: this.cliPath() }, { userDataDir: userDataDir(this.storage) }).version();
	}

	async componentVersion(component: RuntimeComponent, version: VersionRequest): Promise<string | undefined> {
		return await this.distribution.componentVersion?.(component, version, this.storage);
	}

	defaultExtensionsDir(): string | undefined {
		return undefined;
	}

	runEnvironment(): Record<string, string> {
		return {};
	}

	installedEditor(): undefined {
		return undefined;
	}

	describe(): string {
		return `${this.profile.displayName} (${this.quality}) at ${this.root}`;
	}
}
