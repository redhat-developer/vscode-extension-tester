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

import { AbstractElement } from '../AbstractElement';
import { TitleBar } from '../..';
import { By, WebElement, error } from 'selenium-webdriver';

/**
 * Page object for the window controls part of the title bar. VS Code draws these buttons only
 * on Windows and Linux with `"window.controlsStyle": "custom"`, which ExTester sets by default;
 * on macOS, or with native window controls, they are not part of the page.
 */
export class WindowControls extends AbstractElement {
	constructor(bar: TitleBar = new TitleBar()) {
		super(WindowControls.locators.WindowControls.constructor, bar);
	}

	/**
	 * Use the minimize window button
	 * @returns Promise resolving when minimize button is pressed
	 */
	async minimize(): Promise<void> {
		const minButton = await this.findElement(WindowControls.locators.WindowControls.minimize);
		await WindowControls.press(minButton);
	}

	/**
	 * Use the maximize window button if the window is not maximized
	 * @returns Promise resolving to true when the maximize button was pressed, false when there
	 * is no maximize button (the window is maximized already, or the window controls are native)
	 */
	async maximize(): Promise<boolean> {
		return this.clickIfPresent(WindowControls.locators.WindowControls.maximize);
	}

	/**
	 * Use the restore window button if the window is maximized
	 * @returns Promise resolving to true when the restore button was pressed, false when there
	 * is no restore button (the window is not maximized, or the window controls are native)
	 */
	async restore(): Promise<boolean> {
		return this.clickIfPresent(WindowControls.locators.WindowControls.restore);
	}

	/**
	 * Whether the window controls show the restore button, which VS Code does while the OS has
	 * the window maximized. Unlike `VSBrowser.isMaximized()`, this is false for a window that
	 * was only resized to fill the screen (`VSBrowser.maximize()` on macOS or under Xvfb without a
	 * window manager).
	 * @returns Promise resolving to false also when there are no window controls in the page
	 */
	async isMaximized(): Promise<boolean> {
		try {
			return (await this.findElements(WindowControls.locators.WindowControls.restore)).length > 0;
		} catch {
			return false;
		}
	}

	private async clickIfPresent(locator: By): Promise<boolean> {
		let buttons: WebElement[];
		try {
			buttons = await this.findElements(locator);
		} catch {
			// no window controls in the title bar (macOS, or native window controls)
			return false;
		}
		if (buttons.length === 0) {
			return false;
		}
		await WindowControls.press(buttons[0]);
		return true;
	}

	/**
	 * Click a window control button. In some workbench versions (seen in VSCodium 1.143 on
	 * Windows and Linux) the title bar's drag region lies over the buttons and takes a WebDriver
	 * click, so the click is then dispatched on the button itself, where VS Code listens for it.
	 */
	private static async press(button: WebElement): Promise<void> {
		try {
			await button.click();
		} catch (err) {
			if (!(err instanceof error.ElementClickInterceptedError)) {
				throw err;
			}
			await button.getDriver().executeScript('arguments[0].click();', button);
		}
	}

	/**
	 * Use the window close button. Use at your own risk.
	 * @returns Promise resolving when close button is pressed
	 */
	async close(): Promise<void> {
		const closeButton = await this.findElement(WindowControls.locators.WindowControls.close);
		await WindowControls.press(closeButton);
	}
}
