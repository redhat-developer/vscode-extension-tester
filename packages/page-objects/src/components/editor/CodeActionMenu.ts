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

import { error, Key, WebElement } from 'selenium-webdriver';
import { Menu } from '../menu/Menu';
import { MenuItem } from '../menu/MenuItem';

interface ActionRow {
	element: WebElement;
	label: string;
	index: string;
	focused: boolean;
}

interface ActionPage {
	items: ActionRow[];
	complete: boolean;
	hasFocus: boolean;
}

/** The code action menu shown by VS Code. */
export class CodeActionMenu extends Menu {
	// Read each row and its identity together. Monaco reuses row elements as the list scrolls.
	private readPage(): Promise<ActionPage> {
		const { row, item, label } = CodeActionMenu.locators.CodeActionMenu;
		return this.getDriver().executeScript<ActionPage>(
			`const [menu, row, item, label] = arguments;
			const rows = Array.from(menu.querySelectorAll(row));
			return {
				hasFocus: menu.contains(document.activeElement),
				complete: rows.some(r => r.dataset.index === '0') && rows.some(r => r.dataset.lastElement === 'true'),
				items: rows.filter(r => r.matches(item)).map(r => ({
					element: r, label: r.querySelector(label).textContent, index: r.dataset.index, focused: r.classList.contains('focused')
				}))
			};`,
			this,
			row.value,
			item.value,
			label.value,
		);
	}

	/** Get the enabled actions currently rendered, excluding group headings. */
	async getItems(): Promise<CodeActionItem[]> {
		return (await this.readPage()).items.map((row) => new CodeActionItem(row, this));
	}

	/**
	 * Search by exact title, advancing focus to reveal virtualized rows when needed.
	 * @returns The matching action, or undefined if the lookup completes without a match.
	 * @throws If focus is lost during navigation or the list does not advance.
	 */
	async getItem(name: string): Promise<CodeActionItem | undefined> {
		const visited = new Set<string>();
		let page = await this.readPage();
		// From the first action, Up wraps directly to the far end of the list.
		const direction = page.items[0]?.focused ? Key.UP : Key.DOWN;
		for (;;) {
			const match = page.items.find((item) => item.label === name);
			if (match) {
				return new CodeActionItem(match, this);
			}
			const current = page.items.find((item) => item.focused);
			if (page.complete || (current && visited.has(current.index))) {
				return undefined;
			}
			if (current) {
				visited.add(current.index);
			}
			if (!page.hasFocus) {
				throw new Error('Code action menu lost focus during lookup');
			}
			// Wheel scrolling can move the focused row outside the rendered range.
			// A navigation key reveals the active row again even when current is absent.
			await this.getDriver().actions().sendKeys(direction).perform();
			const next = await this.getDriver().wait(
				async () => {
					const candidate = await this.readPage();
					return candidate.items.some((item) => item.focused && item.index !== current?.index) ? candidate : undefined;
				},
				2000,
				'Code action list did not advance',
			);
			page = next!;
		}
	}

	/** Check whether this menu is visible and optionally whether it contains focus. */
	async isOpen(requireFocus = false): Promise<boolean> {
		try {
			if (!(await this.isDisplayed())) {
				return false;
			}
			return !requireFocus || (await this.getDriver().executeScript<boolean>('return arguments[0].contains(document.activeElement)', this));
		} catch (err) {
			if (err instanceof error.StaleElementReferenceError) {
				return false;
			}
			throw err;
		}
	}

	/** Wait for this popup to disappear, independently of any document edit. */
	async waitForClose(): Promise<void> {
		await this.getDriver().wait(async () => !(await this.isOpen()), 5000, 'Code action menu did not close');
	}

	/** Dismiss only this menu. A previous selection may already have closed it. */
	async close(): Promise<void> {
		if (await this.isOpen(true)) {
			await this.getDriver().actions().sendKeys(Key.ESCAPE).perform();
			await this.waitForClose();
		}
	}
}

/** A selectable item in a code action menu. */
export class CodeActionItem extends MenuItem {
	constructor(
		private readonly row: ActionRow,
		private readonly menu: CodeActionMenu,
	) {
		super(row.element, menu);
		this.parent = menu;
		this.label = row.label;
	}

	private async validateAndReadFocus(): Promise<boolean> {
		const { item, label } = CodeActionItem.locators.CodeActionMenu;
		const focused = await this.getDriver().executeScript<boolean | null>(
			`const [menu, row, item, label, index, title] = arguments;
			if (!menu.contains(document.activeElement) || !menu.contains(row) || !row.matches(item)
				|| row.dataset.index !== index || row.querySelector(label)?.textContent !== title) {
				return null;
			}
			return row.classList.contains('focused');`,
			this.menu,
			this,
			item.value,
			label.value,
			this.row.index,
			this.label,
		);
		if (focused === null) {
			throw new Error('Code action is no longer available: ' + this.label);
		}
		return focused;
	}

	async isFocused(): Promise<boolean> {
		return this.validateAndReadFocus();
	}

	async click(): Promise<void> {
		const wait = this.getWaitHelper();
		let retrying = false;
		// Recheck the row after clearing an overlay. A reused row must never receive a fallback click.
		await wait.withRetry(
			async () => {
				if (retrying) {
					await wait.parkPointer();
				}
				await this.validateAndReadFocus();
				retrying = true;
				await this.row.element.click();
			},
			{ maxRetries: 2, isRetryable: (err) => err instanceof error.ElementClickInterceptedError },
		);
	}

	async select(): Promise<undefined> {
		await this.click();
		await this.menu.waitForClose();
		return undefined;
	}
}
