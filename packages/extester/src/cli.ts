#!/usr/bin/env node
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

import { Option, program } from 'commander';
import { ExTester } from './extester';
import { ReleaseQuality } from './util/codeUtil';
import { loadConfig } from './config';
import type { IPackageOptions } from '@vscode/vsce';
import type { ExTesterConfig } from './config';
import { createDefaultRegistry } from './editor/registry';
import { selectEditorLayer, type InstalledEditorOptions } from './editor/sources/installedSource';
import pjson from '../package.json';

/** `--code_path`: test in an installed editor */
function codePathOption(): Option {
	return new Option(
		'--code_path <path>',
		'Test in an installed VS Code or editor built on it (macOS .app bundle, install folder or executable) instead of downloading VS Code',
	);
}

/** `--editor`: test in an editor found in its profile's default install locations */
function editorOption(): Option {
	return new Option('--editor <id>', `Test in an installed editor found in its default install location (${createDefaultRegistry().ids().join(', ')})`);
}

/** `--code_base_version`: the VS Code version an installed editor is built on */
function codeBaseVersionOption(): Option {
	return new Option(
		'--code_base_version <version>',
		'VS Code version the installed editor is built on (e.g. 1.126.0), for editors whose product.json does not name it',
	);
}

type EditorConfig = { codePath?: string; editor?: string; codeBaseVersion?: string };

/**
 * The installed editor to test in: the CLI options first, then the config sections in the order
 * given. The first of them that sets a path or an editor decides both, and the base version. Every command reads both
 * sections, its own first, because the editor decides where setup installs extensions and what a
 * run launches: they must agree. CodeUtil falls back to
 * EXTESTER_CODE_PATH, EXTESTER_EDITOR and EXTESTER_CODE_BASE_VERSION. Exported for unit testing.
 */
export function editorOptions(cmd: { code_path?: string; editor?: string; code_base_version?: string }, ...sections: EditorConfig[]): InstalledEditorOptions {
	return selectEditorLayer([
		{ codePath: cmd.code_path, editor: cmd.editor, baseVersion: cmd.code_base_version },
		...sections.map((section) => ({ codePath: section.codePath, editor: section.editor, baseVersion: section.codeBaseVersion })),
	]);
}

/**
 * Parses a JSON string from the --package_options CLI flag into an IPackageOptions object.
 * Exported for unit testing.
 */
export function parsePackageOptions(json: string | undefined): IPackageOptions | undefined {
	if (!json) {
		return undefined;
	}
	try {
		return JSON.parse(json) as IPackageOptions;
	} catch {
		throw new Error(`--package_options: invalid JSON: ${json}`);
	}
}

/**
 * Resolves the final test file list from CLI positional args and/or config.
 * CLI args take precedence; config.run.testFiles is used as fallback.
 * Throws when neither source provides test files.
 */
function resolveTestFiles(cliFiles: string[], config: ExTesterConfig): string[] {
	if (cliFiles && cliFiles.length > 0) {
		return cliFiles;
	}
	if (config.run?.testFiles && config.run.testFiles.length > 0) {
		return config.run.testFiles;
	}
	throw new Error('No test files specified. Provide glob pattern(s) as arguments or set run.testFiles in extester.config.json.');
}

program.version(pjson.version).description('UI Test Runner for VS Code Extension');

program
	.command('get-vscode')
	.description('Download VS Code for testing')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-c, --code_version <version>', 'Version of VS Code to download, use `min`/`max` to download the oldest/latest VS Code supported by ExTester')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-n, --no_cache', 'Skip using cached version and download fresh copy without caching it', false)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.action(
		withErrors(async (cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const extest = new ExTester(
				cmd.storage ?? setup.storage,
				codeStream(cmd.type ?? setup.type),
				undefined,
				undefined,
				editorOptions(cmd, setup, cfg.run ?? {}),
			);
			await extest.downloadCode(cmd.code_version ?? setup.vscodeVersion, cmd.no_cache || setup.noCache);
		}),
	);

program
	.command('get-chromedriver')
	.description('Download ChromeDriver binary')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option(
		'-c, --code_version <version>',
		'Version of VS Code you want to run with the ChromeDriver, use `min`/`max` to download the oldest/latest VS Code supported by ExTester',
	)
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-n, --no_cache', 'Skip using cached version and download fresh copy without caching it', false)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.action(
		withErrors(async (cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const extest = new ExTester(
				cmd.storage ?? setup.storage,
				codeStream(cmd.type ?? setup.type),
				undefined,
				undefined,
				editorOptions(cmd, setup, cfg.run ?? {}),
			);
			await extest.downloadChromeDriver(cmd.code_version ?? setup.vscodeVersion, cmd.no_cache || setup.noCache);
		}),
	);

program
	.command('install-vsix')
	.description('Install extension from vsix file into test instance of VS Code')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-e, --extensions_dir <extensions_directory>', 'VS Code will use this directory for managing extensions')
	.option('-f, --vsix_file <file>', 'path/URL to vsix file containing the extension')
	.option('--package_options <json>', 'JSON string of vsce IPackageOptions passed to vsce.createVSIX() (e.g. \'{"useYarn":true,"followSymlinks":true}\')')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-i, --install_dependencies', 'Automatically install extensions your extension depends on', false)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.action(
		withErrors(async (cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const extest = new ExTester(
				cmd.storage ?? setup.storage,
				codeStream(cmd.type ?? setup.type),
				cmd.extensions_dir ?? setup.extensionsDir,
				undefined,
				editorOptions(cmd, setup, cfg.run ?? {}),
			);
			const packageOptions = parsePackageOptions(cmd.package_options) ?? setup.packageOptions;
			await extest.installVsix({
				vsixFile: cmd.vsix_file,
				packageOptions,
				installDependencies: cmd.install_dependencies || setup.installDependencies,
			});
		}),
	);

program
	.command('install-from-marketplace <id> [ids...]')
	.description('Install extension from marketplace with given <id> into test instance of VS Code')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-e, --extensions_dir <extensions_directory>', 'VS Code will use this directory for managing extensions')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-p, --pre_release', 'Installs the pre-release version of the extension')
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.action(
		withErrors(async (id, ids, cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const extest = new ExTester(
				cmd.storage ?? setup.storage,
				codeStream(cmd.type ?? setup.type),
				cmd.extensions_dir ?? setup.extensionsDir,
				undefined,
				editorOptions(cmd, setup, cfg.run ?? {}),
			);
			await extest.installFromMarketplace(id, cmd.pre_release);
			if (ids && ids.length > 0) {
				for (const idx of ids) {
					await extest.installFromMarketplace(idx, cmd.pre_release);
				}
			}
		}),
	);

program
	.command('setup-tests')
	.description('Set up all necessary requirements for tests to run')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-e, --extensions_dir <extensions_directory>', 'VS Code will use this directory for managing extensions')
	.option('-c, --code_version <version>', 'Version of VS Code to download, use `min`/`max` to download the oldest/latest VS Code supported by ExTester')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-o, --code_settings <settings.json>', 'Path to custom settings for VS Code json file, applied before setup-phase CLI steps')
	.option('--package_options <json>', 'JSON string of vsce IPackageOptions passed to vsce.createVSIX() (e.g. \'{"useYarn":true,"followSymlinks":true}\')')
	.option('-i, --install_dependencies', 'Automatically install extensions your extension depends on', false)
	.option('-n, --no_cache', 'Skip using cached version and download fresh copy without caching it', false)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.action(
		withErrors(async (cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const extest = new ExTester(
				cmd.storage ?? setup.storage,
				codeStream(cmd.type ?? setup.type),
				cmd.extensions_dir ?? setup.extensionsDir,
				undefined,
				editorOptions(cmd, setup, cfg.run ?? {}),
			);
			const packageOptions = parsePackageOptions(cmd.package_options) ?? setup.packageOptions;
			await extest.setupRequirements({
				vscodeVersion: cmd.code_version ?? setup.vscodeVersion,
				packageOptions,
				settings: cmd.code_settings ?? setup.settings,
				installDependencies: cmd.install_dependencies || setup.installDependencies,
				noCache: cmd.no_cache || setup.noCache,
			});
		}),
	);

program
	.command('run-tests [testFiles...]')
	.description('Run the test files specified by glob pattern(s)')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-e, --extensions_dir <extensions_directory>', 'VS Code will use this directory for managing extensions')
	.option('-c, --code_version <version>', 'Version of VS Code to be used, use `min`/`max` to download the oldest/latest VS Code supported by ExTester')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-o, --code_settings <settings.json>', 'Path to custom settings for VS Code json file')
	.option('--code_keybindings <keybindings.json>', 'Path to a custom keybindings.json file (JSONC array) seeded into the test instance')
	.option('--code_snippets <folder>', "Path to a folder of snippet files seeded into the test instance's User/snippets")
	.option('-u, --uninstall_extension', 'Uninstall the extension after the test run', false)
	.option('-m, --mocha_config <mocharc.js>', 'Path to Mocha configuration file')
	.option('-l, --log_level <level>', 'Log messages from webdriver with a given level', 'Info')
	.option('-f, --offline', 'Attempt to run without internet connection, make sure to have all requirements downloaded', false)
	.option('-C, --coverage', 'Enable code coverage using c8')
	.option('-r, --open_resource <resources...>', 'Open resources in VS Code. Multiple files and folders can be specified.')
	.option('-p, --custom_page_objects <path>', 'Path to a JavaScript or TypeScript locator contribution file for custom page objects')
	.option(
		'--hidden_window',
		'Experimental: launch VS Code (1.147+) with a window that is never shown or focused, so tests do not take over the screen',
		false,
	)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.option(
		'-L, --locale <locale>',
		'Set the display language locale for VS Code (e.g. ru, zh-cn, fr). Requires the matching language pack extension to be installed.',
	)
	.action(
		withErrors(async (testFiles, cmd) => {
			const cfg = await loadConfig(cmd.config);
			const run = cfg.run ?? {};
			const files = resolveTestFiles(testFiles, cfg);
			const extest = new ExTester(
				cmd.storage ?? run.storage,
				codeStream(cmd.type ?? run.type),
				cmd.extensions_dir ?? run.extensionsDir,
				cmd.coverage ?? run.coverage,
				editorOptions(cmd, run, cfg.setup ?? {}),
			);
			const customPageObjectsPath = cmd.custom_page_objects ?? run.customPageObjects;
			await extest.runTests(files, {
				vscodeVersion: cmd.code_version ?? run.vscodeVersion,
				settings: cmd.code_settings ?? run.settings,
				keybindings: cmd.code_keybindings ?? run.keybindings,
				snippets: cmd.code_snippets ?? run.snippets,
				cleanup: cmd.uninstall_extension || run.cleanup,
				config: cmd.mocha_config ?? run.mochaConfig,
				logLevel: cmd.log_level ?? run.logLevel,
				offline: cmd.offline || run.offline,
				resources: cmd.open_resource ?? run.resources ?? [],
				customPageObjects: customPageObjectsPath ? { locatorsPath: customPageObjectsPath } : undefined,
				locale: cmd.locale ?? run.locale,
				hiddenWindow: cmd.hidden_window || run.hiddenWindow,
			});
		}),
	);

program
	.command('resolve')
	.description('Print the VS Code version, release type and folders that setup-and-run would use, as JSON, without downloading anything')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-c, --code_version <version>', 'Version of VS Code, use `min`/`max` for the oldest/latest VS Code supported by ExTester')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.option(
		'--default_version <version>',
		'Version of stable VS Code to use when neither --code_version, CODE_VERSION nor the config sets one, instead of `latest`. Insider always defaults to `latest`.',
	)
	.action(
		withErrors(async (cmd) => {
			const cfg = await loadConfig(cmd.config);
			const target = setupAndRunTarget(cmd, cfg);
			const extest = new ExTester(target.storage, target.type, undefined, undefined, editorOptions(cmd, cfg.setup ?? {}, cfg.run ?? {}));
			// min/max are stable version numbers, which the insider stream does not list
			const fallback = target.type === ReleaseQuality.Stable ? cmd.default_version : undefined;
			const resolved = await extest.resolveSetup(target.vscodeVersion ?? fallback);
			process.stdout.write(`${JSON.stringify(resolved, null, 2)}\n`);
		}),
	);

program
	.command('setup-and-run [testFiles...]')
	.description('Perform all setup and run tests specified by glob pattern(s)')
	.option('-s, --storage <storage>', 'Use this folder for all test resources')
	.option('-e, --extensions_dir <extensions_directory>', 'VS Code will use this directory for managing extensions')
	.option('-c, --code_version <version>', 'Version of VS Code to download, use `min`/`max` to download the oldest/latest VS Code supported by ExTester')
	.option('-t, --type <type>', 'Type of VS Code release (stable/insider)')
	.option('-o, --code_settings <settings.json>', 'Path to custom settings for VS Code json file')
	.option('--code_keybindings <keybindings.json>', 'Path to a custom keybindings.json file (JSONC array) seeded into the test instance')
	.option('--code_snippets <folder>', "Path to a folder of snippet files seeded into the test instance's User/snippets")
	.option('--package_options <json>', 'JSON string of vsce IPackageOptions passed to vsce.createVSIX() (e.g. \'{"useYarn":true,"followSymlinks":true}\')')
	.option('-u, --uninstall_extension', 'Uninstall the extension after the test run', false)
	.option('-m, --mocha_config <mocharc.js>', 'Path to Mocha configuration file')
	.option('-i, --install_dependencies', 'Automatically install extensions your extension depends on', false)
	.option('-l, --log_level <level>', 'Log messages from webdriver with a given level', 'Info')
	.option('-f, --offline', 'Attempt to run without internet connection, make sure to have all requirements downloaded', false)
	.option('-C, --coverage', 'Enable code coverage using c8')
	.option('-r, --open_resource <resources...>', 'Open resources in VS Code. Multiple files and folders can be specified.')
	.option('-n, --no_cache', 'Skip using cached version and download fresh copy without caching it', false)
	.option('-p, --custom_page_objects <path>', 'Path to a JavaScript or TypeScript locator contribution file for custom page objects')
	.option(
		'--hidden_window',
		'Experimental: launch VS Code (1.147+) with a window that is never shown or focused, so tests do not take over the screen',
		false,
	)
	.option('--config <path>', 'Path to extester.config.json configuration file')
	.addOption(codePathOption())
	.addOption(editorOption())
	.addOption(codeBaseVersionOption())
	.option(
		'-L, --locale <locale>',
		'Set the display language locale for VS Code (e.g. ru, zh-cn, fr). Requires the matching language pack extension to be installed.',
	)
	.action(
		withErrors(async (testFiles, cmd) => {
			const cfg = await loadConfig(cmd.config);
			const setup = cfg.setup ?? {};
			const run = cfg.run ?? {};
			const files = resolveTestFiles(testFiles, cfg);
			const target = setupAndRunTarget(cmd, cfg);
			const extest = new ExTester(
				target.storage,
				target.type,
				cmd.extensions_dir ?? setup.extensionsDir ?? run.extensionsDir,
				cmd.coverage ?? run.coverage,
				editorOptions(cmd, setup, run),
			);
			const packageOptions = parsePackageOptions(cmd.package_options) ?? setup.packageOptions;
			const customPageObjectsPath = cmd.custom_page_objects ?? run.customPageObjects;
			await extest.setupAndRunTests(
				files,
				target.vscodeVersion,
				{
					packageOptions,
					settings: cmd.code_settings ?? setup.settings ?? run.settings,
					installDependencies: cmd.install_dependencies || setup.installDependencies,
					noCache: cmd.no_cache || setup.noCache,
				},
				{
					settings: cmd.code_settings ?? run.settings,
					keybindings: cmd.code_keybindings ?? run.keybindings,
					snippets: cmd.code_snippets ?? run.snippets,
					cleanup: cmd.uninstall_extension || run.cleanup,
					config: cmd.mocha_config ?? run.mochaConfig,
					logLevel: cmd.log_level ?? run.logLevel,
					offline: cmd.offline || run.offline,
					resources: cmd.open_resource ?? run.resources ?? [],
					customPageObjects: customPageObjectsPath ? { locatorsPath: customPageObjectsPath } : undefined,
					locale: cmd.locale ?? run.locale,
					hiddenWindow: cmd.hidden_window || run.hiddenWindow,
				},
			);
		}),
	);

// Only parse argv when running as the CLI binary, not when imported (e.g. in unit tests)
if (require.main === module) {
	program.parse(process.argv);
}

function withErrors(command: (...args: any[]) => Promise<void>) {
	return async (...args: any[]) => {
		try {
			await command(...args);
		} catch (err) {
			if (err instanceof Error) {
				console.log(err.stack);
			} else {
				console.log(err);
			}
			process.exitCode = 1;
		}
	};
}

/**
 * Storage, release type and VS Code version with setup-and-run's precedence:
 * CLI option, then the config's setup section, then its run section. Shared
 * by setup-and-run and resolve, so resolve always reports what setup-and-run uses.
 */
function setupAndRunTarget(cmd: { storage?: string; type?: string; code_version?: string }, cfg: ExTesterConfig) {
	const setup = cfg.setup ?? {};
	const run = cfg.run ?? {};
	return {
		storage: cmd.storage ?? setup.storage ?? run.storage,
		type: codeStream(cmd.type ?? setup.type ?? run.type),
		vscodeVersion: cmd.code_version ?? setup.vscodeVersion ?? run.vscodeVersion,
	};
}

function codeStream(stream: string | undefined) {
	const envType = process.env.CODE_TYPE;
	let type = stream;

	if (!type && envType) {
		type = envType;
	}
	if (type?.toLowerCase() === 'insider') {
		return ReleaseQuality.Insider;
	}
	return ReleaseQuality.Stable;
}
