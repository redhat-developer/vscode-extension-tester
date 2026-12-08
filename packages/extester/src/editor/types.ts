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

/**
 * The editor adapter layer. ExTester tests extensions in VS Code or in an editor built on it.
 * Everything that differs between editors sits behind these interfaces:
 *
 * - an {@link EditorProfile} says what an editor is (how to recognize it, which VS Code it is
 *   built on, its settings);
 * - an {@link EditorDistribution} says how ExTester downloads it, for editors it may download;
 * - an {@link EditorSource} provides the editor of a run: downloaded, or installed by the user;
 * - an {@link EditorInstallation} describes the editor a run uses: plain data that the rest of
 *   ExTester reads.
 *
 * Nothing outside this folder needs to know which editor it is working with.
 */

/** Release stream of an editor */
export enum ReleaseQuality {
	Stable = 'stable',
	Insider = 'insider',
}

/** The fields of an editor's `product.json` that ExTester reads */
export interface ProductJson {
	nameShort?: string;
	nameLong?: string;
	applicationName?: string;
	dataFolderName?: string;
	urlProtocol?: string;
	quality?: string;
	/** The editor's version, in editors that record it in product.json (VS Code keeps it in package.json) */
	version?: string;
	/** VS Code version an editor is built on, in editors that number their own releases */
	vscodeVersion?: string;
	extensionsGallery?: { serviceUrl?: string };
}

/** Where extensions installed by ID come from */
export type ExtensionGallery = 'Visual Studio Marketplace' | 'Open VSX' | 'custom' | 'none';

/** Runtime components bundled in an editor */
export type RuntimeComponent = 'chromium' | 'electron';

/**
 * An editor on disk, resolved for a run. Plain data: it can be logged, printed by
 * `extest resolve` and passed to another process as JSON.
 */
export interface EditorInstallation {
	/** Id of the {@link EditorProfile} that describes the editor */
	profileId: string;
	/** Name for logs */
	displayName: string;
	/** Installation root: the `.app` bundle on macOS, the folder with the executable elsewhere */
	root: string;
	/** The Electron executable ChromeDriver launches */
	executablePath: string;
	/** VS Code's `out/cli.js`, run with ELECTRON_RUN_AS_NODE to manage extensions */
	cliPath: string;
	/** The editor's `product.json` */
	product: ProductJson;
	/** The editor's own version */
	editorVersion: string;
	/** VS Code version the editor is built on: picks locators and default settings */
	baseVersion: string;
	quality: ReleaseQuality;
	/** Where extensions installed by ID come from */
	gallery: ExtensionGallery;
}

/** A version as the user asked for it and as it resolved, in one release stream */
export interface VersionRequest {
	/** As asked for: `latest` or a version number */
	requested: string;
	/** The version `requested` stands for, e.g. `1.149.0` or `1.150.0-insider` for `latest` */
	resolved: string;
	quality: ReleaseQuality;
}

/** How ExTester downloads an editor. Only editors whose terms allow it have one. */
export interface EditorDistribution {
	/** Versions of a release stream, newest first */
	versions(quality: ReleaseQuality): Promise<string[]>;
	/** Folder the editor unpacks to inside the storage folder */
	installFolder(storage: string, quality: ReleaseQuality): string;
	/**
	 * Download and unpack a version into {@link installFolder}. The download asks for
	 * `requested`; the cached archive is named after `resolved`, so `latest` is never cached
	 * under its own name.
	 */
	download(version: VersionRequest, storage: string, noCache: boolean): Promise<void>;
	/** Version of a bundled runtime component, looked up without the binary (e.g. in a manifest) */
	componentVersion?(component: RuntimeComponent, version: VersionRequest, storage: string): Promise<string | undefined>;
}

/**
 * What ExTester knows about one editor. A profile has no state: implement it once per editor,
 * usually by extending {@link BaseEditorProfile}, and register it in an {@link EditorRegistry}.
 */
export interface EditorProfile {
	/** Id used by `--editor` */
	readonly id: string;
	/** Name for logs */
	readonly displayName: string;
	/** How ExTester downloads the editor; absent when it has to be installed */
	readonly distribution?: EditorDistribution;
	/** Whether a `product.json` belongs to this editor */
	matches(product: ProductJson): boolean;
	/** VS Code version the editor is built on, read from its product.json and package.json version */
	baseVersion(product: ProductJson, packageVersion: string | undefined): string | undefined;
	/** Default install locations on a platform, `~` and `%VAR%` not yet expanded */
	installLocations(platform: NodeJS.Platform): string[];
	/** Settings over ExTester's defaults (and under the user's own) */
	settings(baseVersion: string): Record<string, unknown>;
	/** Arguments added to every launch */
	launchArgs(baseVersion: string): string[];
}

/**
 * Provides the editor a run uses: ExTester downloads it ({@link DownloadSource}) or the user
 * installed it ({@link InstalledSource}). CodeUtil asks its source and never checks which
 * kind it has.
 */
export interface EditorSource {
	readonly profile: EditorProfile;
	readonly quality: ReleaseQuality;
	/** Installation root: the `.app` bundle on macOS, the folder with the executable elsewhere */
	readonly root: string;
	/** The Electron executable; may be resolved only once the editor is on disk */
	executablePath(): string;
	/** The editor's `out/cli.js` */
	cliPath(): string;
	/** Versions this source can provide, newest first */
	versions(): Promise<string[]>;
	/**
	 * The VS Code version a requested version stands for: `latest` is the newest available.
	 * @param offline resolve without network: `latest` is the version on disk
	 * @throws when the source cannot provide the version
	 */
	resolveVersion(requested: string, offline?: boolean): Promise<string>;
	/** Make the editor ready on disk: download it when needed */
	prepare(requested: string, noCache: boolean): Promise<void>;
	/**
	 * The VS Code version of the editor on disk now, without network.
	 * @throws when the editor is not there
	 */
	currentVersion(): string;
	/** Version of a bundled runtime component, looked up without the binary; undefined when the source cannot tell */
	componentVersion(component: RuntimeComponent, version: VersionRequest): Promise<string | undefined>;
	/** Extensions folder to use when the user names none; undefined for the editor's default */
	defaultExtensionsDir(storage: string): string | undefined;
	/** Environment that makes another CodeUtil in the same run (e.g. in VSBrowser) pick the same editor */
	runEnvironment(): Record<string, string>;
	/** The installed editor this source provides; undefined for one ExTester downloads */
	installedEditor(): EditorInstallation | undefined;
	/** One line for logs, e.g. `VSCodium 1.143.17232 (VS Code 1.143.1) at /usr/share/codium` */
	describe(): string;
}
