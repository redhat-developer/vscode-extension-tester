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
	createGenericProfile,
	installedEditorOptions,
	resolveInstallation,
	wantsInstalledEditor,
} from '../editor';
import { CodeUtil } from '../util/codeUtil';
import { ExTester } from '../extester';
import { editorOptions } from '../cli';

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
	});

	describe('options', () => {
		it('fills unset options from CODE_PATH and CODE_EDITOR, ignoring empty values', () => {
			assert.deepStrictEqual(installedEditorOptions({ editor: 'vscode' }, { CODE_PATH: '/opt/code', CODE_EDITOR: 'other' }), {
				codePath: '/opt/code',
				editor: 'vscode',
			});
			assert.deepStrictEqual(installedEditorOptions({}, { CODE_PATH: '', CODE_EDITOR: '' }), { codePath: undefined, editor: undefined });
			assert.ok(!wantsInstalledEditor({}));
			assert.ok(wantsInstalledEditor({ editor: 'vscode' }));
		});

		it('takes CLI options over the config sections, in order', () => {
			assert.deepStrictEqual(editorOptions({ editor: 'vscode' }, { codePath: '/setup', editor: 'other' }, { codePath: '/run' }), {
				codePath: '/setup',
				editor: 'vscode',
			});
			assert.deepStrictEqual(editorOptions({}, {}, { codePath: '/run' }), { codePath: '/run', editor: undefined });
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
			const source = InstalledSource.resolve({ codePath: root }, undefined, 'linux');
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
			assert.strictEqual(await source.componentVersion(), undefined);
			assert.strictEqual(source.defaultExtensionsDir('/storage'), path.join('/storage', 'extensions'));
			assert.deepStrictEqual(source.runEnvironment(), { CODE_PATH: fs.realpathSync(root), CODE_EDITOR: 'vscode' });
		});

		it('a generic editor is found again through CODE_PATH alone', () => {
			const root = path.join(tmp, 'other');
			fakeLinuxInstall(root, { applicationName: 'other', version: '1.126.0' });
			assert.deepStrictEqual(InstalledSource.resolve({ codePath: root }, undefined, 'linux').runEnvironment(), {
				CODE_PATH: fs.realpathSync(root),
				CODE_EDITOR: '',
			});
		});

		it('a download source refuses an editor that cannot be downloaded', () => {
			const custom = new BaseEditorProfile({ id: 'custom', displayName: 'Custom', applicationNames: [] });
			assert.throws(() => new DownloadSource(custom, tmp, ReleaseQuality.Stable), /Custom cannot be downloaded: set the path of an installed copy/);
		});

		it('a download source names the stream that lacks a version', async () => {
			const source = new DownloadSource(VSCODE_PROFILE, tmp, ReleaseQuality.Stable, 'linux');
			(source as unknown as { versions: () => Promise<string[]> }).versions = async () => ['1.149.0', '1.148.0'];
			assert.strictEqual(await source.resolveVersion('latest'), '1.149.0');
			assert.strictEqual(await source.resolveVersion('1.148.0'), '1.148.0');
			await assert.rejects(source.resolveVersion('1.1.0'), /Version 1\.1\.0 is not available in stable stream/);
			assert.strictEqual(source.installedEditor(), undefined);
			assert.strictEqual(source.defaultExtensionsDir(), undefined);
		});
	});

	describe('CodeUtil with an installed editor', function () {
		const savedEnv = { ...process.env };
		let root: string;

		beforeEach(function () {
			// the fake installation is a Linux one
			if (process.platform !== 'linux') {
				this.skip();
			}
			root = path.join(tmp, 'install');
			fakeLinuxInstall(root, { ...VSCODE_PRODUCT, applicationName: 'code' }, '1.149.0');
			delete process.env.EXTENSIONS_FOLDER;
			delete process.env.CODE_PATH;
			delete process.env.CODE_EDITOR;
		});

		afterEach(() => {
			process.env = { ...savedEnv };
		});

		it('uses the installation, its base version, and a private extensions folder', async () => {
			const storage = path.join(tmp, 'storage');
			const code = new CodeUtil(storage, ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.strictEqual(code.getCodeFolder(), fs.realpathSync(root));
			// no network: the installed editor stands for its base version
			assert.strictEqual(await code.resolveVersion('latest'), '1.149.0');
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(storage, 'extensions'));
			const originalLog = console.log;
			console.log = () => {};
			try {
				await code.downloadVSCode('latest');
			} finally {
				console.log = originalLog;
			}
			assert.ok(!fs.existsSync(path.join(storage, 'VSCode-linux-x64')), 'nothing is downloaded');
		});

		it('keeps an extensions folder that was asked for', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, path.join(tmp, 'exts'), undefined, { codePath: root });
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(tmp, 'exts'));
		});

		it('is found through CODE_PATH, as the CodeUtil in VSBrowser finds it', () => {
			process.env.CODE_PATH = root;
			assert.strictEqual(new CodeUtil(path.join(tmp, 'storage')).getCodeFolder(), fs.realpathSync(root));
		});

		it('is reported by resolveSetup', async () => {
			const extest = new ExTester(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			const resolved = await extest.resolveSetup();
			assert.strictEqual(resolved.vscodeVersion, '1.149.0');
			assert.strictEqual(resolved.codeFolder, fs.realpathSync(root));
			assert.strictEqual(resolved.editor?.profileId, 'vscode');
			assert.strictEqual(resolved.editor?.executablePath, path.join(fs.realpathSync(root), 'code'));
		});

		it('downloads VS Code when no installed editor is set', () => {
			const code = new CodeUtil(path.join(tmp, 'storage'));
			assert.ok(code.getEditorSource() instanceof DownloadSource);
		});
	});
});
