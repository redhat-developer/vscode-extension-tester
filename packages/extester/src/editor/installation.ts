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

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ExtensionGallery, ProductJson } from './types';

/*
 * Finds the files of an installation from its product.json. It is used for editors the user
 * installed; the VS Code that ExTester downloads is still found by DownloadSource's own lookup,
 * which stays authoritative for it until DownloadSource moves onto this module. A layout fix
 * belongs in both until then.
 */

/** What an installation folder holds, before a profile and versions are attached */
export interface InstallationLayout {
	/** Installation root: the `.app` bundle on macOS, the folder with the executable elsewhere */
	root: string;
	/** Folder holding `product.json`, `package.json` and `out/cli.js` */
	appFolder: string;
	product: ProductJson;
	/** `version` from the app's package.json, where VS Code keeps its version */
	packageVersion: string | undefined;
	/** undefined when no executable is found */
	executablePath: string | undefined;
	cliPath: string;
}

/**
 * Pull the VS Code version out of a version string: `1.126.0+bob2.3.0` and
 * `1.149.0-insider` give `1.126.0` and `1.149.0`. Undefined when there is none.
 */
export function parseBaseVersion(version: string | undefined): string | undefined {
	const match = /^(\d+\.\d+\.\d+)/.exec(version?.trim() ?? '');
	return match?.[1];
}

/** Where extensions installed by ID come from, by the `extensionsGallery` of product.json */
export function getExtensionGallery(product: ProductJson): ExtensionGallery {
	const url = product.extensionsGallery?.serviceUrl;
	if (!url) {
		return 'none';
	}
	if (url.includes('marketplace.visualstudio.com')) {
		return 'Visual Studio Marketplace';
	}
	if (url.includes('open-vsx.org')) {
		return 'Open VSX';
	}
	return 'custom';
}

/** Expand `~` and `%VAR%` in a path; undefined when a variable is not set */
export function expandLocation(location: string, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string | undefined {
	let missing = false;
	let expanded = location.replace(/%([^%]+)%/g, (_, name: string) => {
		const value = env[name];
		if (!value) {
			missing = true;
		}
		return value ?? '';
	});
	if (expanded.startsWith('~/')) {
		expanded = path.join(home, expanded.substring(2));
	}
	return missing ? undefined : path.normalize(expanded);
}

/** Folders that may hold product.json for an installation root */
function appFolderCandidates(root: string, platform: NodeJS.Platform): string[] {
	if (platform === 'darwin') {
		return [path.join(root, 'Contents', 'Resources', 'app')];
	}
	const candidates = [path.join(root, 'resources', 'app')];
	if (platform === 'win32' && isDirectory(root)) {
		// since VS Code 1.109 the app sits in a folder named after the commit
		for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
			if (entry.isDirectory()) {
				candidates.push(path.join(root, entry.name, 'resources', 'app'));
			}
		}
	}
	return candidates;
}

function isDirectory(file: string): boolean {
	try {
		return fs.statSync(file).isDirectory();
	} catch {
		return false;
	}
}

function isFile(file: string): boolean {
	try {
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

function readJson<T>(file: string): T | undefined {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
	} catch {
		return undefined;
	}
}

/** The executable named by CFBundleExecutable in a macOS bundle's Info.plist */
function bundleExecutableName(root: string): string | undefined {
	const plist = path.join(root, 'Contents', 'Info.plist');
	if (!isFile(plist)) {
		return undefined;
	}
	return /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(fs.readFileSync(plist, 'utf-8'))?.[1];
}

/** The only file in a folder, undefined when there are none or several */
function onlyFile(dir: string): string | undefined {
	if (!isDirectory(dir)) {
		return undefined;
	}
	const files = fs.readdirSync(dir).filter((entry) => isFile(path.join(dir, entry)));
	return files.length === 1 ? files[0] : undefined;
}

/** Executable candidates in a macOS app bundle, most specific first */
function macExecutableCandidates(root: string, product: ProductJson): string[] {
	const macOsDir = path.join(root, 'Contents', 'MacOS');
	// an app bundle carries exactly one executable in Contents/MacOS, the last resort
	const names = [bundleExecutableName(root), product.nameShort, product.nameLong, onlyFile(macOsDir)];
	return names.filter((name): name is string => !!name).map((name) => path.join(macOsDir, name));
}

/** Executable candidates in a Linux or Windows installation folder, most specific first */
function executableCandidates(root: string, product: ProductJson, platform: NodeJS.Platform, given?: string): string[] {
	const windows = platform === 'win32';
	const candidates: string[] = [];
	if (given && path.dirname(given) === root && (!windows || given.toLowerCase().endsWith('.exe'))) {
		candidates.push(given);
	}
	const names = windows ? [product.nameShort, product.nameLong, product.applicationName] : [product.applicationName];
	for (const name of names.filter((value): value is string => !!value)) {
		candidates.push(path.join(root, windows ? `${name}.exe` : name));
	}
	return candidates;
}

/** The Electron executable of an installation */
function findExecutable(root: string, product: ProductJson, platform: NodeJS.Platform, given?: string): string | undefined {
	const candidates = platform === 'darwin' ? macExecutableCandidates(root, product) : executableCandidates(root, product, platform, given);
	return candidates.find(isFile);
}

/**
 * Read the layout of an installation root. Undefined when the folder holds no product.json.
 * @param given the path a user pointed at inside the installation, if any (e.g. the executable)
 */
export function readInstallationLayout(root: string, platform: NodeJS.Platform = process.platform, given?: string): InstallationLayout | undefined {
	const appFolder = appFolderCandidates(root, platform).find((dir) => isFile(path.join(dir, 'product.json')));
	if (!appFolder) {
		return undefined;
	}
	const product = readJson<ProductJson>(path.join(appFolder, 'product.json')) ?? {};
	const packageVersion = readJson<{ version?: string }>(path.join(appFolder, 'package.json'))?.version;
	return {
		root,
		appFolder,
		product,
		packageVersion,
		executablePath: findExecutable(root, product, platform, given),
		cliPath: path.join(appFolder, 'out', 'cli.js'),
	};
}

/** The path itself or the closest folder above it whose name ends with `.app` */
function nearestAppBundle(file: string): string | undefined {
	let current = file;
	while (!current.endsWith('.app')) {
		const parent = path.dirname(current);
		if (parent === current) {
			return undefined;
		}
		current = parent;
	}
	return current;
}

/**
 * Find the installation root from a path inside it, such as the executable or the
 * `bin/<name>` launcher that `/usr/bin/<name>` links to. Undefined when the path does not
 * exist or is not inside an installation.
 */
export function findInstallationLayout(start: string, platform: NodeJS.Platform = process.platform): InstallationLayout | undefined {
	let given: string;
	try {
		given = fs.realpathSync(start);
	} catch {
		// a path that does not exist holds no installation
		return undefined;
	}
	// on macOS the installation is the nearest .app bundle above the path, e.g. for the
	// `code` command, which links to <App>.app/Contents/Resources/app/bin/code
	if (platform === 'darwin') {
		const bundle = nearestAppBundle(given);
		return bundle ? readInstallationLayout(bundle, platform, given) : undefined;
	}
	let current = given;
	for (let i = 0; i < 5; i++) {
		const layout = readInstallationLayout(current, platform, given);
		if (layout) {
			// on Windows 1.109+ the app sits in <root>\<commit>: a path inside that folder finds
			// resources\app there first, but the executable is one level up
			const parent = layout.executablePath ? undefined : readInstallationLayout(path.dirname(current), platform, given);
			return parent?.executablePath ? parent : layout;
		}
		const parent = path.dirname(current);
		if (parent === current) {
			break;
		}
		current = parent;
	}
	return undefined;
}
