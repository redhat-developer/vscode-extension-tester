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

import { rejects } from 'node:assert/strict';
import * as path from 'node:path';
import { expect } from 'chai';
import {
	afterEach,
	beforeEach,
	EditorView,
	error,
	CodeActionItem,
	CodeActionMenu,
	TextEditor,
	VSBrowser,
	WebElement,
	Workbench,
} from 'vscode-extension-tester';
import { waitFor } from '../testUtils';

describe('CodeActionMenu', function () {
	this.timeout(30000);
	let editor: TextEditor;
	let fixtureOpened = false;
	let menu: CodeActionMenu | undefined;

	beforeEach(async function () {
		this.timeout(120000);
		fixtureOpened = false;
		await VSBrowser.instance.openResources(path.resolve(__dirname, '..', '..', '..', 'resources', 'quick-fix.txt'));
		const view = new EditorView();
		await waitFor(async () => (await view.getOpenEditorTitles()).includes('quick-fix.txt'), {
			timeout: 10000,
			message: 'Quick Fix fixture did not open',
		});
		editor = (await view.openEditor('quick-fix.txt')) as TextEditor;
		fixtureOpened = true;
		await editor.moveCursor(1, 1);
	});

	afterEach(async function () {
		if (!fixtureOpened) {
			return;
		}
		await menu?.close();
		menu = undefined;
		if (await editor.isDirty()) {
			await new Workbench().executeCommand('File: Revert File');
			await waitFor(async () => !(await editor.isDirty()), { timeout: 5000, message: 'Quick Fix fixture stayed dirty' });
		}
		await new EditorView().closeEditor('quick-fix.txt');
	});

	it('lists enabled actions, matches exact titles and dismisses without editing', async function () {
		menu = await editor.openQuickFix();
		const items = await menu.getItems();
		expect(await Promise.all(items.map((item) => item.getLabel()))).to.deep.equal(['First fix', 'Second fix']);
		expect(await menu.getItem('First')).to.be.undefined;
		expect(await menu.getItem('Disabled fix')).to.be.undefined;
		await menu.close();
		expect(await editor.isDirty()).to.be.false;
	});

	it('clicks the second action while the first has focus', async function () {
		menu = await editor.openQuickFix();
		const first = await menu.getItem('First fix');
		const second = await menu.getItem('Second fix');
		expect(await first!.isFocused()).to.be.true;
		expect(await second!.isFocused()).to.be.false;
		await second!.select();
		await waitFor(() => editor.isDirty(), { timeout: 5000, message: 'Quick Fix did not edit the document' });
		expect((await editor.getTextAtLine(1)).trim()).to.equal('Second fix');
	});

	it('ignores an unfocused action widget when opening Quick Fix', async function () {
		const driver = editor.getDriver();
		const inactiveWidget = await driver.executeScript<WebElement>(
			`const widget = document.createElement('div');
			widget.className = 'action-widget';
			arguments[0].prepend(widget);
			return widget;`,
			editor,
		);
		try {
			menu = await editor.openQuickFix();
			expect(await menu.getItem('First fix')).to.exist;
		} finally {
			await driver.executeScript('arguments[0].remove()', inactiveWidget);
		}
	});

	it('does not accept an existing menu or dismiss a newer one', async function () {
		menu = await editor.openQuickFix();
		await rejects(editor.openQuickFix(), /already open/);
		const previous = menu;
		await previous.close();
		menu = await editor.openQuickFix();
		await previous.close();
		await menu.select('First fix');
		await waitFor(() => editor.isDirty(), { timeout: 5000, message: 'First fix was not applied' });
		expect((await editor.getTextAtLine(1)).trim()).to.equal('First fix');
	});

	it('tolerates the popup disappearing between visibility and focus checks', async function () {
		menu = await editor.openQuickFix();
		const popup = menu;
		const closing = new CodeActionMenu(popup);
		closing.isDisplayed = async () => {
			await popup.close();
			return true;
		};
		await closing.close();
		expect(await editor.isDirty()).to.be.false;
	});

	it('rejects invalid timeouts before opening the menu', async function () {
		for (const timeout of [0, -1, Infinity, NaN]) {
			await rejects(editor.openQuickFix(timeout), RangeError);
		}
		menu = await editor.openQuickFix();
	});

	it('times out when there are no actions at the cursor', async function () {
		await editor.moveCursor(3, 1);
		await rejects(editor.openQuickFix(1500), /No Quick Fix actions/);
	});

	it('rejects a row reused between intercepted click attempts', async function () {
		menu = await editor.openQuickFix();
		const [first] = await menu.getItems();
		const element = new WebElement(first.getDriver(), first.getId());
		const index = (await element.getAttribute('data-index'))!;
		const item = new CodeActionItem({ element, index, label: await first.getLabel(), focused: await first.isFocused() }, menu);
		let attempts = 0;
		element.click = async () => {
			attempts++;
			await element.getDriver().executeScript("arguments[0].dataset.index = '99'", element);
			throw new error.ElementClickInterceptedError('Overlay intercepted the click');
		};
		await rejects(item.select(), /no longer available/);
		expect(attempts).to.equal(1);
		expect(await editor.isDirty()).to.be.false;
	});

	it('reports a click that leaves the menu open', async function () {
		menu = await editor.openQuickFix();
		const [item] = await menu.getItems();
		item.click = async () => {};
		await rejects(item.select(), /Code action menu did not close/);
		expect(await editor.isDirty()).to.be.false;
	});

	it('resumes lookup after wheel scrolling moves the focused action out of view', async function () {
		await editor.moveCursor(2, 1);
		menu = await editor.openQuickFix();
		const popup = menu;
		const [first] = await popup.getItems();
		expect(await first.isFocused()).to.be.true;
		// The Selenium JS binding supports wheel input, but its type declarations omit scroll().
		const scroll = async () => {
			const actions = popup.getDriver().actions();
			const wheel = actions as typeof actions & {
				scroll(x: number, y: number, deltaX: number, deltaY: number, origin: CodeActionMenu, duration: number): typeof actions;
			};
			await wheel.scroll(0, 0, 0, 500, popup, 100).perform();
		};
		await waitFor(
			async () => {
				const rows = await popup.getItems();
				const labels = await Promise.all(rows.map((row) => row.getLabel()));
				if (labels.includes('Fix 1') || labels.includes('Fix 2')) {
					await scroll();
					return false;
				}
				return labels.length > 0;
			},
			{ timeout: 10000, message: 'The first two actions did not scroll out of view' },
		);
		const focused = await Promise.all((await popup.getItems()).map((row) => row.isFocused()));
		expect(focused).not.to.include(true);
		const restored = await popup.getItem('Fix 2');
		expect(restored).to.exist;
		await restored!.click();
		await waitFor(() => editor.isDirty(), { timeout: 5000, message: 'Direct click did not apply the action' });
		expect((await editor.getTextAtLine(2)).trim()).to.equal('Fix 2');
	});

	it('finds a virtualized action and refuses to click an obsolete row', async function () {
		await editor.moveCursor(2, 1);
		menu = await editor.openQuickFix();
		const initial = await menu.getItems();
		expect(await Promise.all(initial.map((item) => item.getLabel()))).not.to.include('Fix 60');
		const last = await menu.getItem('Fix 60');
		expect(last).to.exist;
		const obsolete = /stale element|no longer available/i;
		await rejects(initial[0].isFocused(), obsolete);
		await rejects(initial[0].click(), obsolete);
		await rejects(initial[0].select(), obsolete);
		await last!.select();
		await waitFor(() => editor.isDirty(), { timeout: 5000, message: 'Last fix was not applied' });
		expect((await editor.getTextAtLine(2)).trim()).to.equal('Fix 60');
	});
});
