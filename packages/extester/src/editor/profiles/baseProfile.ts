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

import { parseBaseVersion } from '../installation';
import { EditorDistribution, EditorProfile, ProductJson } from '../types';

/** Everything that defines a profile; {@link BaseEditorProfile} turns it into one */
export interface EditorProfileDefinition {
	id: string;
	displayName: string;
	/** Set only for editors ExTester may download */
	distribution?: EditorDistribution;
	/** `applicationName` values in product.json that identify the editor */
	applicationNames: string[];
	/** Default install locations per platform, `~` and `%VAR%` allowed */
	installLocations?: Partial<Record<NodeJS.Platform, string[]>>;
	/** Settings the editor needs on top of ExTester's defaults */
	settings?: Record<string, unknown>;
	/** Command line arguments the editor needs on top of ExTester's defaults */
	launchArgs?: string[];
}

/**
 * A profile built from a {@link EditorProfileDefinition}. Covers editors that differ from
 * VS Code only in data; an editor with special rules (another version scheme, version-dependent
 * settings) extends it and overrides the method that differs.
 */
export class BaseEditorProfile implements EditorProfile {
	readonly id: string;
	readonly displayName: string;
	readonly distribution?: EditorDistribution;

	constructor(protected readonly definition: EditorProfileDefinition) {
		this.id = definition.id;
		this.displayName = definition.displayName;
		this.distribution = definition.distribution;
	}

	matches(product: ProductJson): boolean {
		return product.applicationName !== undefined && this.definition.applicationNames.includes(product.applicationName);
	}

	/**
	 * The VS Code version, from the most specific source first: product.json `vscodeVersion`,
	 * then product.json `version` (editors built on VS Code keep the VS Code version there, e.g.
	 * `1.126.0+bob2.3.0`), then package.json, where Microsoft's builds keep it. package.json comes
	 * last because other editors may put their own version there (e.g. `2.3.0`).
	 */
	baseVersion(product: ProductJson, packageVersion: string | undefined): string | undefined {
		return parseBaseVersion(product.vscodeVersion) ?? parseBaseVersion(product.version) ?? parseBaseVersion(packageVersion);
	}

	installLocations(platform: NodeJS.Platform): string[] {
		return [...(this.definition.installLocations?.[platform] ?? [])];
	}

	settings(): Record<string, unknown> {
		return { ...this.definition.settings };
	}

	launchArgs(): string[] {
		return [...(this.definition.launchArgs ?? [])];
	}
}
