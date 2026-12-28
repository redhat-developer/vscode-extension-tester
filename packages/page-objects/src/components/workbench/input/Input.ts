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

import { AbstractElement } from '../../AbstractElement';
import { Key, WebElement, By, error } from 'selenium-webdriver';
import { ElementNotFoundError, NullAttributeError, QuickOpenBox } from '../../..';
import { sep } from 'path';

/**
 * Abstract page object for input fields
 */
export abstract class Input extends AbstractElement {
	/**
	 * Get current text of the input field
	 * @returns Promise resolving to text of the input field
	 */
	async getText(): Promise<string> {
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		return (await input.getAttribute('value'))!;
	}

	/**
	 * Set (by selecting all and typing) text in the input field
	 * @param text text to set into the input field
	 * @returns Promise resolving when the text is typed in
	 */
	async setText(text: string): Promise<void> {
		const clipboard = (await import('clipboardy')).default;
		let originalClipboard = '';
		try {
			originalClipboard = clipboard.readSync();
		} catch (error) {
			// workaround issue https://github.com/redhat-developer/vscode-extension-tester/issues/835
			// do not fail if clipboard is empty
		}
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		await this.clear();
		// Wait for clear operation to complete
		await this.getWaitHelper()
			.forCondition(async () => (await this.getText()).length === 0, { timeout: 1000, pollInterval: 50 })
			.catch(() => {
				/* Text may not be empty if clear didn't work fully */
			});
		if ((await this.getText()).length > 0) {
			await input.sendKeys(Key.END, Key.chord(Key.SHIFT, Key.HOME));
		}
		await input.sendKeys(text);

		// fallback to clipboard if the text gets malformed
		if ((await this.getText()) !== text) {
			await clipboard.write(text);
			await input.sendKeys(Key.END, Key.chord(Key.SHIFT, Key.HOME));
			await input.sendKeys(Key.chord(Input.ctlKey, 'v'));
			if (originalClipboard.length > 0) {
				clipboard.writeSync(originalClipboard);
			}
		}
	}

	/**
	 * Get the placeholder text for the input field
	 * @returns Promise resolving to input placeholder
	 */
	async getPlaceHolder(): Promise<string> {
		return (await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input).getAttribute('placeholder'))!;
	}

	/**
	 * Confirm the input field by pressing Enter
	 * @returns Promise resolving when the input is confirmed
	 */
	async confirm(): Promise<void> {
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		await input.click();
		await input.sendKeys(Key.ENTER);
	}

	/**
	 * Confirm path selection for file/folder dialog.
	 *
	 * VS Code's file picker auto-navigates as text is typed: when a full path such as
	 * `/dir/file.txt` is in the input, the picker shows the parent directory contents
	 * with the filename filtered in the list. A single Enter press navigates into the
	 * matched list entry. A subsequent click on the OK button (or a second Enter) then
	 * confirms the selection and closes the dialog.
	 *
	 * When the path is not formatted to OS specifics there may first be a 'Select' step.
	 * See also https://github.com/redhat-developer/vscode-extension-tester/issues/1778
	 */
	async confirmPath(): Promise<void> {
		// Step 1 — drive VS Code's file picker to navigate into the typed path.
		// Sending Enter selects the highlighted entry in the suggestion list, which
		// causes the picker to consume the directory portion and reveal the target file.
		const inputEl = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		await inputEl.sendKeys(Key.ENTER);

		// When the typed path uniquely resolves the target, the first Enter both
		// navigates and confirms — the picker closes on its own and no second step
		// is needed (attempting one would hit a hidden input).
		if (!(await this.isPickerOpen())) {
			return;
		}

		// Step 2 — click the OK button to confirm and close the dialog.
		// Use a JS click to bypass any overlay that may intercept a normal WebDriver click.
		// Falls back to a second Enter if no matching button is found.
		try {
			const buttons = await this.findElements(By.className('monaco-button'));
			for (const btn of buttons) {
				if (await btn.isDisplayed()) {
					const label = ((await btn.getText()) || (await btn.getAttribute('aria-label')) || '').trim();
					if (label === 'Select' || label === 'Ok' || label === 'OK') {
						await Input.driver.executeScript('arguments[0].click()', btn);
						return;
					}
				}
			}
		} catch (error) {
			// ignore if button is not found or stale
		}
		if (!(await this.isPickerOpen())) {
			return;
		}
		try {
			await inputEl.sendKeys(Key.ENTER);
		} catch (err) {
			// The picker can close in the instant between the check above and the
			// keystroke — a failure only matters while the picker is still open.
			if (await this.isPickerOpen()) {
				throw err;
			}
		}
	}

	/**
	 * Best-effort check whether this input/picker widget is still displayed.
	 * A hidden, detached or stale widget counts as closed.
	 */
	private async isPickerOpen(): Promise<boolean> {
		try {
			return await this.isDisplayed();
		} catch {
			return false;
		}
	}

	/**
	 * Cancel the input field by pressing Escape
	 * @returns Promise resolving when the input is cancelled
	 */
	async cancel(): Promise<void> {
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		await input.sendKeys(Key.ESCAPE);
	}

	/**
	 * Clear the input field
	 * @returns Promise resolving when the field is cleared
	 */
	async clear(): Promise<void> {
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		// The quick input can be found before it accepts keys (it is still being shown), which is
		// slow in a hidden or Xvfb window, so retry for a moment instead of failing at once.
		// VS Code 1.40 breaks the default clear method, use select all + back space instead
		await this.getWaitHelper().withRetry(() => input.sendKeys(Key.END, Key.chord(Key.SHIFT, Key.HOME), Key.BACK_SPACE), {
			maxRetries: 30,
			retryDelay: 100,
			isRetryable: (e) => e instanceof error.ElementNotInteractableError,
		});
		if ((await input.getAttribute('value'))!.length > 0) {
			await input.sendKeys(Key.END, Key.chord(Key.SHIFT, Key.HOME), Key.BACK_SPACE);
		}
	}

	/**
	 * Select (click) a quick pick option. Will scroll through the quick picks to find the item.
	 * Search for the item can be done by its text, or index in the quick pick menu.
	 * Note that scrolling does not affect the item's index, but it will
	 * replace some items in the DOM (thus they become unreachable)
	 *
	 * @param indexOrText index (number) or text (string) of the item to search by
	 * @returns Promise resolving when the given quick pick is selected
	 */
	async selectQuickPick(indexOrText: string | number): Promise<void> {
		const pick = await this.findQuickPick(indexOrText);
		if (pick) {
			await pick.select();
		} else {
			await this.resetPosition();
		}
	}

	/**
	 * Select/Deselect all quick picks using the 'select all' checkbox
	 * If multiple selection is disabled on the input box, no action is performed
	 *
	 * @param state true to select all, false to deselect all
	 * @returns Promise resolving when all quick picks have been toggled to desired state
	 */
	async toggleAllQuickPicks(state: boolean): Promise<void> {
		const selectAllCheckbox = await this.findElement(Input.locators.Input.quickPickSelectAll);
		if (!selectAllCheckbox) {
			return;
		}
		const isSelected = await selectAllCheckbox.getAttribute(Input.locators.Input.quickPickIsSelected);
		const selected = isSelected === 'true' || (await selectAllCheckbox.isSelected());

		if (selected !== state) {
			await selectAllCheckbox.click();
		}
	}

	/**
	 * Scroll through the quick picks to find an item by the name or index
	 * @param indexOrText index (number) or text (string) of the item to search by
	 * @returns Promise resolving to QuickPickItem if found, to undefined otherwise
	 */
	async findQuickPick(indexOrText: string | number): Promise<QuickPickItem | undefined> {
		const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
		const first = await this.findElements(Input.locators.Input.quickPickPosition(1));
		if (first.length < 1) {
			await this.resetPosition();
		}
		let endReached = false;

		while (!endReached) {
			const picks = await this.getQuickPicks();
			for (const pick of picks) {
				try {
					const lastRow = await this.findElements(Input.locators.DefaultTreeSection.lastRow);
					if (lastRow.length > 0) {
						endReached = true;
					} else if ((await pick.getAttribute('aria-posinset')) === (await pick.getAttribute('aria-setsize'))) {
						endReached = true;
					}
					if (typeof indexOrText === 'string') {
						const text = await pick.getLabel();
						if (text.indexOf(indexOrText) > -1) {
							return pick;
						}
					} else if (indexOrText === pick.getIndex()) {
						return pick;
					}
				} catch (e: any) {
					if (e.name === 'StaleElementReferenceError') {
						continue;
					}
					throw e;
				}
			}
			if (!endReached) {
				await input.sendKeys(Key.PAGE_DOWN);
			}
		}
		return undefined;
	}

	/**
	 * Retrieve the title of an input box if it has one
	 * @returns Promise resolving to title if it exists, to undefined otherwise
	 */
	async getTitle(): Promise<string | undefined> {
		const titleBar = await this.findElements(Input.locators.Input.titleBar);
		if (titleBar.length > 0 && (await titleBar[0].isDisplayed())) {
			return (await titleBar[0].findElement(Input.locators.Input.title)).getText();
		}
	}

	/**
	 * Click on the back button if it exists
	 * @returns Promise resolving to true if a button was clicked, to false otherwise
	 */
	async back(): Promise<boolean> {
		const titleBar = await this.findElements(Input.locators.Input.titleBar);
		if (titleBar.length > 0 && (await titleBar[0].isDisplayed())) {
			const backBtn = await titleBar[0].findElements(Input.locators.Input.backButton);
			if (backBtn.length > 0 && (await backBtn[0].isEnabled())) {
				await backBtn[0].click();
				return true;
			}
		}
		return false;
	}

	/**
	 * Retrieve the buttons displayed in the input title bar.
	 * This includes the Back button when it is shown.
	 * @returns Promise resolving to an array of QuickInputAction objects
	 */
	async getButtons(): Promise<QuickInputAction[]> {
		const titleBars = await this.findElements(Input.locators.Input.titleBar);
		if (titleBars.length === 0 || !(await titleBars[0].isDisplayed())) {
			return [];
		}

		const elements = await titleBars[0].findElements(Input.locators.Input.titleBarButtons);
		const buttons: QuickInputAction[] = [];

		for (const element of elements) {
			try {
				if (await element.isDisplayed()) {
					buttons.push(await new QuickInputAction(element, this).wait());
				}
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}

		return buttons;
	}

	/**
	 * Retrieve a title-bar button by its label or tooltip.
	 * @param label Label or tooltip of the button
	 * @returns Promise resolving to the matching QuickInputAction
	 * @throws ElementNotFoundError if no matching button exists
	 */
	async getButton(label: string): Promise<QuickInputAction> {
		const buttons = await this.getButtons();
		const availableButtons: { button: QuickInputAction; label: string }[] = [];

		for (const button of buttons) {
			try {
				const buttonLabel = await button.getLabel();
				availableButtons.push({ button, label: buttonLabel });
				if (buttonLabel === label) {
					return button;
				}
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}

		const buttonWithoutKeybinding = availableButtons.find(({ label: buttonLabel }) => {
			const keybindingStart = buttonLabel.lastIndexOf(' (');
			return keybindingStart !== -1 && buttonLabel.endsWith(')') && buttonLabel.slice(0, keybindingStart) === label;
		});
		if (buttonWithoutKeybinding) {
			return buttonWithoutKeybinding.button;
		}

		throw new ElementNotFoundError(
			`Quick Input title-bar button "${label}" was not found. Available buttons: ${availableButtons.map(({ label: buttonLabel }) => buttonLabel).join(', ') || 'none'}.`,
		);
	}
	/**
	 * Find whether the input box has an active progress bar
	 * @returns Promise resolving to true/false
	 */
	abstract hasProgress(): Promise<boolean>;

	/**
	 * Retrieve the quick pick items currently available in the DOM
	 * (visible in the quick pick menu)
	 * @returns Promise resolving to array of QuickPickItem objects
	 */
	abstract getQuickPicks(): Promise<QuickPickItem[]>;

	private async resetPosition(): Promise<void> {
		const text = await this.getText();
		await this.clear();

		// handle path as path, not as text - use platform-specific separator
		const hasTrailingSeparator = text.endsWith(sep);
		if (hasTrailingSeparator) {
			await this.setText(text.slice(0, -1));
			const input = await this.findElement(Input.locators.Input.inputBox).findElement(Input.locators.Input.input);
			await input.sendKeys(sep);
		} else {
			await this.setText(text);
		}
	}
}

/**
 * Page object representing a quick pick option in the input box
 */
export class QuickPickItem extends AbstractElement {
	private index: number;

	constructor(index: number, input: Input, isMultiSelect = false) {
		let locator = Input.locators.Input.quickPickIndex(index);
		if (input instanceof QuickOpenBox) {
			locator = Input.locators.Input.quickPickPosition(index);
		}

		if (isMultiSelect) {
			locator = Input.locators.Input.multiSelectIndex(index);
		}

		super(locator, input);
		this.index = index;
	}

	/**
	 * Get the label of the quick pick item
	 */
	async getLabel(): Promise<string> {
		return await this.findElement(Input.locators.Input.quickPickLabel).getText();
	}

	/**
	 * Get the description of the quick pick item
	 */
	async getDescription(): Promise<string | undefined> {
		try {
			return await this.findElement(Input.locators.Input.quickPickDescription).getText();
		} catch (err) {
			return undefined;
		}
	}

	/**
	 * Get the detail of the quick pick item, if present
	 */
	async getDetail(): Promise<string | undefined> {
		const details = await this.findElements(Input.locators.Input.quickPickDetail);
		if (details.length === 0 || !(await details[0].isDisplayed())) {
			return undefined;
		}
		return details[0].getText();
	}

	/**
	 * Get the index of the quick pick item
	 */
	getIndex(): number {
		return this.index;
	}

	/**
	 * Select (click) the quick pick item
	 * @returns Promise resolving when the item has been clicked
	 */
	async select(): Promise<void> {
		await this.click();
	}

	/**
	 * Checks if QuickPickItem is selected.
	 * @returns Promise resolving to true/false.
	 */
	async isSelected(): Promise<boolean> {
		const checked = await this.getAttribute(Input.locators.Input.quickPickIsSelected);
		if (checked === 'true') {
			return true;
		}
		return false;
	}

	/**
	 * Retrieve the actions on QuickPickItem.
	 * @returns Promise resolving to array of QuickInputAction objects.
	 */
	async getActions(): Promise<QuickInputAction[]> {
		const actions: QuickInputAction[] = [];
		const elements = await this.findElements(Input.locators.Input.button);
		for (const element of elements) {
			try {
				actions.push(await new QuickInputAction(element, this).wait());
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}
		return actions;
	}

	/**
	 * Retrieve the specific action on QuickPickItem.
	 * @param label Name of QuickPickItem.
	 * @returns Promise resolving QuickInputAction if item exists or undefined.
	 */
	async getAction(label: string): Promise<QuickInputAction | undefined> {
		const actions = await this.getActions();
		for (const action of actions) {
			try {
				if ((await action.getLabel()) === label) {
					return action;
				}
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}
	}
}

/**
 * Action bound to a QuickPickItem.
 */
export class QuickInputAction extends AbstractElement {
	constructor(element: WebElement, viewPart: Input | QuickPickItem) {
		super(element, viewPart);
	}

	/**
	 * Get label of the action button.
	 */
	async getLabel(): Promise<string> {
		const value = await this.getAttribute(Input.locators.ViewSection.buttonLabel);
		if (value === null) {
			throw new NullAttributeError(`${this.constructor.name}.getLabel returned null`);
		}
		return value;
	}
}
