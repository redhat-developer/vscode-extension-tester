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

import { Key, WebElement } from 'selenium-webdriver';
import { WindowControls, ContextMenu } from '../..';
import { Menu } from './Menu';
import { MenuItem } from './MenuItem';

/**
 * Page object representing the custom VS Code title bar
 */
export class TitleBar extends Menu {
	constructor() {
		super(TitleBar.locators.TitleBar.constructor, TitleBar.locators.Workbench.constructor);
	}

	/**
	 * Get title bar item by name.
	 *
	 * When the window is too narrow for the whole menu bar, VS Code hides the menus that do not fit
	 * and shows them in the "More" (...) menu instead. Such an item is still returned: selecting it
	 * opens the "More" menu and then its submenu of the same name.
	 *
	 * @param name name of the item to search by
	 * @returns Promise resolving to TitleBarItem object
	 */
	async getItem(name: string): Promise<TitleBarItem | undefined> {
		try {
			const element = await this.findElement(TitleBar.locators.TitleBar.itemConstructor(name));
			if (!(await element.isDisplayed()) && (await this.getOverflowButton())) {
				return await new TitleBarItem(name, this, true).wait();
			}
			return await new TitleBarItem(name, this).wait();
		} catch (err) {
			return undefined;
		}
	}

	/**
	 * Get all title bar items, including the menus that only fit in the "More" (...) menu
	 * of a narrow window. The "More" button itself is not an item.
	 * @returns Promise resolving to array of TitleBarItem objects
	 */
	async getItems(): Promise<TitleBarItem[]> {
		const elements = await this.findElements(TitleBar.locators.TitleBar.itemElement);
		const overflowButton = await this.getOverflowButton();
		const items = await Promise.all(elements.map((element) => this.toItem(element, overflowButton)));
		return items.filter((item): item is TitleBarItem => item !== undefined);
	}

	/**
	 * Create the item for a menu bar button
	 * @param element the menu bar button
	 * @param overflowButton the visible "More" (...) button, undefined when every menu fits
	 * @returns the item, or undefined for the "More" button itself, for a hidden menu when nothing
	 * overflows and for a button that went stale
	 */
	private async toItem(element: WebElement, overflowButton: WebElement | undefined): Promise<TitleBarItem | undefined> {
		try {
			if (overflowButton && (await WebElement.equals(element, overflowButton))) {
				return undefined;
			}
			const label = (await element.getAttribute(TitleBar.locators.TitleBar.itemLabel))!;
			if (await element.isDisplayed()) {
				return await new TitleBarItem(label, this).wait();
			}
			return overflowButton ? new TitleBarItem(label, this, true) : undefined;
		} catch (e: any) {
			if (e.name === 'StaleElementReferenceError') {
				return undefined;
			}
			throw e;
		}
	}

	/**
	 * Get the window title
	 * @returns Promise resolving to the window title
	 */
	async getTitle(): Promise<string> {
		return await this.findElement(TitleBar.locators.TitleBar.title).getText();
	}

	/**
	 * Get a reference to the WindowControls. They are part of the page only on Windows and Linux
	 * with `"window.controlsStyle": "custom"` (an ExTester default).
	 */
	getWindowControls(): WindowControls {
		return new WindowControls(this);
	}

	/**
	 * Find the visible "More" (...) button VS Code shows when some menus do not fit the title bar
	 * @returns the button, or undefined when every menu fits
	 */
	private async getOverflowButton(): Promise<WebElement | undefined> {
		const buttons = await this.findElements(TitleBar.locators.TitleBar.overflowButton);
		for (const button of buttons) {
			try {
				if (await button.isDisplayed()) {
					return button;
				}
			} catch (e: any) {
				if (e.name !== 'StaleElementReferenceError') {
					throw e;
				}
			}
		}
		return undefined;
	}
}

/**
 * Page object representing an item of the custom VS Code title bar
 */
export class TitleBarItem extends MenuItem {
	private readonly overflowed: boolean;

	/**
	 * @param label label of the menu, e.g. 'File'
	 * @param parent the title bar
	 * @param overflowed true when the menu does not fit the title bar and is reached through
	 * the "More" (...) menu; the item then wraps the "More" button
	 */
	constructor(label: string, parent: Menu, overflowed: boolean = false) {
		super(overflowed ? TitleBar.locators.TitleBar.overflowButton : TitleBar.locators.TitleBar.itemConstructor(label), parent);
		this.parent = parent;
		this.label = label;
		this.overflowed = overflowed;
	}

	/**
	 * Whether the menu did not fit the title bar when this item was created, so VS Code shows it
	 * in the "More" (...) menu instead
	 */
	isOverflowed(): boolean {
		return this.overflowed;
	}

	/**
	 * Open the menu. For a menu in the "More" (...) menu, open the "More" menu and then the submenu
	 * of the same name; if the menu fits the title bar again by now (the window was resized or had not
	 * finished its layout when this item was created), open it from the title bar instead.
	 * @returns the opened menu
	 * @throws when the menu is in neither the title bar nor the "More" menu
	 */
	async select(): Promise<ContextMenu> {
		if (!this.overflowed) {
			return await this.open();
		}
		if (await this.isMenuButtonDisplayed()) {
			return await new TitleBarItem(this.label, this.parent).select();
		}
		const menu = await this.open();
		const submenu = await menu.getItem(this.label);
		if (!submenu) {
			await menu.close();
			throw new Error(`Title bar menu '${this.label}' was not found in the 'More' (...) menu`);
		}
		return (await submenu.select()) as ContextMenu;
	}

	/**
	 * Whether the menu's own title bar button is visible, i.e. the menu fits the title bar
	 */
	private async isMenuButtonDisplayed(): Promise<boolean> {
		try {
			return await this.parent.findElement(TitleBar.locators.TitleBar.itemConstructor(this.label)).isDisplayed();
		} catch {
			return false;
		}
	}

	private async open(): Promise<ContextMenu> {
		const openMenus = await this.getDriver().findElements(TitleBar.locators.ContextMenu.constructor);
		if (openMenus.length > 0 && (await openMenus[0].isDisplayed())) {
			await this.getDriver().actions().sendKeys(Key.ESCAPE).perform();
		}
		await this.click();
		// Wait for context menu to appear
		await this.getWaitHelper().forCondition(
			async () => {
				const menus = await this.getDriver().findElements(TitleBar.locators.ContextMenu.constructor);
				return menus.length > 0 && (await menus[0].isDisplayed());
			},
			{ timeout: 2000, pollInterval: 50 },
		);
		return new ContextMenu(this).wait();
	}
}
