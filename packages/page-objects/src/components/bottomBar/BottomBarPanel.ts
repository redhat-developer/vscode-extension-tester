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
import { until, WebElement } from 'selenium-webdriver';
import { ProblemsView, OutputView, DebugConsoleView, TerminalView, EditorView, Workbench } from '../..';

/**
 * Page object for the bottom view panel
 */
export class BottomBarPanel extends AbstractElement {
	constructor() {
		super(BottomBarPanel.locators.BottomBarPanel.constructor, BottomBarPanel.locators.Workbench.constructor);
	}

	/**
	 * Open/Close the bottom bar panel
	 * @param open true to open. false to close
	 * @returns Promise resolving when the view visibility is toggled
	 */
	async toggle(open: boolean): Promise<void> {
		try {
			const tab = await new EditorView().getActiveTab();
			await tab?.click();
		} catch (err) {
			// ignore and move on
		}
		const height = (await this.getRect()).height;
		if ((open && height === 0) || (!open && height > 0)) {
			if (open) {
				await this.getDriver().actions().clear();
				// release the modifier, a key left down stays held for later input and turns typing into shortcuts
				await this.getDriver().actions().keyDown(BottomBarPanel.ctlKey).sendKeys('j').keyUp(BottomBarPanel.ctlKey).perform();
				await this.wait();
			} else {
				await this.closePanel();
				await this.getDriver().wait(until.elementIsNotVisible(this), 5_000);
			}
		}
	}

	/**
	 * Open the Problems view in the bottom panel
	 * @returns Promise resolving to a ProblemsView object
	 */
	async openProblemsView(): Promise<ProblemsView> {
		await this.openTab(BottomBarPanel.locators.BottomBarPanel.problemsTab);
		return new ProblemsView(this).wait();
	}

	/**
	 * Open the Output view in the bottom panel
	 * @returns Promise resolving to OutputView object
	 */
	async openOutputView(): Promise<OutputView> {
		await this.openTab(BottomBarPanel.locators.BottomBarPanel.outputTab);
		return new OutputView(this).wait();
	}

	/**
	 * Open the Debug Console view in the bottom panel
	 * @returns Promise resolving to DebugConsoleView object
	 */
	async openDebugConsoleView(): Promise<DebugConsoleView> {
		await this.openTab(BottomBarPanel.locators.BottomBarPanel.debugTab);
		return new DebugConsoleView(this).wait();
	}

	/**
	 * Open the Terminal view in the bottom panel
	 * @returns Promise resolving to TerminalView object
	 */
	async openTerminalView(): Promise<TerminalView> {
		await this.openTab(BottomBarPanel.locators.BottomBarPanel.terminalTab);
		return new TerminalView(this).wait();
	}

	/**
	 * Maximize the the bottom panel if not maximized
	 * @returns Promise resolving when the maximize button is pressed
	 */
	async maximize(): Promise<void> {
		await this.resize(BottomBarPanel.locators.BottomBarPanel.maximize);
	}

	/**
	 * Restore the the bottom panel if maximized
	 * @returns Promise resolving when the restore button is pressed
	 */
	async restore(): Promise<void> {
		await this.resize(BottomBarPanel.locators.BottomBarPanel.restore);
	}

	/**
	 * Opens (or focuses) a tab in the bottom bar panel by its title.
	 *
	 * @param title The exact name of the tab to be opened or focused.
	 * @returns A promise that resolves when the tab is opened or focused.
	 */
	public async openTab(title: string) {
		await this.toggle(true);
		const tabContainer = await this.findElement(BottomBarPanel.locators.BottomBarPanel.tabContainer);
		try {
			const tabs = await tabContainer.findElements(BottomBarPanel.locators.BottomBarPanel.tab(title));
			if (tabs.length > 0) {
				await tabs[0].click();
			} else {
				const label = await tabContainer.findElement(BottomBarPanel.locators.BottomBarPanel.openTabElement(title));
				await label.click();
			}
		} catch (err) {
			await new Workbench().executeCommand(`${title}: Focus on ${title} View`);
		}
	}

	private async resize(label: string) {
		await this.toggle(true);
		// The resize action button may briefly be non-interactable (or get replaced)
		// while the panel's open/maximize animation is running — poll the click
		// instead of failing on the first attempt.
		await this.getDriver()
			.wait(
				async () => {
					let action: WebElement;
					try {
						action = await this.findElement(BottomBarPanel.locators.BottomBarPanel.globalActions).findElement(
							BottomBarPanel.locators.BottomBarPanel.action(label),
						);
					} catch (err) {
						// the panel is already maximized/restored — the action is absent
						return true;
					}
					try {
						await action.click();
						return true;
					} catch (err) {
						// not interactable or stale mid-animation — retry
						return false;
					}
				},
				5000,
				`BottomBarPanel: could not click the '${label}' action`,
			)
			.catch(() => {
				// keep previous lenient behavior — resize is best-effort
			});
	}

	public async closePanel() {
		const closeButton = await this.findElement(BottomBarPanel.locators.BottomBarPanel.closeAction);
		await closeButton.click();
	}
}
