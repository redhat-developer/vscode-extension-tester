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

import { error, Key, until, WebElement } from 'selenium-webdriver';
import { NullAttributeError, TextEditor } from '../..';
import { AbstractElement } from '../AbstractElement';
import { ElementWithContextMenu } from '../ElementWithContextMenu';
import { DiffEditor } from './DiffEditor';
import { Editor } from './Editor';
import { EditorAction, EditorActionDropdown } from './EditorAction';
import { SettingsEditor } from './SettingsEditor';
import { WebView } from './WebView';
import { ModalDialog } from '../dialog/ModalDialog';

export class EditorTabNotFound extends Error {
	constructor(title: string, group: number) {
		super(`No editor with title '${title}' in group '${group}' available`);
	}
}

/**
 * View handling the open editors
 */
export class EditorView extends AbstractElement {
	constructor() {
		super(EditorView.locators.EditorView.constructor, EditorView.locators.Workbench.constructor);
	}

	/**
	 * Switch to an editor tab with the given title
	 * @param title title of the tab
	 * @param groupIndex zero based index for the editor group (0 for the left most group)
	 * @returns Promise resolving to Editor object
	 */
	async openEditor(title: string, groupIndex: number = 0): Promise<Editor> {
		const group = await this.getEditorGroup(groupIndex);
		return group.openEditor(title);
	}

	/**
	 * Close an editor tab with the given title
	 * @param title title of the tab
	 * @param groupIndex zero based index for the editor group (0 for the left most group)
	 * @returns Promise resolving when the tab's close button is pressed
	 */
	async closeEditor(title: string, groupIndex: number = 0): Promise<void> {
		const group = await this.getEditorGroup(groupIndex);
		return group.closeEditor(title);
	}

	/**
	 * Close all open editor tabs
	 * @param groupIndex optional index to specify an editor group
	 * @returns Promise resolving once all tabs have had their close button pressed
	 */
	async closeAllEditors(groupIndex?: number): Promise<void> {
		let groups = await this.getEditorGroups();
		if (groupIndex !== undefined) {
			return groups[groupIndex].closeAllEditors();
		}

		const deadline = Date.now() + 60000;
		while (groups.length > 0 && (await groups[0].getOpenEditorTitles()).length > 0 && Date.now() < deadline) {
			await groups[0].closeAllEditors();
			// Brief wait for DOM to settle after closing editors
			await this.getWaitHelper().sleep(500);
			groups = await this.getEditorGroups();
		}
	}

	/**
	 * Retrieve all open editor tab titles in an array
	 * @param groupIndex optional index to specify an editor group, if left empty will search all groups
	 * @returns Promise resolving to array of editor titles
	 */
	async getOpenEditorTitles(groupIndex?: number): Promise<string[]> {
		const groups = await this.getEditorGroups();
		if (groupIndex !== undefined) {
			return groups[groupIndex].getOpenEditorTitles();
		}
		const titles: string[] = [];
		for (const group of groups) {
			try {
				titles.push(...(await group.getOpenEditorTitles()));
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}
		return titles;
	}

	/**
	 * Retrieve an editor tab from a given group by title
	 * @param title title of the tab
	 * @param groupIndex zero based index of the editor group, default 0 (leftmost one)
	 * @returns promise resolving to EditorTab object
	 */
	async getTabByTitle(title: string, groupIndex: number = 0): Promise<EditorTab> {
		const group = await this.getEditorGroup(groupIndex);
		return group.getTabByTitle(title);
	}

	/**
	 * Retrieve all open editor tabs
	 * @param groupIndex index of group to search for tabs, if left undefined, all groups are searched
	 * @returns promise resolving to EditorTab list
	 */
	async getOpenTabs(groupIndex?: number): Promise<EditorTab[]> {
		const groups = await this.getEditorGroups();
		if (groupIndex !== undefined) {
			return groups[groupIndex].getOpenTabs();
		}
		const tabs: EditorTab[] = [];
		for (const group of groups) {
			try {
				tabs.push(...(await group.getOpenTabs()));
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}
		return tabs;
	}

	/**
	 * Retrieve the active editor tab
	 * @returns promise resolving to EditorTab object, undefined if no tab is active
	 */
	async getActiveTab(): Promise<EditorTab | undefined> {
		const tabs = await this.getOpenTabs();

		for (const tab of tabs) {
			try {
				if (await tab.isSelected()) {
					return tab;
				}
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}

		return undefined;
	}

	/**
	 * Retrieve all editor groups in a list, sorted left to right
	 * @returns promise resolving to an array of EditorGroup objects
	 */
	async getEditorGroups(): Promise<EditorGroup[]> {
		const elements = await this.findElements(EditorGroup.locators.EditorView.editorGroup);
		const groups = await Promise.all(elements.map(async (element, index) => new EditorGroup(element, this, index).wait()));

		// sort the groups by x coordinates, so the leftmost is always at index 0
		for (let i = 0; i < groups.length - 1; i++) {
			for (let j = 0; j < groups.length - i - 1; j++) {
				if ((await groups[j].getRect()).x > (await groups[j + 1].getRect()).x) {
					const temp = groups[j];
					groups[j] = groups[j + 1];
					groups[j + 1] = temp;
				}
			}
		}
		return groups;
	}

	/**
	 * Retrieve an editor group with a given index (counting from left to right)
	 * @param index zero based index of the editor group (leftmost group has index 0)
	 * @returns promise resolving to an EditorGroup object
	 */
	async getEditorGroup(index: number): Promise<EditorGroup> {
		return (await this.getEditorGroups())[index];
	}

	/**
	 * Get editor actions of a select editor group
	 * @param groupIndex zero based index of the editor group (leftmost group has index 0), default 0
	 * @returns promise resolving to list of EditorAction objects
	 */
	async getActions(groupIndex: number = 0): Promise<EditorAction[]> {
		const group = await this.getEditorGroup(groupIndex);
		return group.getActions();
	}

	/**
	 * Get editor action of a select editor group, search by title or predicate
	 * @param predicateOrTitle title or predicate to be used in search process
	 * @param groupIndex zero based index of the editor group (leftmost group has index 0), default 0
	 * @param timeout timeout in milliseconds to wait for the action to appear, default 5000
	 * @returns promise resolving to EditorAction object if found, undefined otherwise
	 */
	async getAction(
		predicateOrTitle: string | ((action: EditorAction) => boolean | PromiseLike<boolean>),
		groupIndex: number = 0,
		timeout: number = 5000,
	): Promise<EditorAction | undefined> {
		return this.getDriver().wait(
			async () => {
				const group = await this.getEditorGroup(groupIndex);
				return group.getAction(predicateOrTitle);
			},
			timeout,
			`Expected action - '${predicateOrTitle}' was not found.`,
		);
	}
}

/**
 * Page object representing an editor group
 */
export class EditorGroup extends AbstractElement {
	constructor(
		element: WebElement,
		view: EditorView = new EditorView(),
		private index: number = 0,
	) {
		super(element, view);
	}

	/**
	 * Switch to an editor tab with the given title
	 * @param title title of the tab
	 * @returns Promise resolving to Editor object
	 */
	async openEditor(title: string): Promise<Editor> {
		const tab = await this.getTabByTitle(title);
		await tab.select();

		try {
			await this.findElement(EditorView.locators.EditorView.settingsEditor);
			return new SettingsEditor(this).wait();
		} catch (err) {
			try {
				await this.findElement(EditorView.locators.EditorView.webView);
				return new WebView(this).wait();
			} catch (err) {
				try {
					await this.findElement(EditorView.locators.EditorView.diffEditor);
					return new DiffEditor(this).wait();
				} catch (err) {
					return new TextEditor(this).wait();
				}
			}
		}
	}

	/**
	 * Close an editor tab with the given title
	 * @param title title of the tab
	 * @returns Promise resolving when the tab's close button is pressed
	 */
	async closeEditor(title: string): Promise<void> {
		const tab = await this.getTabByTitle(title);
		const closeButton = await tab.findElement(EditorView.locators.EditorView.closeTab);
		// hover tooltip overlays can intercept the click on CI - the centralized
		// recovery parks the pointer to dismiss them and retries the native click
		await this.getWaitHelper().clickThroughInterception(closeButton);
	}

	/**
	 * Close all open editor tabs
	 * @returns Promise resolving once all tabs have had their close button pressed
	 */
	async closeAllEditors(): Promise<void> {
		const deadline = Date.now() + 30000;
		let titles = await this.getOpenEditorTitles();
		while (titles.length > 0 && Date.now() < deadline) {
			const previousCount = titles.length;
			await this.closeEditor(titles[0]);
			try {
				// check if the group still exists
				await this.getTagName();
			} catch (err) {
				break;
			}
			titles = await this.getOpenEditorTitles();
			if (titles.length >= previousCount) {
				// The tab did not close: a dirty editor raises a "save changes?" modal
				// that blocks the close. Discard the changes so the editor actually
				// closes — otherwise the modal is left intercepting every subsequent
				// click and cascades the rest of the suite into failure. Fall back to
				// Escape (which cancels the modal) if the dialog cannot be handled.
				if (!(await this.discardDirtyEditorDialog())) {
					try {
						await this.getDriver().actions().sendKeys(Key.ESCAPE).perform();
					} catch {
						/* ignore */
					}
				}
				await this.getWaitHelper().sleep(500);
				titles = await this.getOpenEditorTitles();
				if (titles.length >= previousCount) {
					break;
				}
			}
		}
	}

	/**
	 * If a "save changes?" modal dialog is currently blocking the workbench,
	 * dismiss it by discarding the changes ("Don't Save") so the underlying
	 * dirty editor closes. Returns true when a dialog was found and handled.
	 */
	private async discardDirtyEditorDialog(): Promise<boolean> {
		const dialogs = await this.getDriver().findElements(EditorView.locators.Dialog.constructor);
		if (dialogs.length === 0) {
			return false;
		}
		try {
			const dialog = new ModalDialog();
			await dialog.pushButton(`Don't Save`);
			await this.getDriver()
				.wait(until.stalenessOf(dialogs[0]), 5000)
				.catch(() => {
					/* dialog may already be gone */
				});
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Retrieve all open editor tab titles in an array
	 * @returns Promise resolving to array of editor titles
	 */
	async getOpenEditorTitles(): Promise<string[]> {
		const tabs = await this.findElements(EditorView.locators.EditorView.tab);
		const titles = [];
		for (const tab of tabs) {
			try {
				const title = await new EditorTab(tab, this.enclosingItem as EditorView).getTitle();
				titles.push(title);
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}
		return titles;
	}

	/**
	 * Retrieve an editor tab by title
	 * @param title title of the tab
	 * @returns promise resolving to EditorTab object
	 */
	async getTabByTitle(title: string): Promise<EditorTab> {
		const tabs = await this.findElements(EditorView.locators.EditorView.tab);
		for (const element of tabs) {
			try {
				const tab = new EditorTab(element, this.enclosingItem as EditorView);
				const label = await tab.getTitle();
				if (label === title) {
					return tab;
				}
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}
		throw new EditorTabNotFound(title, this.index);
	}

	/**
	 * Retrieve all open editor tabs
	 * @returns promise resolving to EditorTab list
	 */
	async getOpenTabs(): Promise<EditorTab[]> {
		const tabs = await this.findElements(EditorView.locators.EditorView.tab);
		return Promise.all(tabs.map(async (tab) => new EditorTab(tab, this.enclosingItem as EditorView).wait()));
	}

	/**
	 * Retrieve the active editor tab
	 * @returns promise resolving to EditorTab object, undefined if no tab is active
	 */
	async getActiveTab(): Promise<EditorTab | undefined> {
		const tabs = await this.getOpenTabs();

		for (const tab of tabs) {
			try {
				if (await tab.isSelected()) {
					return tab;
				}
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}

		return undefined;
	}

	/**
	 * Retrieve the editor action buttons as EditorActions
	 * @returns promise resolving to list of EditorAction objects
	 */
	async getActions(): Promise<EditorAction[]> {
		const actions = await this.findElement(EditorGroup.locators.EditorView.actionContainer).findElements(EditorGroup.locators.EditorView.actionItem);
		return Promise.all(
			actions.map(async (action) => {
				const dropdown = await action.getAttribute(EditorGroup.locators.EditorView.dropdown);
				if (dropdown) {
					return new EditorActionDropdown(action, this);
				} else {
					return new EditorAction(action, this);
				}
			}),
		);
	}

	/**
	 * Find an editor action button by predicate or title
	 * @param predicateOrTitle predicate/title to be used
	 * @returns promise resolving to EditorAction representing the button if found, undefined otherwise
	 */
	async getAction(predicateOrTitle: string | ((action: EditorAction) => boolean | PromiseLike<boolean>)): Promise<EditorAction | undefined> {
		const predicate =
			typeof predicateOrTitle === 'string' ? async (action: EditorAction) => (await action.getTitle()) === predicateOrTitle : predicateOrTitle;

		const actions = await this.getActions();

		for (const action of actions) {
			try {
				if (await predicate(action)) {
					return action;
				}
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}
		return undefined;
	}
}

/**
 * Page object for editor view tab
 */
export class EditorTab extends ElementWithContextMenu {
	private static previewHoverQueue: Promise<void> = Promise.resolve();

	constructor(element: WebElement, view: EditorView) {
		super(element, view);
	}

	/**
	 * Get the tab title as string
	 */
	async getTitle(): Promise<string> {
		const label = await this.findElement(EditorTab.locators.Editor.title);
		return await label.getText();
	}

	/**
	 * Get the tab's plain-text tooltip without selecting the editor.
	 * Preview tabs use VS Code's Show Hover shortcut and temporarily take keyboard focus.
	 * @throws NullAttributeError if a pinned tab has no tooltip text.
	 * @throws Error if the preview hover does not appear.
	 */
	async getTooltip(): Promise<string> {
		const { tabTitle, tabLabel } = EditorTab.locators.EditorView;
		const title = await this.getAttribute(tabTitle);
		if (title?.trim()) {
			return title;
		}

		const label = await this.findElement(EditorTab.locators.Editor.tabLabelElement);
		const labelTitle = await label.getAttribute(tabTitle);
		if (labelTitle?.trim()) {
			return labelTitle;
		}

		// VS Code marks unpinned labels as italic and puts only the filename in their aria-label.
		const tooltip = await label.getAttribute(tabLabel);
		if ((await label.getAttribute('class'))?.split(/\s+/).includes('italic')) {
			const labelText = tooltip?.trim() || (await this.getTitle()).trim();
			const read = EditorTab.previewHoverQueue.then(() => this.getPreviewTooltip(labelText));
			EditorTab.previewHoverQueue = read.then(
				() => undefined,
				() => undefined,
			);
			return read;
		}
		if (tooltip?.trim()) {
			return tooltip;
		}
		throw new NullAttributeError('EditorTab.getTooltip could not find a tab tooltip');
	}

	private async getPreviewTooltip(label: string): Promise<string> {
		const driver = this.getDriver();
		const previous = await driver.switchTo().activeElement();
		const previousId = await previous.getId();
		const getHoverContents = async () => {
			const focused = await driver.switchTo().activeElement();
			if ((await focused.getId()) === previousId) {
				return undefined;
			}
			try {
				const [contents] = await focused.findElements(EditorTab.locators.Editor.tabHoverContents);
				return contents;
			} catch (e) {
				if (e instanceof error.StaleElementReferenceError) {
					return undefined;
				}
				throw e;
			}
		};
		const message = 'Cannot read the preview tab tooltip. Double-click the tab to pin it and get the file path.';
		try {
			// ExTester delays mouse hovers. Show Hover opens the same widget immediately without clicking the tab.
			await this.sendKeys(Key.chord(EditorTab.ctlKey, 'k'), Key.chord(EditorTab.ctlKey, 'i'));
			return await this.getWaitHelper().forCondition(
				async () => {
					const contents = await getHoverContents();
					const text = (await contents?.getText())?.trim();
					return text && text !== label ? text : '';
				},
				{ timeout: 5000, message },
			);
		} finally {
			try {
				if (await getHoverContents()) {
					await driver.actions().sendKeys(Key.ESCAPE).perform();
				}
			} finally {
				await this.restoreFocus(previous);
			}
		}
	}

	private async restoreFocus(previous: WebElement): Promise<void> {
		try {
			await this.getDriver().executeScript(
				'if (arguments[0] === document.body) document.activeElement.blur(); else arguments[0].focus({ preventScroll: true });',
				previous,
			);
		} catch (e) {
			if (!(e instanceof error.StaleElementReferenceError)) {
				throw e;
			}
		}
	}

	/**
	 * Select (click) the tab
	 */
	async select(): Promise<void> {
		const tabCoords = await this.getRect();
		await this.getDriver()
			.actions()
			.move({
				x: Math.ceil(tabCoords.x + 10),
				y: Math.ceil(tabCoords.y + 10),
			})
			.click()
			.perform();
	}

	async isSelected(): Promise<boolean> {
		const klass = await this.getAttribute('class');
		const segments = klass?.split(/\s+/g) ?? [];
		return (await super.isSelected()) || segments.includes('active');
	}
}
