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
import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { pathToFileURL } from 'url';
import { promisify } from 'util';
import { normalizeBundleSourceMaps, resolveWebpackSource } from '../util/coverage';

const run = promisify(execFile);

/** Webpack-built bundles of a small extension, see its README. */
const FIXTURE = path.resolve(__dirname, '..', '..', 'test-fixtures', 'coverage-webpack');
const COVERAGE_MODULE = path.resolve(__dirname, '..', 'util', 'coverage');

/** Loads a bundle the way the extension host does and activates it. Argument: path of the bundle. */
const HOST = `require(process.argv[1]).activate();`;

/**
 * Writes the report of the V8 coverage files in a folder with ExTester's `Coverage`, from the working
 * directory. Arguments: path of the coverage module, folder with the V8 coverage files.
 */
const REPORT = `
const fs = require('fs');
const path = require('path');
const [coverageModule, v8Dir] = process.argv.slice(1);
const { Coverage } = require(coverageModule);
(async () => {
	const coverage = new Coverage();
	for (const file of fs.readdirSync(v8Dir)) fs.copyFileSync(path.join(v8Dir, file), path.join(coverage.targetDir, file));
	await coverage.loadConfig();
	await coverage.write();
})();
`;

describe('Coverage of bundled extensions (#1463)', function () {
	this.timeout(60000);
	let project: string;

	beforeEach(async () => {
		project = fs.realpathSync(await fs.mkdtemp(path.join(os.tmpdir(), 'extest-coverage-')));
	});

	afterEach(async () => {
		await fs.remove(project);
	});

	describe('resolveWebpackSource', () => {
		beforeEach(async () => {
			await fs.outputFile(path.join(project, 'src', 'extension.ts'), '');
		});

		const bundle = () => path.join(project, 'dist', 'extension.js');
		const url = (...parts: string[]) => pathToFileURL(path.join(project, ...parts)).href;

		it('resolves the default webpack module path against the project', () => {
			assert.strictEqual(resolveWebpackSource('webpack://my-ext/./src/extension.ts', project, bundle()), url('src', 'extension.ts'));
		});

		it('drops the loader query webpack appends to the path', () => {
			assert.strictEqual(resolveWebpackSource('webpack://my-ext/./src/extension.ts?a1b2', project, bundle()), url('src', 'extension.ts'));
		});

		it('takes an absolute resource path as it is', () => {
			const absolute = path.join(project, 'src', 'extension.ts');
			assert.strictEqual(resolveWebpackSource(`webpack://my-ext/${absolute}`, project, bundle()), url('src', 'extension.ts'));
		});

		it('leaves webpack runtime modules and missing files alone', () => {
			assert.strictEqual(resolveWebpackSource('webpack://my-ext/webpack/bootstrap', project, bundle()), undefined);
			assert.strictEqual(resolveWebpackSource('webpack://my-ext/external commonjs "vscode"', project, bundle()), undefined);
			assert.strictEqual(resolveWebpackSource('webpack://my-ext/./src/missing.ts', project, bundle()), undefined);
		});

		it('leaves sources that are not webpack URLs alone', () => {
			assert.strictEqual(resolveWebpackSource('../src/extension.ts', project, bundle()), undefined);
		});
	});

	describe('normalizeBundleSourceMaps', () => {
		it('adds the .map file of a bundle built without a sourceMappingURL comment', async () => {
			await fs.copy(path.join(FIXTURE, 'bundle-hidden'), path.join(project, 'dist'));
			await fs.copy(path.join(FIXTURE, 'src'), path.join(project, 'src'));
			const script = pathToFileURL(path.join(project, 'dist', 'extension.js')).href;
			const coverage = { result: [{ url: script }] };

			assert.ok(normalizeBundleSourceMaps(coverage, project));

			const sources = (coverage as any)['source-map-cache'][script].data.sources as string[];
			assert.ok(sources.includes(pathToFileURL(path.join(project, 'src', 'extension.ts')).href), sources.join(', '));
		});

		it('does not touch scripts outside the project', async () => {
			const outside = fs.realpathSync(await fs.mkdtemp(path.join(os.tmpdir(), 'extest-outside-')));
			try {
				await fs.copy(path.join(FIXTURE, 'bundle-hidden'), outside);
				const script = pathToFileURL(path.join(outside, 'extension.js')).href;
				const coverage = {
					result: [{ url: script }],
					'source-map-cache': { [script]: { data: { sources: ['webpack://x/./src/extension.ts'] } } },
				};
				assert.strictEqual(normalizeBundleSourceMaps(coverage, project), false);
				assert.deepStrictEqual(coverage['source-map-cache'][script].data.sources, ['webpack://x/./src/extension.ts']);
			} finally {
				await fs.remove(outside);
			}
		});

		it('keeps a source map Node already found', async () => {
			await fs.copy(path.join(FIXTURE, 'bundle-hidden'), path.join(project, 'dist'));
			const script = pathToFileURL(path.join(project, 'dist', 'extension.js')).href;
			const coverage = { result: [{ url: script }], 'source-map-cache': { [script]: { data: { sources: ['../src/a.ts'] } } } };
			assert.strictEqual(normalizeBundleSourceMaps(coverage, project), false);
			assert.deepStrictEqual(coverage['source-map-cache'][script].data.sources, ['../src/a.ts']);
		});
	});

	describe('Coverage report', () => {
		/**
		 * Copies the sources and one bundle of the fixture into the project, runs the bundle with
		 * V8 coverage on and writes the report, and returns the Istanbul JSON report.
		 */
		async function report(bundle: string): Promise<Record<string, any>> {
			await fs.copy(path.join(FIXTURE, 'src'), path.join(project, 'src'));
			await fs.copy(path.join(FIXTURE, bundle), path.join(project, 'dist'));
			await fs.writeJson(path.join(project, '.c8rc.json'), { reporter: ['json'], 'report-dir': path.join(project, 'coverage') });
			const v8Dir = path.join(project, 'v8');
			await run(process.execPath, ['-e', HOST, path.join(project, 'dist', 'extension.js')], {
				cwd: project,
				env: { ...process.env, NODE_V8_COVERAGE: v8Dir },
			});
			await run(process.execPath, ['-e', REPORT, COVERAGE_MODULE, v8Dir], { cwd: project, env: { ...process.env, NODE_V8_COVERAGE: '' } });
			return fs.readJson(path.join(project, 'coverage', 'coverage-final.json'));
		}

		/** Line numbers with statements that never ran. */
		function uncoveredLines(file: any): number[] {
			const lines = Object.entries(file.s as Record<string, number>)
				.filter(([, count]) => count === 0)
				.map(([id]) => file.statementMap[id].start.line as number);
			return [...new Set(lines)].sort((a, b) => a - b);
		}

		for (const bundle of ['bundle-default', 'bundle-hidden']) {
			it(`maps ${bundle} back to the TypeScript sources`, async () => {
				const result = await report(bundle);
				const extension = path.join(project, 'src', 'extension.ts');
				const greet = path.join(project, 'src', 'greet.ts');

				// only the sources: no bundle, no webpack runtime modules
				assert.deepStrictEqual(Object.keys(result).sort(), [extension, greet].sort());
				// `neverCalled` (lines 7-12) never ran, `activate` did
				assert.deepStrictEqual(
					uncoveredLines(result[extension]).filter((line) => line < 7),
					[],
				);
				assert.ok(
					uncoveredLines(result[extension]).some((line) => line >= 7 && line <= 12),
					JSON.stringify(uncoveredLines(result[extension])),
				);
			});
		}
	});
});
