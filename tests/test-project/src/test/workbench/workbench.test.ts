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

import { expect } from 'chai';
import { EditorView, VSBrowser, Workbench } from 'vscode-extension-tester';
import { waitFor } from '../testUtils';

// Keep the title of the next editor tab named `arguments[1]` unreadable for `arguments[2]` ms
// after VS Code adds the tab to the editor view `arguments[0]`. In a hidden window on Linux the
// title of a new tab can read as empty right after the editor opens.
const HIDE_NEXT_TAB_TITLE = `
	const [editorView, title, delay] = arguments;
	const observer = new MutationObserver(() => {
		for (const label of editorView.querySelectorAll('.tab .label-name')) {
			if (label.textContent === title) {
				observer.disconnect();
				label.style.visibility = 'hidden';
				setTimeout(() => label.style.removeProperty('visibility'), delay);
				return;
			}
		}
	});
	observer.observe(editorView, { childList: true, subtree: true, characterData: true });
	window.__extesterHideNextTabTitle = observer;
`;

const STOP_HIDING_TAB_TITLE = `
	window.__extesterHideNextTabTitle?.disconnect();
	delete window.__extesterHideNextTabTitle;
`;

describe('Workbench', () => {
	let bench: Workbench;

	before(() => {
		bench = new Workbench();
	});

	it('getTitleBar returns title bar reference', () => {
		const bar = bench.getTitleBar();
		expect(bar).not.undefined;
	});

	it('getSideBar returns side bar reference', () => {
		const bar = bench.getSideBar();
		expect(bar).not.undefined;
	});

	it('getActivityBar returns activity bar reference', () => {
		const bar = bench.getActivityBar();
		expect(bar).not.undefined;
	});

	it('getStatusBar returns status bar reference', () => {
		const bar = bench.getStatusBar();
		expect(bar).not.undefined;
	});

	it('getBottomBar returns bottom bar reference', () => {
		const bar = bench.getBottomBar();
		expect(bar).not.undefined;
	});

	it('getEditorView returns editor view reference', () => {
		const view = bench.getEditorView();
		expect(view).not.undefined;
	});

	it('openNotificationsCenter works', async () => {
		const center = await bench.openNotificationsCenter();
		await center.getDriver().wait(
			async () => {
				return await center.isDisplayed();
			},
			5000,
			'Notifications center was not displayed properly!',
		);
		await center.close();
	});

	it('openCommandPrompt works', async () => {
		const prompt = await bench.openCommandPrompt();
		expect(await prompt.isDisplayed()).is.true;
		await prompt.cancel();
	});

	it('executeCommand works', async function () {
		this.timeout(15000);
		await bench.executeCommand('Hello World');
		await waitFor(
			async () => {
				const notifications = await bench.getNotifications();
				return notifications.length > 0;
			},
			{ timeout: 8000, message: 'Notification did not appear after executeCommand "Hello World"' },
		);
		const notifications = await bench.getNotifications();
		expect(notifications).not.empty;

		const message = await notifications[0].getMessage();
		expect(message).is.equal('Hello World!');
	});

	it('openSettings opens the settings editor', async function () {
		this.timeout(15000);
		const editor = await bench.openSettings();
		expect(await editor.getTitle()).equals('Settings');
		await new EditorView().closeAllEditors();
	});

	it('openSettings waits for the Settings tab title to become readable', async function () {
		this.timeout(20000);
		const driver = VSBrowser.instance.driver;
		await driver.executeScript(HIDE_NEXT_TAB_TITLE, new EditorView(), 'Settings', 1000);
		try {
			const editor = await bench.openSettings();
			expect(await editor.getTitle()).equals('Settings');
		} finally {
			await driver.executeScript(STOP_HIDING_TAB_TITLE);
			await new EditorView().closeAllEditors();
		}
	});
});
