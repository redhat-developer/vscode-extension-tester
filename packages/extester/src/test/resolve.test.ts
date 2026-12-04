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
import { DriverUtil } from '../util/driverUtil';

describe('ExTester.resolveSetup', () => {
	let storage: string;
	let savedCodeVersion: string | undefined;

	beforeEach(async () => {
		storage = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-resolve-'));
		savedCodeVersion = process.env.CODE_VERSION;
		delete process.env.CODE_VERSION;
	});

	afterEach(async () => {
		if (savedCodeVersion === undefined) {
			delete process.env.CODE_VERSION;
		} else {
			process.env.CODE_VERSION = savedCodeVersion;
		}
		await fs.remove(storage);
	});

	it('resolves max and min to the supported versions', async () => {
		const extest = new ExTester(storage);
		assert.strictEqual((await extest.resolveSetup('max')).vscodeVersion, VSCODE_VERSION_MAX);
		assert.strictEqual((await extest.resolveSetup('min')).vscodeVersion, VSCODE_VERSION_MIN);
	});

	it('keeps an explicit version and reports what was requested', async () => {
		const resolved = await new ExTester(storage).resolveSetup('1.148.0');
		assert.strictEqual(resolved.vscodeVersion, '1.148.0');
		assert.strictEqual(resolved.requestedVersion, '1.148.0');
	});

	it('lets CODE_VERSION win over the requested version, as downloads do', async () => {
		process.env.CODE_VERSION = 'min';
		const resolved = await new ExTester(storage).resolveSetup('max');
		assert.strictEqual(resolved.vscodeVersion, VSCODE_VERSION_MIN);
		assert.strictEqual(resolved.requestedVersion, 'min');
	});

	it('reports the folders setup uses, without creating them', async () => {
		const resolved = await new ExTester(path.join(storage, 'res'), ReleaseQuality.Insider).resolveSetup('max');
		assert.strictEqual(resolved.type, ReleaseQuality.Insider);
		assert.strictEqual(resolved.storage, path.join(storage, 'res'));
		assert.ok(resolved.codeFolder.startsWith(resolved.storage + path.sep), resolved.codeFolder);
		assert.ok(/Insiders?/i.test(path.basename(resolved.codeFolder)), resolved.codeFolder);
		assert.strictEqual(resolved.chromeDriverFolder, new DriverUtil(resolved.storage).getChromeDriverFolder());
		assert.strictEqual(fs.existsSync(resolved.storage), false);
	});
});

describe('extest resolve', () => {
	it('uses --default_version only when nothing else sets a version', async () => {
		const project = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-resolve-cli-'));
		try {
			const cli = path.resolve(__dirname, '..', 'cli.js');
			const env = { ...process.env };
			delete env.CODE_VERSION;
			const run = (...args: string[]) =>
				JSON.parse(childProcess.execFileSync(process.execPath, [cli, 'resolve', ...args], { cwd: project, env, encoding: 'utf8' }));
			assert.strictEqual(run('--default_version', 'max').vscodeVersion, VSCODE_VERSION_MAX);
			assert.strictEqual(run('--default_version', 'max', '-c', 'min').vscodeVersion, VSCODE_VERSION_MIN);
			await fs.writeJSON(path.join(project, 'extester.config.json'), { run: { vscodeVersion: 'min' } });
			assert.strictEqual(run('--default_version', 'max').vscodeVersion, VSCODE_VERSION_MIN);
		} finally {
			await fs.remove(project);
		}
	});

	it('prints the resolved setup as JSON with setup-and-run precedence', async () => {
		const project = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-resolve-cli-'));
		try {
			await fs.writeJSON(path.join(project, 'extester.config.json'), { setup: { vscodeVersion: 'min', storage: './res' }, run: { type: 'insider' } });
			const cli = path.resolve(__dirname, '..', 'cli.js');
			const env = { ...process.env };
			delete env.CODE_VERSION;
			delete env.CODE_TYPE;
			const out = childProcess.execFileSync(process.execPath, [cli, 'resolve', '-t', 'stable'], { cwd: project, env, encoding: 'utf8' });
			const resolved = JSON.parse(out);
			assert.strictEqual(resolved.requestedVersion, 'min');
			assert.strictEqual(resolved.vscodeVersion, VSCODE_VERSION_MIN);
			assert.strictEqual(resolved.type, 'stable');
			// the config's relative storage is resolved against the config's folder
			assert.strictEqual(path.basename(resolved.storage), 'res');
			assert.strictEqual(path.basename(path.dirname(resolved.storage)), path.basename(project));
		} finally {
			await fs.remove(project);
		}
	});
});
