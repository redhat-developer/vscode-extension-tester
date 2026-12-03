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

import * as fs from 'fs-extra';
import * as os from 'node:os';
import * as path from 'node:path';

/**
 * A short symlinked path to the VS Code folder, used to launch VS Code on macOS.
 */
export interface CodeShortcut {
	/** The binary to launch: through the link, or the original binary when no link was made. */
	readonly binPath: string;
	/** Removes what this run created. Never throws. */
	dispose(): Promise<void>;
}

const PREFIX = 'extest-code-';

/**
 * Links the VS Code folder from a new, private temporary folder and returns the binary path through that link.
 *
 * Every run gets its own folder (`$TMPDIR/extest-code-XXXXXX/code`), so a leftover file or directory, or
 * a concurrent run, can no longer make the link fail or make teardown delete something it did not create
 * (#2006). If the link cannot be made, the original binary is used and nothing is left behind.
 *
 * @param codeFolder the folder VS Code was unpacked to
 * @param bin the VS Code binary inside that folder
 */
export async function createCodeShortcut(codeFolder: string, bin: string): Promise<CodeShortcut> {
	const relative = path.relative(codeFolder, bin);
	if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
		return { binPath: bin, dispose: () => Promise.resolve() };
	}

	let dir: string;
	try {
		dir = await fs.mkdtemp(path.join(os.tmpdir(), PREFIX));
	} catch (err) {
		return noShortcut(bin, err);
	}

	const link = path.join(dir, 'code');
	try {
		await fs.symlink(codeFolder, link, 'dir');
	} catch (err) {
		await removeShortcut(dir);
		return noShortcut(bin, err);
	}
	return { binPath: path.join(link, relative), dispose: () => removeShortcut(dir) };
}

function noShortcut(bin: string, err: unknown): CodeShortcut {
	console.warn(`Could not create a temporary link to VS Code, launching ${bin} directly: ${errorMessage(err)}`);
	return { binPath: bin, dispose: () => Promise.resolve() };
}

async function removeShortcut(dir: string): Promise<void> {
	try {
		// removes the link itself, never the VS Code folder it points to
		await fs.remove(dir);
	} catch (err) {
		console.warn(`Could not remove the temporary link to VS Code ${dir}: ${errorMessage(err)}`);
	}
}

function errorMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
