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
import { createTestRunnerAdapter, loadAdapterModule, parseTestRunner } from '../suite/adapter';
import { MochaAdapter } from '../suite/mocha/mochaAdapter';

describe('parseTestRunner', () => {
	it('defaults to mocha', () => {
		assert.strictEqual(parseTestRunner(undefined), 'mocha');
		assert.strictEqual(parseTestRunner(' '), 'mocha');
	});

	it('accepts a runner name in any case', () => {
		assert.strictEqual(parseTestRunner(' Mocha '), 'mocha');
	});

	it('rejects an unknown runner, listing the supported ones', () => {
		assert.throws(() => parseTestRunner('unknown-runner'), /Unknown test runner "unknown-runner". Use one of: mocha\./);
	});
});

describe('createTestRunnerAdapter', () => {
	it('creates the Mocha adapter', () => {
		const adapter = createTestRunnerAdapter('mocha');
		assert.ok(adapter instanceof MochaAdapter);
		assert.strictEqual(adapter.name, 'mocha');
	});

	it('rejects a name that is not a test runner', () => {
		assert.throws(() => createTestRunnerAdapter('unknown-runner' as never), /Unknown test runner "unknown-runner"/);
	});
});

describe('loadAdapterModule', () => {
	function missing(request: string): Error {
		return Object.assign(new Error(`Cannot find module '${request}'`), { code: 'MODULE_NOT_FOUND' });
	}

	it('tells how to install a missing test framework', () => {
		assert.throws(
			() =>
				loadAdapterModule(() => {
					throw missing('mocha');
				}, 'mocha'),
			/ExTester cannot find "mocha"[\s\S]*npm install --save-dev mocha/,
		);
	});

	it('keeps other errors as they are', () => {
		const other = missing('some-dependency');
		assert.throws(
			() =>
				loadAdapterModule(() => {
					throw other;
				}, 'mocha'),
			(err) => err === other,
		);
	});
});

describe('MochaAdapter.typeScriptInputs', () => {
	it('loads the test files in the ExTester process', () => {
		assert.deepStrictEqual(new MochaAdapter({ configFile: '/nonexistent/.mocharc.yml' }).typeScriptInputs(['a.test.ts']), ['a.test.ts']);
	});
});
