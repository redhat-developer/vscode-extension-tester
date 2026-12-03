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
import { spawnSync } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { createCodeShortcut } from '../util/codeShortcut';

describe('createCodeShortcut (#2006)', function () {
	let root: string;
	let tmpRoot: string;
	let codeFolder: string;
	let bin: string;
	let warn: typeof console.warn;
	let warnings: string[];

	before(function () {
		// the link is only used on macOS; a directory symlink on Windows needs Developer Mode or admin rights
		if (process.platform === 'win32') {
			this.skip();
		}
	});

	beforeEach(async function () {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-shortcut-test-'));
		tmpRoot = path.join(root, 'tmp');
		await fs.ensureDir(tmpRoot);
		codeFolder = path.join(root, 'VS Code storage', 'Visual Studio Code.app');
		bin = path.join(codeFolder, 'Contents', 'MacOS', 'Electron');
		await fs.outputFile(bin, 'binary');
		warnings = [];
		warn = console.warn;
		console.warn = (msg: string) => warnings.push(msg);
	});

	afterEach(async function () {
		console.warn = warn;
		await fs.remove(root);
	});

	async function linkFolders(): Promise<string[]> {
		return (await fs.readdir(tmpRoot)).filter((f) => f.startsWith('extest-code-'));
	}

	it('launches the binary through a link in a new temporary folder', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin, tmpRoot);
		try {
			const folders = await linkFolders();
			assert.strictEqual(folders.length, 1);
			assert.ok(folders[0].startsWith(`extest-code-${process.pid}-`));
			assert.strictEqual(shortcut.binPath, path.join(tmpRoot, folders[0], 'code', 'Contents', 'MacOS', 'Electron'));
			assert.strictEqual(fs.realpathSync(shortcut.binPath), fs.realpathSync(bin));
		} finally {
			await shortcut.dispose();
		}
	});

	it('gives every run its own link, so a leftover extest-code directory does not matter', async function () {
		await fs.ensureDir(path.join(tmpRoot, 'extest-code'));
		const first = await createCodeShortcut(codeFolder, bin, tmpRoot);
		const second = await createCodeShortcut(codeFolder, bin, tmpRoot);
		try {
			assert.notStrictEqual(first.binPath, bin);
			assert.notStrictEqual(second.binPath, bin);
			assert.notStrictEqual(first.binPath, second.binPath);
			assert.ok(await fs.pathExists(path.join(tmpRoot, 'extest-code')));
			assert.deepStrictEqual(warnings, []);
		} finally {
			await first.dispose();
			await second.dispose();
		}
	});

	it('removes only the link, never VS Code itself', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin, tmpRoot);
		await shortcut.dispose();
		assert.deepStrictEqual(await linkFolders(), []);
		assert.ok(await fs.pathExists(bin));
		assert.deepStrictEqual(warnings, []);
	});

	it('does not throw when the link is already gone', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin, tmpRoot);
		for (const folder of await linkFolders()) {
			await fs.remove(path.join(tmpRoot, folder));
		}
		await shortcut.dispose();
		assert.deepStrictEqual(warnings, []);
	});

	it('removes the folders of runs whose process is gone, and keeps those of live runs', async function () {
		const deadPid = spawnSync(process.execPath, ['-e', '']).pid;
		const stale = path.join(tmpRoot, `extest-code-${deadPid}-abc123`);
		const live = path.join(tmpRoot, `extest-code-${process.ppid}-abc123`);
		const own = path.join(tmpRoot, `extest-code-${process.pid}-abc123`);
		for (const folder of [stale, live, own]) {
			await fs.ensureDir(folder);
			await fs.symlink(codeFolder, path.join(folder, 'code'), 'dir');
		}
		const shortcut = await createCodeShortcut(codeFolder, bin, tmpRoot);
		try {
			assert.ok(!(await fs.pathExists(stale)));
			assert.ok(await fs.pathExists(live));
			assert.ok(await fs.pathExists(own));
			assert.ok(await fs.pathExists(bin));
			assert.deepStrictEqual(warnings, []);
		} finally {
			await shortcut.dispose();
		}
	});

	it('links a binary under a folder whose name starts with two dots', async function () {
		const dotted = path.join(codeFolder, '..Contents', 'code');
		await fs.outputFile(dotted, 'binary');
		const shortcut = await createCodeShortcut(codeFolder, dotted, tmpRoot);
		try {
			assert.notStrictEqual(shortcut.binPath, dotted);
			assert.strictEqual(fs.realpathSync(shortcut.binPath), fs.realpathSync(dotted));
		} finally {
			await shortcut.dispose();
		}
	});

	it('falls back to the original binary when it is not inside the VS Code folder', async function () {
		const other = path.join(root, 'elsewhere', 'code');
		const shortcut = await createCodeShortcut(codeFolder, other, tmpRoot);
		assert.strictEqual(shortcut.binPath, other);
		assert.deepStrictEqual(await linkFolders(), []);
		await shortcut.dispose();
	});

	it('falls back to the original binary and leaves nothing behind when the link cannot be made', async function () {
		const missing = path.join(root, 'missing\0folder');
		const shortcut = await createCodeShortcut(missing, path.join(missing, 'bin'), tmpRoot);
		assert.strictEqual(shortcut.binPath, path.join(missing, 'bin'));
		assert.deepStrictEqual(await linkFolders(), []);
		assert.strictEqual(warnings.length, 1);
		await shortcut.dispose();
	});
});
