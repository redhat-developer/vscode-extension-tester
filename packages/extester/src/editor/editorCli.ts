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
import * as path from 'path';

/** Paths the CLI needs, taken from an {@link EditorInstallation} or a layout not yet complete */
export interface EditorCliTarget {
	executablePath: string;
	cliPath: string;
}

export interface EditorCliOptions {
	/** The test instance's user data dir */
	userDataDir: string;
	/** Extensions folder; the editor's default when absent */
	extensionsDir?: string;
	/** Platform the commands are built for, defaults to the current one */
	platform?: NodeJS.Platform;
}

/**
 * Environment for the editor's CLI: the current one without NODE_* variables, which Electron
 * refuses to read when another app runs it, and reports on every call
 * (https://github.com/microsoft/vscode/issues/204005).
 */
export function cliEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
	const result: NodeJS.ProcessEnv = { ...env };
	for (const key in result) {
		if (key.startsWith('NODE_')) {
			delete result[key];
		}
	}
	return result;
}

/**
 * The editor's command line: installs and removes extensions, opens files in the running
 * instance, and reads versions from the binary. Every call into the editor's `cli.js` goes
 * through here.
 */
export class EditorCli {
	private readonly env = cliEnvironment();
	private readonly runAsNode: string;

	constructor(
		private readonly target: EditorCliTarget,
		private readonly options: EditorCliOptions,
	) {
		const platform = options.platform ?? process.platform;
		this.runAsNode = platform === 'win32' ? 'set ELECTRON_RUN_AS_NODE=1 &&' : 'ELECTRON_RUN_AS_NODE=1';
	}

	private get cliCommand(): string {
		// --no-deprecation: VS Code's own cliProcessMain.js still calls url.parse(), which Node 22+
		// (bundled since VS Code ~1.100) reports as DEP0169 on stderr during --install-extension.
		// Cannot use the targeted --disable-warning=DEP0169 flag: it requires Node >= 20.11,
		// but the minimum supported VS Code (1.90) ships Node 20.9.
		return `${this.runAsNode} "${this.target.executablePath}" --no-deprecation "${this.target.cliPath}"`;
	}

	/** Install an extension from a .vsix path or by ID from the editor's gallery */
	installExtension(pathOrID: string, preRelease?: boolean): void {
		let command = `${this.cliCommand} --force --install-extension "${pathOrID}"`;
		if (preRelease) {
			command += ' --pre-release';
		}
		if (this.options.extensionsDir) {
			command += ` --extensions-dir="${this.options.extensionsDir}"`;
		}
		command += ` --user-data-dir="${this.options.userDataDir}"`;
		childProcess.execSync(command, { stdio: 'inherit', timeout: 120_000 });
	}

	/** Uninstall an extension by ID */
	uninstallExtension(id: string): void {
		let command = `${this.cliCommand} --uninstall-extension "${id}"`;
		if (this.options.extensionsDir) {
			command += ` --extensions-dir="${this.options.extensionsDir}"`;
		}
		childProcess.execSync(command, { stdio: 'inherit', timeout: 60_000 });
	}

	/**
	 * Open files and folders in the running instance.
	 *
	 * Unlike --install-extension, an open request is not handled by cli.js itself: it
	 * spawns a second, detached Electron process (without ELECTRON_RUN_AS_NODE) that
	 * forwards the paths to the running instance over IPC. That process initializes the
	 * Chromium sandbox before any VS Code code runs, so on Linux hosts where the sandbox
	 * is unavailable (chrome-sandbox not setuid root, or unprivileged user namespaces
	 * blocked by AppArmor on Ubuntu 24.04+) it aborts immediately. Because it is detached
	 * with its output ignored, the CLI still exits 0 and nothing gets opened. The test
	 * instance itself is launched with --no-sandbox, so the forwarding process needs it too.
	 */
	open(...paths: string[]): void {
		const segments = paths.map((f) => `"${f}"`).join(' ');
		const command = `${this.cliCommand} -r ${segments} --no-sandbox --user-data-dir="${this.options.userDataDir}"`;
		childProcess.execSync(command, { timeout: 30000 });
	}

	/** The version the editor reports with `-v` */
	version(): string {
		const command = `${this.runAsNode} "${this.target.executablePath}" "${this.target.cliPath}"`;
		const out = childProcess.execSync(`${command} -v`, { env: this.env, timeout: 30_000 });
		return out.toString().split('\n')[0];
	}

	/**
	 * A runtime version (chrome or electron) from the binary's process.versions in
	 * ELECTRON_RUN_AS_NODE mode. Undefined when the binary cannot be run or does not report one.
	 */
	runtimeVersion(component: 'chrome' | 'electron'): string | undefined {
		const script = `console.log(process.versions.${component})`;
		let out: Buffer;
		try {
			const command = `${this.runAsNode} "${this.target.executablePath}"`;
			out = childProcess.execSync(`${command} -e "${script}"`, { env: this.env, timeout: 30_000 });
		} catch {
			return undefined;
		}
		const version = out.toString().trim().split('\n').pop()?.trim() ?? '';
		// Chromium versions have four parts, Electron versions three
		const pattern = component === 'chrome' ? /^\d+(\.\d+){3}$/ : /^\d+(\.\d+){2}$/;
		return pattern.test(version) ? version : undefined;
	}

	/** The user data dir commands use */
	get userDataDir(): string {
		return this.options.userDataDir;
	}
}

/** The user data dir of the test instance inside a storage folder */
export function userDataDirIn(storage: string): string {
	return path.join(storage, 'settings');
}
