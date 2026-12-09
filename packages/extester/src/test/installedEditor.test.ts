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
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import {
	BaseEditorProfile,
	DownloadSource,
	EditorRegistry,
	InstalledSource,
	ProductJson,
	ReleaseQuality,
	VSCODE_PROFILE,
	EditorDistribution,
	createGenericProfile,
	findInstallationLayout,
	fromEnvironment,
	installedEditorOptions,
	parseBaseVersionOption,
	resolveInstallation,
	selectEditorLayer,
	wantsInstalledEditor,
} from '../editor';
import { CodeUtil } from '../util/codeUtil';
import { ExTester } from '../extester';
import { editorOptions } from '../cli';
import { Download } from '../util/download';

const VSCODE_PRODUCT: ProductJson = {
	nameShort: 'Code',
	nameLong: 'Visual Studio Code',
	applicationName: 'code',
	quality: 'stable',
	extensionsGallery: { serviceUrl: 'https://marketplace.visualstudio.com/_apis/public/gallery' },
};

/** A Linux installation folder: product.json, package.json and the executable */
function fakeLinuxInstall(root: string, product: ProductJson, packageVersion?: string): void {
	fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), product);
	if (packageVersion) {
		fs.outputJSONSync(path.join(root, 'resources', 'app', 'package.json'), { version: packageVersion });
	}
	if (product.applicationName) {
		fs.outputFileSync(path.join(root, product.applicationName), '');
	}
}

/**
 * An installation laid out as on the current platform, so CodeUtil (which reads the current
 * platform) finds it: a .app bundle on macOS, a folder with <nameShort>.exe on Windows.
 * Returns the installation root.
 */
function fakeInstall(dir: string, product: ProductJson, packageVersion: string): string {
	if (process.platform === 'darwin') {
		const root = path.join(dir, `${product.nameLong}.app`);
		const app = path.join(root, 'Contents', 'Resources', 'app');
		fs.outputJSONSync(path.join(app, 'product.json'), product);
		fs.outputJSONSync(path.join(app, 'package.json'), { version: packageVersion });
		fs.outputFileSync(path.join(root, 'Contents', 'MacOS', product.nameShort ?? 'Code'), '');
		return root;
	}
	const root = path.join(dir, 'install');
	fakeLinuxInstall(root, product, packageVersion);
	if (process.platform === 'win32') {
		fs.outputFileSync(path.join(root, `${product.nameShort}.exe`), '');
	}
	return root;
}

/** Snapshot the environment and restore it in place, as CodeUtil.runTests does */
function preserveEnvironment(): void {
	let saved: NodeJS.ProcessEnv = {};
	beforeEach(() => {
		saved = { ...process.env };
	});
	afterEach(() => {
		for (const key of Object.keys(process.env)) {
			if (!(key in saved)) {
				delete process.env[key];
			}
		}
		Object.assign(process.env, saved);
	});
}

describe('Installed editors (#2744)', () => {
	let tmp: string;

	beforeEach(async () => {
		tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-installed-'));
	});

	afterEach(async () => {
		await fs.remove(tmp);
	});

	describe('resolveInstallation', () => {
		it('describes VS Code from its install folder', () => {
			const root = path.join(tmp, 'code');
			fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
			const { installation, profile } = resolveInstallation({ codePath: root }, undefined, 'linux');
			assert.strictEqual(profile, VSCODE_PROFILE);
			assert.deepStrictEqual(installation, {
				profileId: 'vscode',
				displayName: 'Visual Studio Code',
				root: fs.realpathSync(root),
				executablePath: path.join(fs.realpathSync(root), 'code'),
				cliPath: path.join(fs.realpathSync(root), 'resources', 'app', 'out', 'cli.js'),
				product: VSCODE_PRODUCT,
				editorVersion: '1.149.0',
				baseVersion: '1.149.0',
				quality: ReleaseQuality.Stable,
				gallery: 'Visual Studio Marketplace',
			});
		});

		it('finds the installation from its executable', () => {
			const root = path.join(tmp, 'code');
			fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
			assert.strictEqual(resolveInstallation({ codePath: path.join(root, 'code') }, undefined, 'linux').installation.root, fs.realpathSync(root));
		});

		it('marks an insider build', () => {
			const root = path.join(tmp, 'code-insiders');
			fakeLinuxInstall(root, { ...VSCODE_PRODUCT, applicationName: 'code-insiders', quality: 'insider' }, '1.150.0-insider');
			const { installation } = resolveInstallation({ codePath: root }, undefined, 'linux');
			assert.strictEqual(installation.quality, ReleaseQuality.Insider);
			assert.strictEqual(installation.baseVersion, '1.150.0');
			assert.strictEqual(installation.editorVersion, '1.150.0-insider');
		});

		it('uses a generic profile for an editor no profile recognizes', () => {
			const root = path.join(tmp, 'other');
			fakeLinuxInstall(root, { applicationName: 'other', nameLong: 'Other Editor', version: '1.126.0+other2.0.0' });
			const { installation, profile } = resolveInstallation({ codePath: root }, undefined, 'linux');
			assert.strictEqual(profile.id, 'generic');
			assert.strictEqual(installation.displayName, 'Other Editor');
			assert.strictEqual(installation.editorVersion, '1.126.0+other2.0.0');
			assert.strictEqual(installation.baseVersion, '1.126.0');
			assert.strictEqual(installation.gallery, 'none');
		});

		it('takes the base version given with --code_base_version over the editor', () => {
			const root = path.join(tmp, 'fork');
			fakeLinuxInstall(root, { applicationName: 'fork', nameLong: 'Fork', version: '2.3.0' });
			const { installation } = resolveInstallation({ codePath: root, baseVersion: '1.126.0' }, undefined, 'linux');
			assert.strictEqual(installation.baseVersion, '1.126.0');
			assert.strictEqual(installation.editorVersion, '2.3.0');
		});

		it('suggests --code_base_version when the editor names no version', () => {
			const root = path.join(tmp, 'bare');
			fakeLinuxInstall(root, { applicationName: 'bare', nameLong: 'Bare' });
			assert.throws(
				() => resolveInstallation({ codePath: root }, undefined, 'linux'),
				/Cannot tell which VS Code version Bare .* Set it with --code_base_version, codeBaseVersion in the config, or EXTESTER_CODE_BASE_VERSION/,
			);
			assert.strictEqual(resolveInstallation({ codePath: root, baseVersion: '1.126.0' }, undefined, 'linux').installation.editorVersion, '1.126.0');
		});

		it('rejects a base version that is not a release version', () => {
			const root = path.join(tmp, 'code');
			fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
			assert.throws(() => resolveInstallation({ codePath: root, baseVersion: '1.149' }, undefined, 'linux'), /Invalid VS Code base version "1\.149"/);
		});

		it('takes the profile named with --editor over the one it detects', () => {
			const root = path.join(tmp, 'code');
			fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
			const custom = new BaseEditorProfile({ id: 'custom', displayName: 'Custom', applicationNames: [] });
			const registry = new EditorRegistry([VSCODE_PROFILE, custom]);
			assert.strictEqual(resolveInstallation({ codePath: root, editor: 'custom' }, registry, 'linux').profile, custom);
		});

		it('finds an editor in its profile install locations', () => {
			const root = path.join(tmp, 'share', 'custom');
			fakeLinuxInstall(root, { applicationName: 'custom', version: '1.126.0' });
			const custom = new BaseEditorProfile({
				id: 'custom',
				displayName: 'Custom',
				applicationNames: ['custom'],
				installLocations: { linux: [path.join(tmp, 'missing'), '%CUSTOM_HOME%/custom'] },
			});
			const registry = new EditorRegistry([custom]);
			const { installation } = resolveInstallation({ editor: 'custom' }, registry, 'linux', { CUSTOM_HOME: path.join(tmp, 'share') });
			assert.strictEqual(installation.root, fs.realpathSync(root));
		});

		it('tells where it looked when --editor finds no installation', () => {
			const custom = new BaseEditorProfile({
				id: 'custom',
				displayName: 'Custom',
				applicationNames: [],
				installLocations: { linux: ['/nowhere/custom'] },
			});
			assert.throws(
				() => resolveInstallation({ editor: 'custom' }, new EditorRegistry([custom]), 'linux'),
				/Custom was not found in its default install locations \(\/nowhere\/custom\)\. Set --code_path/,
			);
		});

		it('names the known profiles for an unknown --editor', () => {
			assert.throws(() => resolveInstallation({ editor: 'nope' }, undefined, 'linux'), /Unknown editor profile 'nope'\. Known profiles: vscode/);
		});

		it('explains a path that is not an editor', () => {
			assert.throws(() => resolveInstallation({ codePath: path.join(tmp, 'typo') }, undefined, 'linux'), /No VS Code installation found at/);
			assert.throws(() => resolveInstallation({ codePath: tmp }, undefined, 'linux'), /No VS Code installation found at/);
		});

		it('explains an installation without an executable or a VS Code version', () => {
			const noExe = path.join(tmp, 'noexe');
			fs.outputJSONSync(path.join(noExe, 'resources', 'app', 'product.json'), { ...VSCODE_PRODUCT, applicationName: 'missing' });
			assert.throws(() => resolveInstallation({ codePath: noExe }, undefined, 'linux'), /No executable of Visual Studio Code found in/);
			const noVersion = path.join(tmp, 'noversion');
			fakeLinuxInstall(noVersion, { applicationName: 'odd', nameLong: 'Odd Editor' });
			assert.throws(
				() => resolveInstallation({ codePath: noVersion }, undefined, 'linux'),
				/Cannot tell which VS Code version Odd Editor at .* is built on/,
			);
		});

		it('needs a path or an editor', () => {
			assert.throws(() => resolveInstallation({}, undefined, 'linux'), /Set --code_path or --editor/);
		});

		it('finds the Windows root from a path inside the commit folder', () => {
			const root = path.join(tmp, 'Microsoft VS Code');
			const app = path.join(root, 'abc123', 'resources', 'app');
			fs.outputJSONSync(path.join(app, 'product.json'), VSCODE_PRODUCT);
			fs.outputJSONSync(path.join(app, 'package.json'), { version: '1.149.0' });
			fs.outputFileSync(path.join(app, 'out', 'cli.js'), '');
			fs.outputFileSync(path.join(root, 'Code.exe'), '');
			const layout = findInstallationLayout(path.join(app, 'out', 'cli.js'), 'win32');
			assert.strictEqual(layout?.root, fs.realpathSync(root));
			assert.strictEqual(layout?.executablePath, path.join(fs.realpathSync(root), 'Code.exe'));
		});

		describe('macOS bundles', () => {
			let app: string;

			beforeEach(() => {
				app = path.join(tmp, 'Applications', 'Visual Studio Code.app');
				const resources = path.join(app, 'Contents', 'Resources', 'app');
				fs.outputJSONSync(path.join(resources, 'product.json'), VSCODE_PRODUCT);
				fs.outputJSONSync(path.join(resources, 'package.json'), { version: '1.149.0' });
				fs.outputFileSync(path.join(resources, 'bin', 'code'), '#!/bin/sh');
				fs.outputFileSync(path.join(app, 'Contents', 'MacOS', 'Code'), '');
			});

			it('takes the bundle itself', () => {
				const { installation } = resolveInstallation({ codePath: app }, undefined, 'darwin');
				assert.strictEqual(installation.root, fs.realpathSync(app));
				assert.strictEqual(installation.executablePath, path.join(fs.realpathSync(app), 'Contents', 'MacOS', 'Code'));
				assert.strictEqual(installation.cliPath, path.join(fs.realpathSync(app), 'Contents', 'Resources', 'app', 'out', 'cli.js'));
			});

			it('finds the bundle from the code command, six levels below it', function () {
				const link = path.join(tmp, 'usr-local-bin-code');
				try {
					fs.symlinkSync(path.join(app, 'Contents', 'Resources', 'app', 'bin', 'code'), link);
				} catch {
					// symbolic links need extra rights on Windows
					this.skip();
				}
				assert.strictEqual(resolveInstallation({ codePath: link }, undefined, 'darwin').installation.root, fs.realpathSync(app));
			});

			it('finds the bundle from its executable', () => {
				const executable = path.join(app, 'Contents', 'MacOS', 'Code');
				assert.strictEqual(resolveInstallation({ codePath: executable }, undefined, 'darwin').installation.root, fs.realpathSync(app));
			});

			it('finds nothing outside a bundle', () => {
				assert.throws(() => resolveInstallation({ codePath: path.join(tmp, 'Applications') }, undefined, 'darwin'), /No VS Code installation found/);
			});
		});
	});

	describe('options', () => {
		it('reads EXTESTER_CODE_PATH, EXTESTER_EDITOR and EXTESTER_CODE_BASE_VERSION', () => {
			assert.deepStrictEqual(
				fromEnvironment({ EXTESTER_CODE_PATH: '/opt/code', EXTESTER_EDITOR: 'vscode', EXTESTER_CODE_BASE_VERSION: '1.126.0', CODE_PATH: '/elsewhere' }),
				{
					codePath: '/opt/code',
					editor: 'vscode',
					baseVersion: '1.126.0',
				},
			);
			assert.ok(!wantsInstalledEditor({}));
			assert.ok(wantsInstalledEditor({ editor: 'vscode' }));
		});

		it('takes path and editor as one pair from the first layer that sets either', () => {
			assert.deepStrictEqual(selectEditorLayer([{ editor: 'vscode' }, { codePath: '/config' }, { codePath: '/env', editor: 'other' }]), {
				codePath: undefined,
				editor: 'vscode',
				baseVersion: undefined,
			});
			assert.deepStrictEqual(selectEditorLayer([undefined, { codePath: '', editor: '' }, { codePath: '/env' }]), {
				codePath: '/env',
				editor: undefined,
				baseVersion: undefined,
			});
			assert.deepStrictEqual(selectEditorLayer([{}, {}]), { codePath: undefined, editor: undefined, baseVersion: undefined });
		});

		it('applies a base version from the editor layer or one before it', () => {
			assert.deepStrictEqual(selectEditorLayer([{ baseVersion: '1.120.0' }, { codePath: '/config', baseVersion: '1.126.0' }]), {
				codePath: '/config',
				editor: undefined,
				baseVersion: '1.120.0',
			});
			assert.deepStrictEqual(selectEditorLayer([{ codePath: '/cli' }, { codePath: '/config', baseVersion: '1.126.0' }]), {
				codePath: '/cli',
				editor: undefined,
				baseVersion: undefined,
			});
			assert.deepStrictEqual(selectEditorLayer([{ baseVersion: '1.120.0' }, {}]), { codePath: undefined, editor: undefined, baseVersion: '1.120.0' });
			assert.deepStrictEqual(
				selectEditorLayer([
					{ codePath: '/cli', baseVersion: '' },
					{ codePath: '/config', baseVersion: '1.126.0' },
				]),
				{
					codePath: '/cli',
					editor: undefined,
					baseVersion: undefined,
				},
			);
		});

		it('checks a base version given by the user', () => {
			assert.strictEqual(parseBaseVersionOption(undefined), undefined);
			assert.throws(() => parseBaseVersionOption(1.126), /Invalid VS Code base version 1\.126: expected a release version string such as "1\.126\.0"/);
			assert.strictEqual(parseBaseVersionOption(' '), undefined);
			assert.strictEqual(parseBaseVersionOption(' 1.126.0 '), '1.126.0');
			for (const invalid of ['1.126', 'v1.126.0', '1.126.0-insider', 'latest']) {
				assert.throws(
					() => parseBaseVersionOption(invalid),
					/Invalid VS Code base version ".*": expected a release version string such as "1\.126\.0"/,
				);
			}
		});

		describe('environment', () => {
			preserveEnvironment();

			it('uses the environment only when no other layer names an editor', () => {
				process.env.EXTESTER_CODE_PATH = '/env';
				process.env.EXTESTER_EDITOR = '';
				process.env.EXTESTER_CODE_BASE_VERSION = '1.126.0';
				assert.deepStrictEqual(installedEditorOptions({ editor: 'vscode' }), { codePath: undefined, editor: 'vscode', baseVersion: undefined });
				assert.deepStrictEqual(installedEditorOptions(undefined, {}), { codePath: '/env', editor: undefined, baseVersion: '1.126.0' });
			});

			it('applies --code_base_version to an editor named by the environment', () => {
				process.env.EXTESTER_CODE_PATH = '/env';
				process.env.EXTESTER_CODE_BASE_VERSION = '1.120.0';
				const fromCli = editorOptions({ code_base_version: '1.126.0' }, {}, {});
				assert.deepStrictEqual(installedEditorOptions(fromCli), { codePath: '/env', editor: undefined, baseVersion: '1.126.0' });
			});

			it('applies --code_base_version to an editor named by the config', () => {
				assert.deepStrictEqual(editorOptions({ code_base_version: '1.126.0' }, { codePath: '/setup' }), {
					codePath: '/setup',
					editor: undefined,
					baseVersion: '1.126.0',
				});
			});
		});

		it('takes CLI options over the config sections, in order', () => {
			assert.deepStrictEqual(editorOptions({ editor: 'vscode' }, { codePath: '/setup' }, { codePath: '/run' }), {
				codePath: undefined,
				editor: 'vscode',
				baseVersion: undefined,
			});
			assert.deepStrictEqual(editorOptions({}, { editor: 'vscode' }, { codePath: '/run' }), {
				codePath: undefined,
				editor: 'vscode',
				baseVersion: undefined,
			});
			assert.deepStrictEqual(editorOptions({}, {}, { codePath: '/run', codeBaseVersion: '1.126.0' }), {
				codePath: '/run',
				editor: undefined,
				baseVersion: '1.126.0',
			});
			assert.deepStrictEqual(editorOptions({ code_path: '/cli', code_base_version: '1.126.0' }, { codePath: '/setup', codeBaseVersion: '1.120.0' }), {
				codePath: '/cli',
				editor: undefined,
				baseVersion: '1.126.0',
			});
		});

		it('gives a generic profile the editor name', () => {
			assert.strictEqual(createGenericProfile({ nameLong: 'Other Editor' }).displayName, 'Other Editor');
			assert.strictEqual(createGenericProfile({}).displayName, 'Editor built on VS Code');
		});
	});

	describe('sources', () => {
		it('an installed editor stands for its base version and warns once about another one', async () => {
			const root = path.join(tmp, 'code');
			fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
			const source = InstalledSource.resolve({ codePath: root }, { platform: 'linux' });
			const warnings: string[] = [];
			const originalWarn = console.warn;
			console.warn = (_format: string, message: string) => warnings.push(message);
			try {
				assert.strictEqual(await source.resolveVersion('latest'), '1.149.0');
				assert.strictEqual(await source.resolveVersion('1.148.0'), '1.149.0');
				assert.strictEqual(await source.resolveVersion('1.147.0'), '1.149.0');
			} finally {
				console.warn = originalWarn;
			}
			assert.strictEqual(warnings.length, 1);
			assert.match(warnings[0], /VS Code version 1\.148\.0 is ignored: tests run in Visual Studio Code 1\.149\.0 at /);
			assert.strictEqual(source.currentVersion(), '1.149.0');
			assert.strictEqual(await source.componentVersion('chromium'), undefined, 'no storage folder, no manifest');
			assert.strictEqual(source.defaultExtensionsDir('/storage'), path.join('/storage', 'extensions'));
			assert.deepStrictEqual(source.runEnvironment(), {
				EXTESTER_CODE_PATH: fs.realpathSync(root),
				EXTESTER_EDITOR: 'vscode',
				EXTESTER_CODE_BASE_VERSION: '1.149.0',
			});
		});

		it('a generic editor is found again through EXTESTER_CODE_PATH alone', () => {
			const root = path.join(tmp, 'other');
			fakeLinuxInstall(root, { applicationName: 'other', version: '1.126.0' });
			assert.deepStrictEqual(InstalledSource.resolve({ codePath: root }, { platform: 'linux' }).runEnvironment(), {
				EXTESTER_CODE_PATH: fs.realpathSync(root),
				EXTESTER_EDITOR: '',
				EXTESTER_CODE_BASE_VERSION: '1.126.0',
			});
		});

		it('a download source refuses an editor that cannot be downloaded', () => {
			const custom = new BaseEditorProfile({ id: 'custom', displayName: 'Custom', applicationNames: [] });
			assert.throws(() => new DownloadSource(custom, tmp, ReleaseQuality.Stable), /Custom cannot be downloaded: set the path of an installed copy/);
		});

		it('a download source names the stream that lacks a version', async () => {
			const source = new DownloadSource(VSCODE_PROFILE, tmp, ReleaseQuality.Stable, { platform: 'linux' });
			(source as unknown as { versions: () => Promise<string[]> }).versions = async () => ['1.149.0', '1.148.0'];
			assert.strictEqual(await source.resolveVersion('latest'), '1.149.0');
			assert.strictEqual(await source.resolveVersion('1.148.0'), '1.148.0');
			await assert.rejects(source.resolveVersion('1.1.0'), /Version 1\.1\.0 is not available in stable stream/);
			assert.strictEqual(source.installedEditor(), undefined);
			assert.strictEqual(source.defaultExtensionsDir(), undefined);
		});

		it('a download source checks versions with the list it is given', async () => {
			const source = new DownloadSource(VSCODE_PROFILE, tmp, ReleaseQuality.Stable, { platform: 'linux', versions: async () => ['2.0.0'] });
			assert.strictEqual(await source.resolveVersion('latest'), '2.0.0');
		});

		it('a download source finds the CLI again after a download replaces the folder', async () => {
			const root = path.join(tmp, 'VSCode-win32-x64-archive');
			const cli = (commit: string) => path.join(root, commit, 'resources', 'app', 'out', 'cli.js');
			fs.outputFileSync(cli('old'), '');
			const distribution: EditorDistribution = {
				versions: async () => ['1.149.0'],
				installFolder: () => root,
				download: async () => {
					fs.removeSync(root);
					fs.outputFileSync(cli('new'), '');
				},
			};
			const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: [], distribution });
			const source = new DownloadSource(profile, tmp, ReleaseQuality.Stable, { platform: 'win32' });
			(source as unknown as { currentVersion: () => string }).currentVersion = () => '1.148.0';
			assert.strictEqual(source.cliPath(), cli('old'));
			const originalLog = console.log;
			console.log = () => {};
			try {
				await source.prepare('latest', false);
			} finally {
				console.log = originalLog;
			}
			assert.strictEqual(source.cliPath(), cli('new'));
		});

		describe('an installed editor reads runtime versions from the manifest of its VS Code release', () => {
			const originalGetFile = Download.getFile;
			let urls: string[];

			beforeEach(() => {
				urls = [];
				Download.getFile = async (url: string, destination: string) => {
					urls.push(url);
					await fs.outputJSON(destination, { registrations: [{ component: { git: { name: 'electron' } }, version: '39.2.3' }] });
				};
			});

			afterEach(() => {
				Download.getFile = originalGetFile;
			});

			it('when the profile can download that release', async () => {
				const root = path.join(tmp, 'code');
				fakeLinuxInstall(root, VSCODE_PRODUCT, '1.149.0');
				const source = InstalledSource.resolve({ codePath: root }, { platform: 'linux', storage: tmp });
				assert.strictEqual(await source.componentVersion('electron'), '39.2.3');
				assert.deepStrictEqual(urls, ['https://raw.githubusercontent.com/Microsoft/vscode/release/1.149/cgmanifest.json']);
			});

			it('not when its profile cannot', async () => {
				const root = path.join(tmp, 'other');
				fakeLinuxInstall(root, { applicationName: 'other', version: '1.126.0' });
				const source = InstalledSource.resolve({ codePath: root }, { platform: 'linux', storage: tmp });
				assert.strictEqual(await source.componentVersion('electron'), undefined);
				assert.deepStrictEqual(urls, []);
			});
		});

		it('a download source resolves offline to the version on disk', async () => {
			const source = new DownloadSource(VSCODE_PROFILE, tmp, ReleaseQuality.Stable, { platform: 'linux' });
			(source as unknown as { versions: () => Promise<string[]> }).versions = async () => {
				throw new Error('offline runs must not ask the update service');
			};
			(source as unknown as { currentVersion: () => string }).currentVersion = () => '1.148.0';
			assert.strictEqual(await source.resolveVersion('latest', true), '1.148.0');
			assert.strictEqual(await source.resolveVersion('1.147.0', true), '1.147.0');
		});
	});

	describe('CodeUtil with an installed editor', () => {
		preserveEnvironment();
		let root: string;

		beforeEach(() => {
			root = fakeInstall(tmp, VSCODE_PRODUCT, '1.149.0');
			delete process.env.EXTENSIONS_FOLDER;
			delete process.env.EXTESTER_CODE_PATH;
			delete process.env.EXTESTER_EDITOR;
			delete process.env.EXTESTER_CODE_BASE_VERSION;
		});

		function quietly<T>(run: () => T): T {
			const originalLog = console.log;
			const originalWarn = console.warn;
			console.log = () => {};
			console.warn = () => {};
			try {
				return run();
			} finally {
				console.log = originalLog;
				console.warn = originalWarn;
			}
		}

		it('uses the installation, its base version, and a private extensions folder', async () => {
			const storage = path.join(tmp, 'storage');
			const code = new CodeUtil(storage, ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.strictEqual(code.getCodeFolder(), fs.realpathSync(root));
			// no network: the installed editor stands for its base version
			assert.strictEqual(await code.resolveVersion('latest'), '1.149.0');
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(storage, 'extensions'));
			await quietly(() => code.downloadVSCode('latest'));
			assert.ok(!fs.existsSync(storage) || fs.readdirSync(storage).length === 0, 'nothing is downloaded');
		});

		it('keeps an extensions folder that was asked for', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, path.join(tmp, 'exts'), undefined, { codePath: root });
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(tmp, 'exts'));
		});

		it('keeps the private extensions folder when EXTENSIONS_FOLDER is empty', () => {
			process.env.EXTENSIONS_FOLDER = '';
			const storage = path.join(tmp, 'storage');
			const code = new CodeUtil(storage, ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(storage, 'extensions'));
		});

		it('runs offline with the base version whatever version is asked for', async () => {
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.strictEqual(await quietly(() => code.getEditorSource().resolveVersion('1.150.0', true)), '1.149.0');
		});

		it('warns that an insider request is ignored for a stable installation', () => {
			const warnings: string[] = [];
			const originalWarn = console.warn;
			console.warn = (_format: string, message: string) => warnings.push(message);
			try {
				new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Insider, undefined, undefined, { codePath: root });
				new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			} finally {
				console.warn = originalWarn;
			}
			assert.strictEqual(warnings.length, 1);
			assert.match(warnings[0], /Release type insider is ignored: tests run in Visual Studio Code 1\.149\.0 at /);
		});

		it('warns that a base version is ignored when no installed editor is named', () => {
			const warnings: string[] = [];
			const originalWarn = console.warn;
			console.warn = (_format: string, message: string) => warnings.push(message);
			try {
				new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { baseVersion: '1.126.0' });
			} finally {
				console.warn = originalWarn;
			}
			assert.deepStrictEqual(warnings, [
				'WARNING: VS Code base version 1.126.0 is ignored: it applies to an installed editor, and none is named (--code_path or --editor)',
			]);
		});

		it('says clearly that no Chromium version is found offline', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.throws(() => code.checkOfflineRequirements(), /Unable to determine the Chromium version of Visual Studio Code 1\.149\.0 at .* offline/);
		});

		it('reads the offline Chromium version from the app folder', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			const appFolder = path.dirname(path.dirname(code.getEditorSource().cliPath()));
			fs.outputFileSync(path.join(appFolder, 'ThirdPartyNotices.txt'), 'chromium version 142.0.7444.175 (https://chromium.googlesource.com)\n');
			assert.strictEqual(code.getChromiumVersionOffline(), '142.0.7444.175');
		});

		it('is found through EXTESTER_CODE_PATH, as the CodeUtil in VSBrowser finds it', () => {
			process.env.EXTESTER_CODE_PATH = root;
			assert.strictEqual(new CodeUtil(path.join(tmp, 'storage')).getCodeFolder(), fs.realpathSync(root));
		});

		it('is reported by resolveSetup', async () => {
			const extest = new ExTester(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			const resolved = await extest.resolveSetup();
			assert.strictEqual(resolved.vscodeVersion, '1.149.0');
			assert.strictEqual(resolved.codeFolder, fs.realpathSync(root));
			assert.strictEqual(resolved.editor?.profileId, 'vscode');
			assert.strictEqual(resolved.editor?.executablePath, InstalledSource.resolve({ codePath: root }).executablePath());
		});

		it('downloads VS Code when no installed editor is set', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'));
			assert.ok(code.getEditorSource() instanceof DownloadSource);
		});
	});
});
