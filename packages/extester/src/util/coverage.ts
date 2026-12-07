/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

/*---------------------------------------------------------
 * Modified for vscode-extension-tester
 *--------------------------------------------------------*/

import { Report } from 'c8';
import { randomUUID } from 'crypto';
import { promises as fs, existsSync, mkdirSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, isAbsolute, join, relative, resolve } from 'path';
import { fileURLToPath, pathToFileURL } from 'url';

/** A source map entry Node writes to the `source-map-cache` of a V8 coverage file. */
interface SourceMapCacheEntry {
	lineLengths?: number[];
	data?: { sources?: string[]; sourceRoot?: string; [key: string]: unknown } | null;
	url?: string | null;
}

/** The parts of a V8 coverage file (written through `NODE_V8_COVERAGE`) this module reads. */
interface V8CoverageFile {
	result?: { url: string }[];
	'source-map-cache'?: Record<string, SourceMapCacheEntry>;
	[key: string]: unknown;
}

const WEBPACK_SOURCE = /^webpack:\/\/[^/]*\/(.*)$/;

/**
 * Turns a webpack module URL (`webpack://<namespace>/<resource path>?<loaders>`, the default
 * `output.devtoolModuleFilenameTemplate`) into a `file://` URL of the source on disk.
 *
 * The resource path is relative to webpack's `context`, which is the project folder unless
 * the config says otherwise. c8 would resolve it against the folder of the bundle instead
 * (`dist/<namespace>/src/...`), where no file exists, which makes the report useless.
 * Webpack's own runtime modules (`webpack/bootstrap`, `external "vscode"`) have no file on disk
 * and are returned unchanged.
 *
 * @param source a `sources` entry of the source map
 * @param projectDir the folder the extension is developed in (the working directory of the run)
 * @param bundleFile path of the bundle the source map belongs to
 * @returns the `file://` URL of the source, or `undefined` when it is not a webpack URL of a file on disk
 */
export function resolveWebpackSource(source: string, projectDir: string, bundleFile: string): string | undefined {
	const match = WEBPACK_SOURCE.exec(source);
	if (!match) {
		return undefined;
	}
	const resourcePath = match[1].replace(/\?.*$/, '');
	if (!resourcePath) {
		return undefined;
	}
	// `[absolute-resource-path]` templates give `webpack://<namespace>//abs/path` or `webpack:///C:/abs/path`
	const candidates = isAbsolute(resourcePath) || /^[a-zA-Z]:[\\/]/.test(resourcePath) ? [resourcePath] : [];
	// Otherwise the path is relative to the webpack context: the project, or a folder between it and the bundle.
	candidates.push(resolve(projectDir, resourcePath));
	for (let dir = dirname(bundleFile); dir !== projectDir && isInside(dir, projectDir); dir = dirname(dir)) {
		candidates.push(resolve(dir, resourcePath));
	}
	const found = candidates.find((candidate) => existsSync(candidate));
	return found ? pathToFileURL(found).href : undefined;
}

function isInside(file: string, dir: string): boolean {
	const rel = relative(dir, file);
	return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Makes bundled extensions (webpack, esbuild) map back to their sources before c8 reads the
 * V8 coverage files Node wrote during the run. Changes the file in place and returns whether
 * anything changed.
 *
 * - A bundle built with `devtool: 'hidden-source-map'` (what `vscode:prepublish` scripts often
 *   use) has a `.map` file next to it but no `sourceMappingURL` comment, so Node does not put it
 *   into the `source-map-cache` and c8 reports the minified bundle. The `.map` file is added here.
 * - `webpack://` sources are rewritten to the files on disk, see {@link resolveWebpackSource}.
 *
 * Only scripts inside `projectDir` are touched.
 *
 * @param coverage a parsed V8 coverage file
 * @param projectDir the folder the extension is developed in (the working directory of the run)
 */
export function normalizeBundleSourceMaps(coverage: V8CoverageFile, projectDir: string): boolean {
	let changed = false;
	const cache = coverage['source-map-cache'] ?? {};
	for (const script of coverage.result ?? []) {
		const file = toPath(script.url);
		if (!file || !isInside(file, projectDir) || cache[script.url] || !existsSync(`${file}.map`)) {
			continue;
		}
		try {
			const data = JSON.parse(readFileSync(`${file}.map`, 'utf-8'));
			if (Array.isArray(data?.sources)) {
				cache[script.url] = { data, url: pathToFileURL(`${file}.map`).href };
				changed = true;
			}
		} catch {
			// not a usable source map; c8 reports the bundle as it is
		}
	}

	for (const [url, entry] of Object.entries(cache)) {
		const file = toPath(url);
		const sources = entry?.data?.sources;
		if (!file || !isInside(file, projectDir) || !Array.isArray(sources)) {
			continue;
		}
		const data = entry.data!;
		// a `webpack://<namespace>/` sourceRoot is joined with each source the way c8 would
		const root = typeof data.sourceRoot === 'string' && data.sourceRoot.startsWith('webpack://') ? data.sourceRoot.replace(/\/?$/, '/') : '';
		let rewritten = false;
		data.sources = sources.map((source) => {
			const resolved = typeof source === 'string' ? resolveWebpackSource(`${root}${source}`, projectDir, file) : undefined;
			if (resolved) {
				rewritten = true;
				return resolved;
			}
			return source;
		});
		if (rewritten && root) {
			data.sourceRoot = '';
		}
		changed ||= rewritten;
	}

	if (changed) {
		coverage['source-map-cache'] = cache;
	}
	return changed;
}

function toPath(url: string): string | undefined {
	try {
		return url.startsWith('file://') ? fileURLToPath(url) : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Manages collecting coverage data from test runs. All runs, regardless of
 * platform, expect coverage data given in the V8 coverage format. We then
 * use c8 to convert it to the common Istanbul format and represent it with
 * a variety of reporters.
 */
export class Coverage {
	public readonly targetDir = join(tmpdir(), `vsc-coverage-${randomUUID()}`);
	private userOptions: any;

	constructor() {
		mkdirSync(this.targetDir, { recursive: true });
	}

	public async loadConfig() {
		// Read nyc/c8 JSON configuration file for reading user-defined coverage report options.
		const mod = await import('find-up');
		const config = mod.findUpSync(['.c8rc', '.c8rc.json', '.nycrc', '.nycrc.json']);
		if (config) {
			try {
				const json = readFileSync(config).toString();
				this.userOptions = JSON.parse(json);
			} catch (err) {
				console.error(`An error was found in reading coverage configuration from ${config}`);
				throw err;
			}
		}
	}

	public async write() {
		const reportOptions: any = {
			reporter: ['text', 'html'],
			all: false,
			excludeNodeModules: true,
			include: [],
			exclude: [
				'coverage/**',
				'packages/*/test{,s}/**',
				'**/*.d.ts',
				'test{,s}/**',
				'test{,-*}.{js,cjs,mjs,ts,tsx,jsx}',
				'**/*{.,-}test.{js,cjs,mjs,ts,tsx,jsx}',
				'**/__tests__/**',
				'**/{ava,babel,nyc}.config.{js,cjs,mjs}',
				'**/jest.config.{js,cjs,mjs,ts}',
				'**/{karma,rollup,webpack}.config.js',
				'**/.{eslint,mocha}rc.{js,cjs}',
			],
			extension: ['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx'],
			// Apply include/exclude to the sources a bundle maps back to, so webpack's runtime
			// modules and bundled node_modules stay out of the report.
			excludeAfterRemap: true,
			skipFull: false,
			tempDirectory: this.targetDir,
			resolve: '',
			omitRelative: true,
			allowExternal: false,
		};

		if (this.userOptions) {
			Object.assign(reportOptions, this.userOptions);
			// These two options require special treatments.
			['report-dir', 'reports-dir'].forEach((key) => {
				if (this.userOptions[key]) {
					reportOptions['reportsDirectory'] = this.userOptions[key];
				}
			});
		}

		await this.normalizeSourceMaps(process.cwd());

		try {
			const report = new Report(reportOptions);

			// A hacky fix due to an outstanding bug in Istanbul's exclusion testing
			// code: its subdirectory checks are case-sensitive on Windows, but file
			// URIs might have mixed casing.
			//
			// Setting `relativePath: false` on the exclude bypasses this code path.
			//
			// https://github.com/istanbuljs/test-exclude/issues/43
			// https://github.com/istanbuljs/test-exclude/blob/a5b1d07584109f5f553ccef97de64c6cbfca4764/index.js#L91
			(report as any).exclude.relativePath = false;

			await report.run();
		} catch (e) {
			// throw new CliExpectedError(
			throw new Error(`Coverage report generated failed, please file an issue with original reports located in ${this.targetDir}:\n\n${e}`);
		}

		await fs.rm(this.targetDir, { recursive: true, force: true });
	}

	/**
	 * Runs {@link normalizeBundleSourceMaps} over every V8 coverage file of the run.
	 * @param projectDir the folder the extension is developed in
	 */
	private async normalizeSourceMaps(projectDir: string): Promise<void> {
		for (const name of await fs.readdir(this.targetDir)) {
			if (!name.endsWith('.json')) {
				continue;
			}
			const file = join(this.targetDir, name);
			try {
				const coverage = JSON.parse(await fs.readFile(file, 'utf-8')) as V8CoverageFile;
				if (normalizeBundleSourceMaps(coverage, projectDir)) {
					await fs.writeFile(file, JSON.stringify(coverage));
				}
			} catch {
				// c8 skips files it cannot read too
			}
		}
	}
}
