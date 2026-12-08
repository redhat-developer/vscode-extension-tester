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
	EditorCli,
	EditorRegistry,
	ReleaseQuality,
	VSCODE_PROFILE,
	VSCodeDistribution,
	cliEnvironment,
	createDefaultRegistry,
	expandLocation,
	findInstallationLayout,
	getExtensionGallery,
	parseBaseVersion,
	readInstallationLayout,
	vscodeDownloadPlatform,
} from '../editor';
import { ReleaseQuality as CodeUtilReleaseQuality, resolveMacExecutable } from '../util/codeUtil';
import { Download } from '../util/download';
import { SKIP_FIRST_RUN_ARGS, launchArguments, userSettings } from '../launch/launchConfiguration';

describe('EditorRegistry', () => {
	const other = new BaseEditorProfile({ id: 'other', displayName: 'Other Editor', applicationNames: ['other'] });

	it('holds the VS Code profile by default', () => {
		const registry = createDefaultRegistry();
		assert.deepStrictEqual(registry.ids(), ['vscode']);
		assert.strictEqual(registry.get('vscode'), VSCODE_PROFILE);
	});

	it('finds a profile by product.json', () => {
		const registry = new EditorRegistry([VSCODE_PROFILE, other]);
		assert.strictEqual(registry.detect({ applicationName: 'code-insiders' }), VSCODE_PROFILE);
		assert.strictEqual(registry.detect({ applicationName: 'other' }), other);
		assert.strictEqual(registry.detect({ applicationName: 'unknown' }), undefined);
		assert.strictEqual(registry.detect({}), undefined);
	});

	it('names the known profiles for an unknown id', () => {
		const registry = new EditorRegistry([VSCODE_PROFILE, other]);
		assert.strictEqual(registry.find('nope'), undefined);
		assert.throws(() => registry.get('nope'), /Unknown editor profile 'nope'\. Known profiles: vscode, other/);
	});

	it('refuses a second profile with the same id', () => {
		const registry = new EditorRegistry([VSCODE_PROFILE]);
		assert.throws(() => registry.register(VSCODE_PROFILE), /'vscode' is already registered/);
	});
});

describe('BaseEditorProfile', () => {
	it('reads the base version from vscodeVersion, then product.json version, then package.json', () => {
		const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: ['x'] });
		assert.strictEqual(profile.baseVersion({ vscodeVersion: '1.126.0', version: '2.3.0' }, '9.9.9'), '1.126.0');
		assert.strictEqual(profile.baseVersion({ version: '1.126.0+bob2.3.0' }, undefined), '1.126.0');
		assert.strictEqual(profile.baseVersion({}, '1.149.0-insider'), '1.149.0');
		assert.strictEqual(profile.baseVersion({}, undefined), undefined);
	});

	it('does not take an editor version from package.json over the VS Code version in product.json', () => {
		const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: ['x'] });
		assert.strictEqual(profile.baseVersion({ version: '1.126.0+bob2.3.0' }, '2.3.0'), '1.126.0');
	});

	it('returns copies of its settings, arguments and locations', () => {
		const profile = new BaseEditorProfile({
			id: 'x',
			displayName: 'X',
			applicationNames: ['x'],
			settings: { a: 1 },
			launchArgs: ['--flag'],
			installLocations: { linux: ['/usr/share/x'] },
		});
		profile.settings().a = 2;
		profile.launchArgs().push('--more');
		profile.installLocations('linux').push('/elsewhere');
		assert.deepStrictEqual(profile.settings(), { a: 1 });
		assert.deepStrictEqual(profile.launchArgs(), ['--flag']);
		assert.deepStrictEqual(profile.installLocations('linux'), ['/usr/share/x']);
		assert.deepStrictEqual(profile.installLocations('win32'), []);
	});

	it('the VS Code profile adds no settings or arguments and can be downloaded', () => {
		assert.deepStrictEqual(VSCODE_PROFILE.settings('1.149.0'), {});
		assert.deepStrictEqual(VSCODE_PROFILE.launchArgs('1.149.0'), []);
		assert.ok(VSCODE_PROFILE.distribution instanceof VSCodeDistribution);
	});
});

describe('ReleaseQuality', () => {
	it('is the same enum through util/codeUtil', () => {
		assert.strictEqual(CodeUtilReleaseQuality, ReleaseQuality);
	});
});

describe('VSCodeDistribution', () => {
	it('names the download platform as the update service does', () => {
		assert.strictEqual(vscodeDownloadPlatform('linux', 'x64'), 'linux-x64');
		assert.strictEqual(vscodeDownloadPlatform('linux', 'arm'), 'linux-armhf');
		assert.strictEqual(vscodeDownloadPlatform('win32', 'arm64'), 'win32-arm64-archive');
		assert.strictEqual(vscodeDownloadPlatform('darwin', 'arm64'), 'darwin-universal');
		assert.throws(() => vscodeDownloadPlatform('win32', 'ia32'), /Unknown Platform: ia32/);
	});

	it('unpacks each release stream into its own folder', () => {
		const storage = path.join('storage');
		assert.strictEqual(new VSCodeDistribution('linux', 'x64').installFolder(storage, ReleaseQuality.Stable), path.join(storage, 'VSCode-linux-x64'));
		assert.strictEqual(
			new VSCodeDistribution('linux', 'x64').installFolder(storage, ReleaseQuality.Insider),
			path.join(storage, 'VSCode-linux-x64-insider'),
		);
		assert.strictEqual(
			new VSCodeDistribution('darwin', 'arm64').installFolder(storage, ReleaseQuality.Stable),
			path.join(storage, 'Visual Studio Code.app'),
		);
		assert.strictEqual(
			new VSCodeDistribution('darwin', 'arm64').installFolder(storage, ReleaseQuality.Insider),
			path.join(storage, 'Visual Studio Code - Insiders.app'),
		);
	});
});

describe('VSCodeDistribution downloads', () => {
	const originalGetFile = Download.getFile;
	const originalLog = console.log;
	let storage: string;
	let calls: { uri: string; file: string }[];

	beforeEach(async () => {
		storage = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-dist-'));
		calls = [];
		console.log = () => {};
		// record the request, then stop before anything is unpacked
		Download.getFile = async (uri: string, destination: string) => {
			calls.push({ uri, file: path.basename(destination) });
			throw new Error('stop');
		};
	});

	afterEach(async () => {
		Download.getFile = originalGetFile;
		console.log = originalLog;
		await fs.remove(storage);
	});

	const distribution = new VSCodeDistribution('linux', 'x64');

	async function manifestUrl(requested: string, resolved: string, quality: ReleaseQuality): Promise<string> {
		await assert.rejects(distribution.componentVersion('chromium', { requested, resolved, quality }, storage), /stop/);
		return calls[calls.length - 1].uri;
	}

	it('reads the manifest of the release branch of a stable version', async () => {
		const expected = 'https://raw.githubusercontent.com/Microsoft/vscode/release/1.149/cgmanifest.json';
		assert.strictEqual(await manifestUrl('1.149.0', '1.149.0', ReleaseQuality.Stable), expected);
		assert.strictEqual(await manifestUrl('latest', '1.149.0', ReleaseQuality.Stable), expected);
	});

	it('reads the manifest of main for the latest insider and of its release branch for a pinned one', async () => {
		assert.strictEqual(
			await manifestUrl('latest', '1.150.0-insider', ReleaseQuality.Insider),
			'https://raw.githubusercontent.com/Microsoft/vscode/main/cgmanifest.json',
		);
		assert.strictEqual(
			await manifestUrl('1.150.0-insider', '1.150.0-insider', ReleaseQuality.Insider),
			'https://raw.githubusercontent.com/Microsoft/vscode/release/1.150/cgmanifest.json',
		);
	});

	async function download(requested: string, resolved: string, quality: ReleaseQuality, noCache: boolean): Promise<{ uri: string; file: string }> {
		await assert.rejects(distribution.download({ requested, resolved, quality }, storage, noCache), /stop/);
		return calls[0];
	}

	it('asks for the requested version and caches the archive under the resolved one', async () => {
		assert.deepStrictEqual(await download('latest', '1.149.0', ReleaseQuality.Stable, false), {
			uri: 'https://update.code.visualstudio.com/latest/linux-x64/stable',
			file: '1.149.0-stable.tar.gz',
		});
	});

	it('names a pinned insider archive after its version', async () => {
		assert.deepStrictEqual(await download('1.150.0-insider', '1.150.0-insider', ReleaseQuality.Insider, false), {
			uri: 'https://update.code.visualstudio.com/1.150.0-insider/linux-x64/insider',
			file: '1.150.0-insider.tar.gz',
		});
	});

	it('uses a throwaway archive name with --no_cache', async () => {
		assert.strictEqual((await download('1.149.0', '1.149.0', ReleaseQuality.Stable, true)).file, 'stable.tar.gz');
	});

	it('re-downloads a cached archive of the resolved version that fails the integrity check', async function () {
		if (process.platform === 'win32') {
			// archives are not checked on Windows
			this.skip();
		}
		await fs.outputFile(path.join(storage, '1.149.0-stable.tar.gz'), 'not an archive');
		await download('latest', '1.149.0', ReleaseQuality.Stable, false);
		assert.deepStrictEqual(
			calls.map((call) => call.file),
			['1.149.0-stable.tar.gz'],
		);
	});
});

describe('executable discovery parity', () => {
	// CodeUtil's lookup is authoritative for downloaded VS Code, installation.ts for installed
	// editors; both must find the same files in VS Code's own layouts
	let dir: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-parity-'));
	});

	afterEach(async () => {
		await fs.remove(dir);
	});

	for (const [quality, app, binary] of [
		[ReleaseQuality.Stable, 'Visual Studio Code.app', 'Code'],
		[ReleaseQuality.Insider, 'Visual Studio Code - Insiders.app', 'Code - Insiders'],
	] as const) {
		it(`finds the same macOS ${quality} executable`, () => {
			const root = path.join(dir, app);
			fs.outputJSONSync(path.join(root, 'Contents', 'Resources', 'app', 'product.json'), { nameShort: binary });
			fs.outputFileSync(path.join(root, 'Contents', 'MacOS', binary), '');
			assert.strictEqual(readInstallationLayout(root, 'darwin')?.executablePath, resolveMacExecutable(root, quality));
		});
	}

	it('finds the same macOS executable when the bundle holds a single binary of another name', () => {
		const root = path.join(dir, 'Visual Studio Code.app');
		fs.outputJSONSync(path.join(root, 'Contents', 'Resources', 'app', 'product.json'), { nameShort: 'Code' });
		fs.outputFileSync(path.join(root, 'Contents', 'MacOS', 'Electron'), '');
		assert.strictEqual(readInstallationLayout(root, 'darwin')?.executablePath, resolveMacExecutable(root, ReleaseQuality.Stable));
	});

	for (const [applicationName, binary] of [
		['code', 'code'],
		['code-insiders', 'code-insiders'],
	]) {
		it(`finds the Linux executable CodeUtil uses for ${applicationName}`, () => {
			const root = path.join(dir, 'VSCode-linux-x64');
			fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), { applicationName });
			fs.outputFileSync(path.join(root, binary), '');
			assert.strictEqual(readInstallationLayout(root, 'linux')?.executablePath, path.join(root, binary));
		});
	}

	it('finds cli.js in the commit folder of a Windows build, as CodeUtil does', () => {
		const root = path.join(dir, 'VSCode-win32-x64-archive');
		fs.outputJSONSync(path.join(root, 'abc123', 'resources', 'app', 'product.json'), { nameShort: 'Code', applicationName: 'code' });
		fs.outputFileSync(path.join(root, 'Code.exe'), '');
		const layout = readInstallationLayout(root, 'win32');
		assert.strictEqual(layout?.executablePath, path.join(root, 'Code.exe'));
		assert.strictEqual(layout?.cliPath, path.join(root, 'abc123', 'resources', 'app', 'out', 'cli.js'));
	});
});

describe('installation helpers', () => {
	let dir: string;

	beforeEach(async () => {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-install-'));
	});

	afterEach(async () => {
		await fs.remove(dir);
	});

	it('parses the VS Code version out of editor versions', () => {
		assert.strictEqual(parseBaseVersion('1.126.0+bob2.3.0'), '1.126.0');
		assert.strictEqual(parseBaseVersion(' 1.149.0-insider\n'), '1.149.0');
		assert.strictEqual(parseBaseVersion('latest'), undefined);
		assert.strictEqual(parseBaseVersion(undefined), undefined);
	});

	it('tells the extension gallery from product.json', () => {
		assert.strictEqual(
			getExtensionGallery({ extensionsGallery: { serviceUrl: 'https://marketplace.visualstudio.com/_apis/public/gallery' } }),
			'Visual Studio Marketplace',
		);
		assert.strictEqual(getExtensionGallery({ extensionsGallery: { serviceUrl: 'https://open-vsx.org/vscode/gallery' } }), 'Open VSX');
		assert.strictEqual(getExtensionGallery({ extensionsGallery: { serviceUrl: 'https://example.com/gallery' } }), 'custom');
		assert.strictEqual(getExtensionGallery({}), 'none');
	});

	it('expands ~ and %VAR% in install locations', () => {
		assert.strictEqual(expandLocation('~/Applications/X.app', {}, '/home/me'), path.normalize('/home/me/Applications/X.app'));
		assert.strictEqual(expandLocation('%LOCALAPPDATA%/Programs/X', { LOCALAPPDATA: '/local' }), path.normalize('/local/Programs/X'));
		assert.strictEqual(expandLocation('%LOCALAPPDATA%/Programs/X', {}), undefined);
	});

	function linuxInstall(root: string): void {
		fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), { applicationName: 'code', nameShort: 'Code' });
		fs.outputJSONSync(path.join(root, 'resources', 'app', 'package.json'), { version: '1.149.0' });
		fs.outputFileSync(path.join(root, 'code'), '');
		fs.outputFileSync(path.join(root, 'bin', 'code'), '');
	}

	it('reads a Linux installation', () => {
		const root = path.join(dir, 'VSCode-linux-x64');
		linuxInstall(root);
		const layout = readInstallationLayout(root, 'linux');
		assert.ok(layout);
		assert.strictEqual(layout.product.applicationName, 'code');
		assert.strictEqual(layout.packageVersion, '1.149.0');
		assert.strictEqual(layout.executablePath, path.join(root, 'code'));
		assert.strictEqual(layout.cliPath, path.join(root, 'resources', 'app', 'out', 'cli.js'));
		assert.strictEqual(readInstallationLayout(dir, 'linux'), undefined);
	});

	it('finds the installation root from its bin launcher', () => {
		const root = path.join(dir, 'VSCode-linux-x64');
		linuxInstall(root);
		const layout = findInstallationLayout(path.join(root, 'bin', 'code'), 'linux');
		assert.strictEqual(layout?.root, fs.realpathSync(root));
	});

	it('finds no installation for a path that does not exist', () => {
		assert.strictEqual(findInstallationLayout(path.join(dir, 'typo', 'code'), 'linux'), undefined);
	});

	it('reads a macOS app bundle and its executable from Info.plist', () => {
		const root = path.join(dir, 'Some Editor.app');
		fs.outputJSONSync(path.join(root, 'Contents', 'Resources', 'app', 'product.json'), { nameShort: 'Other' });
		fs.outputFileSync(path.join(root, 'Contents', 'Info.plist'), '<key>CFBundleExecutable</key>\n<string>Some Editor</string>');
		fs.outputFileSync(path.join(root, 'Contents', 'MacOS', 'Some Editor'), '');
		fs.outputFileSync(path.join(root, 'Contents', 'MacOS', 'helper'), '');
		const layout = readInstallationLayout(root, 'darwin');
		assert.strictEqual(layout?.executablePath, path.join(root, 'Contents', 'MacOS', 'Some Editor'));
		assert.strictEqual(layout?.cliPath, path.join(root, 'Contents', 'Resources', 'app', 'out', 'cli.js'));
	});
});

describe('EditorCli', () => {
	// stub via the underlying CJS module object, see removeDirWithRetry in codeUtil.test.ts
	const cpModule = require('child_process') as { execSync: (command: string, options?: { env?: NodeJS.ProcessEnv }) => Buffer };
	const originalExecSync = cpModule.execSync;
	let calls: { command: string; env?: NodeJS.ProcessEnv }[];
	const target = { executablePath: '/opt/code/code', cliPath: '/opt/code/resources/app/out/cli.js' };

	beforeEach(() => {
		calls = [];
		cpModule.execSync = (command: string, options?: { env?: NodeJS.ProcessEnv }) => {
			calls.push({ command, env: options?.env });
			return Buffer.from('1.149.0\nabc123\nx64\n');
		};
	});

	afterEach(() => {
		cpModule.execSync = originalExecSync;
	});

	it('installs an extension into the test instance', () => {
		new EditorCli(target, { userDataDir: '/s/settings', extensionsDir: '/s/ext', platform: 'linux' }).installExtension('pub.ext', true);
		assert.strictEqual(
			calls[0].command,
			'ELECTRON_RUN_AS_NODE=1 "/opt/code/code" --no-deprecation "/opt/code/resources/app/out/cli.js" --force --install-extension "pub.ext" --pre-release --extensions-dir="/s/ext" --user-data-dir="/s/settings"',
		);
	});

	it('uninstalls an extension', () => {
		new EditorCli(target, { userDataDir: '/s/settings', platform: 'linux' }).uninstallExtension('pub.ext');
		assert.strictEqual(
			calls[0].command,
			'ELECTRON_RUN_AS_NODE=1 "/opt/code/code" --no-deprecation "/opt/code/resources/app/out/cli.js" --uninstall-extension "pub.ext"',
		);
	});

	it('uses the Windows form of the environment prefix', () => {
		new EditorCli(target, { userDataDir: '/s/settings', platform: 'win32' }).uninstallExtension('pub.ext');
		assert.ok(calls[0].command.startsWith('set ELECTRON_RUN_AS_NODE=1 && "/opt/code/code"'), calls[0].command);
	});

	it('reads the version from the first line of -v, without NODE_* variables', () => {
		process.env.NODE_EXTEST_PROBE = '1';
		try {
			assert.strictEqual(new EditorCli(target, { userDataDir: '/s/settings', platform: 'linux' }).version(), '1.149.0');
		} finally {
			delete process.env.NODE_EXTEST_PROBE;
		}
		assert.strictEqual(calls[0].command, 'ELECTRON_RUN_AS_NODE=1 "/opt/code/code" "/opt/code/resources/app/out/cli.js" -v');
		assert.ok(calls[0].env && !('NODE_EXTEST_PROBE' in calls[0].env));
	});

	it('strips only NODE_* variables from the CLI environment', () => {
		assert.deepStrictEqual(cliEnvironment({ NODE_OPTIONS: '--x', PATH: '/bin', NODEJS: 'kept' }), { PATH: '/bin', NODEJS: 'kept' });
	});
});

describe('launchArguments', () => {
	const storage = path.join('/tmp', 'storage');

	it('builds the command line in the established order', () => {
		const args = launchArguments({
			storagePath: storage,
			profile: VSCODE_PROFILE,
			baseVersion: '1.149.0',
			locale: 'de',
			extensionsDir: '/ext',
			extensionDevelopmentPath: '/dev',
			hiddenWindowArgs: ['--hidden'],
			resourceArgs: ['/folder'],
		});
		assert.deepStrictEqual(args, [
			'--no-sandbox',
			'--disable-dev-shm-usage',
			'--disable-updates',
			'--disable-workspace-trust',
			'--disable-telemetry',
			'--disable-experiments',
			'--no-cached-data',
			'--disable-gpu-sandbox',
			`--crash-reporter-directory=${path.join(storage, 'crashes')}`,
			`--user-data-dir=${path.join(storage, 'settings')}`,
			'--locale=de',
			'--extensions-dir=/ext',
			'--extensionDevelopmentPath=/dev',
			'--hidden',
			'/folder',
			...SKIP_FIRST_RUN_ARGS,
		]);
	});

	it('leaves out what is not set and appends the profile arguments last', () => {
		const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: ['x'], launchArgs: ['--x-flag'] });
		const args = launchArguments({ storagePath: storage, profile, baseVersion: '1.126.0' });
		assert.strictEqual(args.length, 10 + SKIP_FIRST_RUN_ARGS.length + 1);
		assert.strictEqual(args[args.length - 1], '--x-flag');
		assert.ok(!args.some((arg) => arg.startsWith('--locale') || arg.startsWith('--extensions-dir')));
	});

	it('merges settings as defaults, then profile, then user', () => {
		const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: ['x'], settings: { a: 'profile', b: 'profile' } });
		assert.deepStrictEqual(userSettings({ a: 'default', b: 'default', c: 'default' }, profile, '1.126.0', { b: 'user' }).settings, {
			a: 'profile',
			b: 'user',
			c: 'default',
		});
	});

	it('has no warnings without user settings', () => {
		assert.deepStrictEqual(userSettings({ a: 1 }, VSCODE_PROFILE, '1.149.0'), { settings: { a: 1 }, warnings: [] });
	});

	it('warns when user settings change a framework or profile default', () => {
		const profile = new BaseEditorProfile({ id: 'x', displayName: 'X', applicationNames: ['x'], settings: { b: 'profile' } });
		const { warnings } = userSettings({ a: 'default' }, profile, '1.126.0', { a: 'user', b: 'profile', c: 'new' });
		assert.deepStrictEqual(warnings, ['Custom settings override framework defaults: a ("default" -> "user")']);
		const changed = userSettings({}, profile, '1.126.0', { b: 'user' });
		assert.deepStrictEqual(changed.warnings, ['Custom settings override framework defaults: b ("profile" -> "user")']);
	});

	it('warns about user settings that an always-on launch flag overrides', () => {
		const { warnings } = userSettings({}, VSCODE_PROFILE, '1.149.0', { 'security.workspace.trust.enabled': true });
		assert.strictEqual(warnings.length, 1);
		assert.match(warnings[0], /security\.workspace\.trust\.enabled=true has no effect: overridden by the always-on launch flag --disable-workspace-trust/);
	});
});
