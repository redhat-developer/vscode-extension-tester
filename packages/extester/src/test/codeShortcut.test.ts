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
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { createCodeShortcut } from '../util/codeShortcut';

describe('createCodeShortcut (#2006)', function () {
	let root: string;
	let codeFolder: string;
	let bin: string;
	let warn: typeof console.warn;
	let warnings: string[];

	beforeEach(async function () {
		root = await fs.mkdtemp(path.join(os.tmpdir(), 'extest-shortcut-test-'));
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

	it('launches the binary through a link in a new temporary folder', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin);
		try {
			assert.notStrictEqual(shortcut.binPath, bin);
			assert.ok(path.basename(path.dirname(path.dirname(path.dirname(path.dirname(shortcut.binPath))))).startsWith('extest-code-'));
			assert.strictEqual(fs.realpathSync(shortcut.binPath), fs.realpathSync(bin));
		} finally {
			await shortcut.dispose();
		}
	});

	it('gives every run its own link, so a leftover extest-code directory does not matter', async function () {
		const leftover = path.join(os.tmpdir(), 'extest-code');
		const hadLeftover = await fs.pathExists(leftover);
		if (!hadLeftover) {
			await fs.ensureDir(leftover);
		}
		const first = await createCodeShortcut(codeFolder, bin);
		const second = await createCodeShortcut(codeFolder, bin);
		try {
			assert.notStrictEqual(first.binPath, bin);
			assert.notStrictEqual(second.binPath, bin);
			assert.notStrictEqual(first.binPath, second.binPath);
			assert.deepStrictEqual(warnings, []);
		} finally {
			await first.dispose();
			await second.dispose();
			if (!hadLeftover) {
				await fs.remove(leftover);
			}
		}
	});

	it('removes only the link, never VS Code itself', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin);
		const linkDir = path.dirname(path.dirname(path.dirname(path.dirname(shortcut.binPath))));
		await shortcut.dispose();
		assert.ok(!(await fs.pathExists(linkDir)));
		assert.ok(await fs.pathExists(bin));
		assert.deepStrictEqual(warnings, []);
	});

	it('does not throw when the link is already gone', async function () {
		const shortcut = await createCodeShortcut(codeFolder, bin);
		await fs.remove(path.dirname(path.dirname(path.dirname(path.dirname(shortcut.binPath)))));
		await shortcut.dispose();
		assert.deepStrictEqual(warnings, []);
	});

	it('falls back to the original binary when it is not inside the VS Code folder', async function () {
		const other = path.join(root, 'elsewhere', 'code');
		const shortcut = await createCodeShortcut(codeFolder, other);
		assert.strictEqual(shortcut.binPath, other);
		await shortcut.dispose();
	});

	it('falls back to the original binary and leaves nothing behind when the link cannot be made', async function () {
		const before = (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith('extest-code-'));
		const shortcut = await createCodeShortcut(path.join(root, 'missing\0folder'), path.join(root, 'missing\0folder', 'bin'));
		const after = (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith('extest-code-'));
		assert.strictEqual(shortcut.binPath, path.join(root, 'missing\0folder', 'bin'));
		assert.deepStrictEqual(after, before);
		assert.strictEqual(warnings.length, 1);
		await shortcut.dispose();
	});
});
