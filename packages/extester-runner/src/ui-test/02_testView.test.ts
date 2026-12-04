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
 * This test suite verifies the views of the ExTester Runner extension in VS Code's Testing view.
 * It performs UI-based tests to ensure that the Test Explorer, Screenshots, Reports and Logs views are displayed,
 * contain the correct elements, and show appropriate messages when no data is present.
 */

import { ViewSection } from 'vscode-extension-tester';
import {
	SCREENSHOTS_VIEW,
	SCREENSHOTS_VIEW_NO_SCREENSHOTS,
	TEST_EXPLORER_SECTION,
	LOGS_VIEW,
	LOGS_VIEW_NO_LOGS,
	COLLAPSE_ALL_BTN,
	SCREENSHOTS_VIEW_REFRESH_BTN,
	SCREENSHOTS_VIEW_REVEAL_BTN,
	SCREENSHOTS_VIEW_CLEAR_BTN,
	REPORTS_VIEW,
	REPORTS_VIEW_NO_REPORTS,
	REPORTS_VIEW_REFRESH_BTN,
	REPORTS_VIEW_REVEAL_BTN,
	REPORTS_VIEW_CLEAR_BTN,
	LOGS_VIEW_REFRESH_BTN,
	LOGS_VIEW_REVEAL_BTN,
	LOGS_VIEW_CLEAR_BTN,
	TEMP_FOLDER_SETTINGS_ID,
	getTestingSection,
	updateSettings,
} from './utils/testUtils';
import { assert } from 'chai';

/** What an empty resource view (Screenshots, Reports, Logs) shows. */
interface ResourceView {
	title: string;
	/** Start of the welcome content of the empty view. */
	empty: string;
	/** Labels of the Refresh, Reveal and Clear buttons. */
	buttons: [refresh: string, reveal: string, clear: string];
}

const RESOURCE_VIEWS: ResourceView[] = [
	{
		title: SCREENSHOTS_VIEW,
		empty: SCREENSHOTS_VIEW_NO_SCREENSHOTS,
		buttons: [SCREENSHOTS_VIEW_REFRESH_BTN, SCREENSHOTS_VIEW_REVEAL_BTN, SCREENSHOTS_VIEW_CLEAR_BTN],
	},
	{ title: REPORTS_VIEW, empty: REPORTS_VIEW_NO_REPORTS, buttons: [REPORTS_VIEW_REFRESH_BTN, REPORTS_VIEW_REVEAL_BTN, REPORTS_VIEW_CLEAR_BTN] },
	{ title: LOGS_VIEW, empty: LOGS_VIEW_NO_LOGS, buttons: [LOGS_VIEW_REFRESH_BTN, LOGS_VIEW_REVEAL_BTN, LOGS_VIEW_CLEAR_BTN] },
];

/**
 * Test suite for empty views
 * Verifies the correct display and functionality of all views when no data is present
 */
describe('Empty View Tests', function () {
	this.timeout(30000);

	/**
	 * Setup function that runs before all tests
	 * Configures a temporary folder for test data and ensures a clean editor state
	 */
	before(async function () {
		this.timeout(10000);
		const testValue = `temp-${Math.random().toString(36).substring(2, 10)}`; // random folder for empty logs, reports and screenshots
		await updateSettings(TEMP_FOLDER_SETTINGS_ID, testValue);
	});

	/**
	 * Cleanup function that runs after all tests
	 * Restores the original temp folder setting and ensures a clean editor state
	 */
	after(async function () {
		this.timeout(10000);
		await updateSettings(TEMP_FOLDER_SETTINGS_ID, ' ');
	});

	/**
	 * Test suite for the Test Explorer of the Testing view
	 * The ExTester tests are listed there; the parser suite checks the tree itself.
	 */
	describe('Test Explorer', function () {
		it('is shown in the Testing view', async function () {
			const section = await getTestingSection(TEST_EXPLORER_SECTION);
			assert.equal(await section.getTitle(), TEST_EXPLORER_SECTION);
		});
	});

	for (const view of RESOURCE_VIEWS) {
		/**
		 * Verifies the correct display and functionality of a resource view panel
		 */
		describe(`${view.title} view`, function () {
			let section: ViewSection;

			before(async function () {
				section = await getTestingSection(view.title);
				await section.expand();
			});

			it('has right title', async function () {
				const title = await section.getTitle();
				assert.equal(title, view.title);
			});

			it('shows no tests message', async function () {
				// An empty view shows welcome content that explains why it is empty.
				const welcome = await section.findWelcomeContent();
				assert.ok(welcome, `${view.title} view should show welcome content`);
				const [firstSection] = await welcome.getTextSections();
				assert.ok(firstSection?.startsWith(view.empty), `Unexpected welcome content: ${firstSection}`);
			});

			it('action buttons are correct', async function () {
				const actions = await section.getActions();
				assert.equal(actions.length, 4);

				const [refreshBtn, revealBtn, clearBtn, collapseBtn] = actions;
				const [refresh, reveal, clear] = view.buttons;

				assert.equal(await refreshBtn.getLabel(), refresh);
				assert.equal(await refreshBtn.isEnabled(), true);

				assert.equal(await revealBtn.getLabel(), reveal);
				assert.equal(await revealBtn.isEnabled(), true);

				assert.equal(await clearBtn.getLabel(), clear);
				assert.equal(await clearBtn.isEnabled(), true);

				assert.equal(await collapseBtn.getLabel(), COLLAPSE_ALL_BTN);
				assert.equal(await collapseBtn.isEnabled(), false);
			});
		});
	}
});
