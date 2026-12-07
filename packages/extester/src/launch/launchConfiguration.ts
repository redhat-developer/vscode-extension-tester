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
import { EditorProfile } from '../editor/types';

/**
 * How ExTester launches the editor: the command line and the user settings. Pure functions, so
 * the launch can be checked without starting anything; VSBrowser applies the result.
 */

/** Everything a launch command line depends on */
export interface LaunchInput {
	/** The storage folder; the user data dir and crash dumps go inside it */
	storagePath: string;
	/** The editor's profile, which may add arguments */
	profile: EditorProfile;
	/** The VS Code version the editor is built on */
	baseVersion: string;
	locale?: string;
	extensionsDir?: string;
	/** Absolute path of the extension under development */
	extensionDevelopmentPath?: string;
	/** Arguments that keep the window hidden, when the run asks for it */
	hiddenWindowArgs?: string[];
	/** Launch arguments that open the initial resources */
	resourceArgs?: string[];
}

/** Arguments that skip first-run pages, passed after all others */
export const SKIP_FIRST_RUN_ARGS: readonly string[] = ['--skip-welcome', '--skip-sessions-welcome', '--skip-release-notes'];

/** The user data dir of a storage folder */
export function userDataDir(storagePath: string): string {
	return path.join(storagePath, 'settings');
}

/** Where crash dumps go, so CI can collect them with screenshots and driver logs */
export function crashesDir(storagePath: string): string {
	return path.join(storagePath, 'crashes');
}

/** The editor's command line, without the executable */
export function launchArguments(input: LaunchInput): string[] {
	const args = [
		'--no-sandbox',
		'--disable-dev-shm-usage',
		// Determinism flags used by Microsoft's own harnesses (@vscode/test-electron
		// and the VS Code smoke tests): the updater, experiments and telemetry must
		// not vary behavior mid-run, and workspace trust has to be off from the very
		// first window - the injected settings.json only applies after the profile
		// is read, while the flag applies immediately.
		'--disable-updates',
		'--disable-workspace-trust',
		'--disable-telemetry',
		'--disable-experiments',
		'--no-cached-data',
		'--disable-gpu-sandbox',
		`--crash-reporter-directory=${crashesDir(input.storagePath)}`,
		`--user-data-dir=${userDataDir(input.storagePath)}`,
	];
	if (input.locale) {
		args.push(`--locale=${input.locale}`);
	}
	if (input.extensionsDir) {
		args.push(`--extensions-dir=${input.extensionsDir}`);
	}
	if (input.extensionDevelopmentPath) {
		args.push(`--extensionDevelopmentPath=${input.extensionDevelopmentPath}`);
	}
	args.push(...(input.hiddenWindowArgs ?? []));
	// Open initial resources with the launch itself instead of a post-launch
	// second-instance CLI call: when such a call lands while VS Code is still
	// starting up, VS Code >= 1.123.0 corrupts webview resource streaming for
	// the whole window (microsoft/vscode#330243, #2454).
	args.push(...(input.resourceArgs ?? []));
	args.push(...SKIP_FIRST_RUN_ARGS, ...input.profile.launchArgs(input.baseVersion));
	return args;
}

/**
 * The user settings of a run: ExTester's defaults, then the profile's, then the user's. Later
 * ones win.
 */
export function userSettings(
	defaults: Record<string, unknown>,
	profile: EditorProfile,
	baseVersion: string,
	custom: Record<string, unknown> = {},
): Record<string, unknown> {
	return { ...defaults, ...profile.settings(baseVersion), ...custom };
}
