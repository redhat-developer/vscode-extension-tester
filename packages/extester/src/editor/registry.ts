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

import { VSCODE_PROFILE } from './profiles/vscode';
import { EditorProfile, ProductJson } from './types';

/**
 * The editor profiles ExTester knows. Code that needs a profile asks the registry, by id or by
 * an installation's product.json, and never checks for a specific editor itself.
 */
export class EditorRegistry {
	private readonly profiles = new Map<string, EditorProfile>();

	constructor(profiles: EditorProfile[] = []) {
		for (const profile of profiles) {
			this.register(profile);
		}
	}

	/**
	 * Add a profile.
	 * @throws when a profile with the same id is already registered
	 */
	register(profile: EditorProfile): void {
		if (this.profiles.has(profile.id)) {
			throw new Error(`Editor profile '${profile.id}' is already registered`);
		}
		this.profiles.set(profile.id, profile);
	}

	/** The profile with an id, undefined when there is none */
	find(id: string): EditorProfile | undefined {
		return this.profiles.get(id);
	}

	/**
	 * The profile with an id.
	 * @throws naming the known ids when there is none
	 */
	get(id: string): EditorProfile {
		const profile = this.find(id);
		if (!profile) {
			throw new Error(`Unknown editor profile '${id}'. Known profiles: ${this.ids().join(', ')}`);
		}
		return profile;
	}

	/** The first registered profile that recognizes a product.json */
	detect(product: ProductJson): EditorProfile | undefined {
		return this.list().find((profile) => profile.matches(product));
	}

	/** All profiles, in registration order */
	list(): EditorProfile[] {
		return [...this.profiles.values()];
	}

	/** All profile ids, in registration order */
	ids(): string[] {
		return [...this.profiles.keys()];
	}
}

/** A registry holding the built-in profiles */
export function createDefaultRegistry(): EditorRegistry {
	return new EditorRegistry([VSCODE_PROFILE]);
}
