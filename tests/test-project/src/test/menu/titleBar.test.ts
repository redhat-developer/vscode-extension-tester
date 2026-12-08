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
import * as path from 'path';
import { ActivityBar, TitleBar, ContextMenu, TitleBarItem, EditorView, InputBox, VSBrowser, WindowSize } from 'vscode-extension-tester';

(process.platform === 'darwin' ? describe.skip : describe)('TitleBar', function () {
	let bar: TitleBar;

	before(async function () {
		this.timeout(30000);
		await VSBrowser.instance.openResources(path.resolve(__dirname, '..', '..', '..', 'resources', 'test-folder'), async () => {
			await VSBrowser.instance.driver.sleep(3_000);
		});
		bar = new TitleBar();

		await VSBrowser.instance.openResources(path.resolve(__dirname, '..', '..', '..', 'resources', 'test-folder', 'foo'), async () => {
			await VSBrowser.instance.driver.sleep(3_000);
		});

		// workspace cleanup before tests
		await new EditorView().closeAllEditors();
		await (await new ActivityBar().getViewControl('Explorer'))?.closeView();
	});

	after(async function () {
		this.timeout(20000);
		// Move mouse away from tab bar so that VS Code tooltip overlays do not
		// intercept the close-button click (ElementClickInterceptedError on CI).
		await VSBrowser.instance.driver.actions().move({ x: 0, y: 0 }).perform();
		await VSBrowser.instance.driver.sleep(300);
		await new EditorView().closeAllEditors();
	});

	it('getTitle returns the window title', async function () {
		const title = await bar.getTitle();
		expect(title).not.empty;
		expect(title).to.includes('Visual Studio Code');
	});

	it('getWindowControls finds the window controls', async function () {
		// drawn by VS Code with "window.controlsStyle": "custom", an ExTester default (this suite skips macOS)
		const controls = bar.getWindowControls();
		expect(await controls.isDisplayed()).to.be.true;
	});

	it('getItem returns an item with the given name', async function () {
		const item = await bar.getItem('File');
		expect(await item?.getLabel()).equals('File');
	});

	it('getItems returns all top menu items', async function () {
		this.timeout(4000);
		const items = (await bar.getItems()).map((item) => {
			return item.getLabel();
		});
		expect(items.length).greaterThan(5);
		expect(items).contains.members(['File', 'Edit', 'Selection', 'View', 'Go', 'Run']);
	});

	it('hasItem returns true if item exists', async function () {
		const exists = await bar.hasItem('File');
		expect(exists).is.true;
	});

	it('hasItem returns false if item does not exist', async function () {
		const exists = await bar.hasItem('whatever1234');
		expect(exists).is.false;
	});

	it('select opens a context menu if the item has children', async function () {
		const menu = (await bar.select('File')) as ContextMenu;
		expect(await menu.isDisplayed()).is.true;
		await menu.close();
	});

	it('select navigates a multi level path', async function () {
		this.timeout(15000);
		const menu = (await bar.select('File', 'Open Recent', 'Reopen Closed Editor')) as ContextMenu;
		expect(menu).is.undefined;
	});

	// #646: in a narrow window VS Code moves the menus that do not fit into a "More" (...) menu
	describe('narrow window', function () {
		this.timeout(60000);
		let original: WindowSize;
		let wasMaximized: boolean;

		before(async function () {
			original = await VSBrowser.instance.getSize();
			wasMaximized = await VSBrowser.instance.isMaximized();
			// VS Code's minimum width: too narrow for the whole menu bar
			await VSBrowser.instance.setSize(400, 600);
			bar = new TitleBar();
			await VSBrowser.instance.driver.wait(async () => (await bar.getItem('Help'))?.isOverflowed(), 5000, 'Help menu did not move to the More menu');
		});

		async function restoreSize(): Promise<void> {
			if (wasMaximized) {
				await VSBrowser.instance.maximize();
			} else {
				await VSBrowser.instance.setSize(original.width, original.height);
			}
		}

		after(async function () {
			await new InputBox().cancel().catch(() => undefined);
			await restoreSize();
			bar = new TitleBar();
		});

		it('getItems still returns all top menu items, without the More button', async function () {
			const items = await bar.getItems();
			const labels = await Promise.all(items.map((item) => item.getLabel()));
			expect(labels).contains.members(['File', 'Edit', 'Selection', 'View', 'Go', 'Run', 'Help']);
			expect(labels).not.contains('More');
			expect(items.some((item) => item.isOverflowed())).is.true;
		});

		it('hasItem returns true for a menu in the More menu', async function () {
			expect(await bar.hasItem('Help')).is.true;
		});

		it('select opens a menu that is in the More menu', async function () {
			const menu = (await bar.select('Help')) as ContextMenu;
			expect(await menu.isDisplayed()).is.true;
			expect(await menu.hasItem('Show All Commands')).is.true;
			await menu.close();
		});

		it('select clicks the right item of a menu in the More menu', async function () {
			const menu = await bar.select('Help', 'Show All Commands');
			expect(menu).is.undefined;
			const input = await InputBox.create();
			// the command palette, not another Help item, opened
			expect(await input.getText()).to.equal('>');
			await input.cancel();
		});

		// keep last: it widens the window again
		it('select opens the menu from the title bar once it fits again', async function () {
			const overflowed = (await bar.getItems()).filter((item) => item.isOverflowed());
			const overflowedLabels = await Promise.all(overflowed.map((candidate) => candidate.getLabel()));
			await restoreSize();
			// not every menu fits the restored window (on the Windows CI screen, 1024px wide,
			// Help stays in the More menu), so use one that moved back to the title bar
			let item: TitleBarItem | undefined;
			await VSBrowser.instance.driver.wait(
				async () => {
					const items = (await new TitleBar().getItems()).filter((candidate) => !candidate.isOverflowed());
					const fitting = await Promise.all(items.map((candidate) => candidate.getLabel()));
					const index = overflowedLabels.findIndex((label) => fitting.includes(label));
					item = index < 0 ? undefined : overflowed[index];
					return item !== undefined;
				},
				5000,
				'no menu moved back from the More menu to the title bar',
			);
			// created while the menu was in the More menu, which no longer lists it
			expect(item?.isOverflowed()).is.true;
			const menu = await item!.select();
			expect(await menu.isDisplayed()).is.true;
			expect(await menu.getItems()).is.not.empty;
			await menu.close();
		});
	});

	describe('TitleBarItem', function () {
		let item: TitleBarItem | undefined;

		before(async function () {
			bar = new TitleBar();
			item = await bar.getItem('File');
		});

		it('getParent returns the title bar', async function () {
			const parent = item?.getParent();
			expect(parent).equals(bar);
		});

		it('getLabel returns the item label', async function () {
			const label = await item?.getLabel();
			expect(label).equals('File');
		});

		it('select open the item', async function () {
			const menu = await item?.select();
			expect(await menu?.isDisplayed()).is.true;
			await menu?.close();
		});
	});
});
