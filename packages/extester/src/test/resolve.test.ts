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
import * as childProcess from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { ExTester, ReleaseQuality, VSCODE_VERSION_MAX, VSCODE_VERSION_MIN } from '../extester';
import { CodeUtil } from '../util/codeUtil';
import { DriverUtil } from '../util/driverUtil';

// The VS Code update service, stubbed: the streams list different version numbers
const STABLE = ['1.150.0', VSCODE_VERSION_MAX, '1.148.0', VSCODE_VERSION_MIN];
const INSIDER = ['1.151.0-insider'];

describe('ExTester.resolveSetup', () => {
	let storage: string;
	let savedCodeVersion: string | undefined;
	const original = CodeUtil.prototype.getVSCodeVersions;

	beforeEach(async () => {
		storage = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-resolve-'));
		savedCodeVersion = process.env.CODE_VERSION;
		delete process.env.CODE_VERSION;
		CodeUtil.prototype.getVSCodeVersions = async function (this: CodeUtil) {
			return this.getReleaseType() === ReleaseQuality.Insider ? INSIDER : STABLE;
		};
	});

	afterEach(async () => {
		CodeUtil.prototype.getVSCodeVersions = original;
		if (savedCodeVersion === undefined) {
			delete process.env.CODE_VERSION;
		} else {
			process.env.CODE_VERSION = savedCodeVersion;
		}
		await fs.remove(storage);
	});

	it('resolves max, min and latest', async () => {
		const extest = new ExTester(storage);
		assert.strictEqual((await extest.resolveSetup('max')).vscodeVersion, VSCODE_VERSION_MAX);
		assert.strictEqual((await extest.resolveSetup('min')).vscodeVersion, VSCODE_VERSION_MIN);
		assert.strictEqual((await extest.resolveSetup('latest')).vscodeVersion, '1.150.0');
	});

	it('resolves latest when no version is requested, and says so', async () => {
		const resolved = await new ExTester(storage).resolveSetup();
		assert.strictEqual(resolved.vscodeVersion, '1.150.0');
		assert.strictEqual(resolved.requestedVersion, null);
	});

	it('keeps an explicit version and reports what was requested', async () => {
		const resolved = await new ExTester(storage).resolveSetup('1.148.0');
		assert.strictEqual(resolved.vscodeVersion, '1.148.0');
		assert.strictEqual(resolved.requestedVersion, '1.148.0');
	});

	it('rejects a version the stream does not have, as the download would', async () => {
		await assert.rejects(new ExTester(storage).resolveSetup('1.999.0'), /1\.999\.0 is not available in stable stream/);
		await assert.rejects(new ExTester(storage, ReleaseQuality.Insider).resolveSetup('max'), /is not available in insider stream/);
	});

	it('lets CODE_VERSION win over the requested version, as downloads do', async () => {
		process.env.CODE_VERSION = 'min';
		const resolved = await new ExTester(storage).resolveSetup('max');
		assert.strictEqual(resolved.vscodeVersion, VSCODE_VERSION_MIN);
		assert.strictEqual(resolved.requestedVersion, 'min');
	});

	it('reports the folders setup uses, without creating them', async () => {
		const resolved = await new ExTester(path.join(storage, 'res'), ReleaseQuality.Insider).resolveSetup('latest');
		assert.strictEqual(resolved.vscodeVersion, '1.151.0-insider');
		assert.strictEqual(resolved.type, ReleaseQuality.Insider);
		assert.strictEqual(resolved.storage, path.join(storage, 'res'));
		assert.ok(resolved.codeFolder.startsWith(resolved.storage + path.sep), resolved.codeFolder);
		assert.ok(/insider/i.test(path.basename(resolved.codeFolder)), resolved.codeFolder);
		assert.strictEqual(resolved.chromeDriverFolder, new DriverUtil(resolved.storage).getChromeDriverFolder());
		assert.strictEqual(fs.existsSync(resolved.storage), false);
	});
});

describe('extest resolve', () => {
	let project: string;
	let preload: string;
	const cli = path.resolve(__dirname, '..', 'cli.js');

	beforeEach(async () => {
		project = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-resolve-cli-'));
		// the CLI runs in a child process, so the update service is stubbed there
		preload = path.join(project, 'stub-versions.js');
		await fs.writeFile(
			preload,
			`const { CodeUtil } = require(${JSON.stringify(path.resolve(__dirname, '..', 'util', 'codeUtil.js'))});
CodeUtil.prototype.getVSCodeVersions = async function () {
	return this.getReleaseType() === 'insider' ? ${JSON.stringify(INSIDER)} : ${JSON.stringify(STABLE)};
};`,
		);
	});

	afterEach(async () => {
		await fs.remove(project);
	});

	// CODE_VERSION and CODE_TYPE win over the options under test: keep the caller's shell values out of the CLI
	function cliEnv() {
		const env = { ...process.env };
		delete env.CODE_VERSION;
		delete env.CODE_TYPE;
		return env;
	}

	function resolve(...args: string[]) {
		const out = childProcess.execFileSync(process.execPath, ['-r', preload, cli, 'resolve', ...args], { cwd: project, env: cliEnv(), encoding: 'utf8' });
		return JSON.parse(out);
	}

	it('prints the resolved setup as JSON with setup-and-run precedence', async () => {
		await fs.writeJSON(path.join(project, 'extester.config.json'), { setup: { vscodeVersion: 'min', storage: './res' }, run: { type: 'insider' } });
		const resolved = resolve('-t', 'stable');
		assert.strictEqual(resolved.requestedVersion, 'min');
		assert.strictEqual(resolved.vscodeVersion, VSCODE_VERSION_MIN);
		assert.strictEqual(resolved.type, 'stable');
		// the config's relative storage is resolved against the config's folder
		assert.strictEqual(path.basename(resolved.storage), 'res');
		assert.strictEqual(path.basename(path.dirname(resolved.storage)), path.basename(project));
	});

	it('uses --default_version only when nothing else sets a version', async () => {
		assert.strictEqual(resolve('--default_version', 'max').vscodeVersion, VSCODE_VERSION_MAX);
		assert.strictEqual(resolve('--default_version', 'max', '-c', 'min').vscodeVersion, VSCODE_VERSION_MIN);
		await fs.writeJSON(path.join(project, 'extester.config.json'), { run: { vscodeVersion: 'min' } });
		assert.strictEqual(resolve('--default_version', 'max').vscodeVersion, VSCODE_VERSION_MIN);
	});

	it('ignores --default_version for insider, which defaults to latest', async () => {
		const resolved = resolve('--default_version', 'max', '-t', 'insider');
		assert.strictEqual(resolved.requestedVersion, null);
		assert.strictEqual(resolved.vscodeVersion, '1.151.0-insider');
	});

	it('fails for a version the stream does not have', () => {
		const result = childProcess.spawnSync(process.execPath, ['-r', preload, cli, 'resolve', '-c', '1.999.0'], {
			cwd: project,
			env: cliEnv(),
			encoding: 'utf8',
		});
		assert.strictEqual(result.status, 1);
		assert.match(result.stdout + result.stderr, /1\.999\.0 is not available in stable stream/);
	});
});
