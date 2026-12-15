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
import { WebElement, Key, until, error } from 'selenium-webdriver';
import { TitleBar } from '../menu/TitleBar';
import { SideBarView } from '../sidebar/SideBarView';
import { ActivityBar } from '../activityBar/ActivityBar';
import { StatusBar } from '../statusBar/StatusBar';
import { EditorTabNotFound, EditorView } from '../editor/EditorView';
import { BottomBarPanel } from '../bottomBar/BottomBarPanel';
import { Notification, StandaloneNotification } from './Notification';
import { NotificationsCenter } from './NotificationsCenter';
import { QuickOpenBox } from './input/QuickOpenBox';
import { SettingsEditor } from '../editor/SettingsEditor';
import { InputBox } from './input/InputBox';
import { satisfies } from 'compare-versions';

/**
 * Handler for general workbench related actions
 */
export class Workbench extends AbstractElement {
	/** How many times openCommandPrompt presses the shortcut before it gives up */
	private static readonly COMMAND_PROMPT_ATTEMPTS = 3;

	constructor() {
		super(Workbench.locators.Workbench.constructor);
	}

	/**
	 * Get a title bar handle
	 */
	getTitleBar(): TitleBar {
		return new TitleBar();
	}

	/**
	 * Get a side bar handle
	 */
	getSideBar(): SideBarView {
		return new SideBarView();
	}

	/**
	 * Get an activity bar handle
	 */
	getActivityBar(): ActivityBar {
		return new ActivityBar();
	}

	/**
	 * Get a status bar handle
	 */
	getStatusBar(): StatusBar {
		return new StatusBar();
	}

	/**
	 * Get a bottom bar handle
	 */
	getBottomBar(): BottomBarPanel {
		return new BottomBarPanel();
	}

	/**
	 * Get a handle for the editor view
	 */
	getEditorView(): EditorView {
		return new EditorView();
	}

	/**
	 * Get all standalone notifications (notifications outside the notifications center)
	 * @returns Promise resolving to array of Notification objects
	 */
	async getNotifications(): Promise<Notification[]> {
		const notifications: Notification[] = [];
		let container: WebElement;
		try {
			container = await this.findElement(Workbench.locators.Workbench.notificationContainer);
		} catch (err) {
			return [];
		}
		const elements = await container.findElements(Workbench.locators.Workbench.notificationItem);

		for (const element of elements) {
			try {
				notifications.push(await new StandaloneNotification(element).wait());
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}
		return notifications;
	}

	/**
	 * Opens the notifications center
	 * @returns Promise resolving to NotificationsCenter object
	 */
	async openNotificationsCenter(): Promise<NotificationsCenter> {
		return await new StatusBar().openNotificationsCenter();
	}

	/**
	 * Opens the settings editor
	 *
	 * @returns promise that resolves to a SettingsEditor instance
	 */
	async openSettings(): Promise<SettingsEditor> {
		await this.executeCommand('Preferences: Open User Settings');
		const editorView = new EditorView();
		// The Settings tab can be in the DOM before its title can be read (seen in a hidden
		// window on Linux), so wait for the tab instead of looking it up only once.
		await this.getWaitHelper().forCondition(
			async () => {
				try {
					return await editorView.getTabByTitle('Settings');
				} catch (e) {
					if (e instanceof EditorTabNotFound) {
						return undefined;
					}
					throw e;
				}
			},
			{ timeout: 10_000, message: 'Settings editor tab did not appear' },
		);
		await editorView.openEditor('Settings');
		await Workbench.driver.wait(until.elementLocated(Workbench.locators.Editor.constructor), 10_000);
		// Wait for settings editor to fully load
		const editor = new SettingsEditor();
		await this.getWaitHelper().forStable(editor, { timeout: 2000 });
		return editor;
	}

	/**
	 * Open the VS Code command line prompt
	 * @returns Promise resolving to InputBox (vscode 1.44+) or QuickOpenBox (vscode up to 1.43) object
	 */
	async openCommandPrompt(): Promise<QuickOpenBox | InputBox> {
		if (satisfies(Workbench.versionInfo.version, '<1.44.0') && !(await this.hasOpenWebview())) {
			await this.pressCommandPromptKeys();
			return await QuickOpenBox.create();
		}
		return await this.openCommandPromptInputBox(Workbench.COMMAND_PROMPT_ATTEMPTS);
	}

	/**
	 * Press the key that opens the command prompt, then wait for the input box.
	 * A webview that is still loading can take focus right after the key press and swallow it,
	 * which leaves the command prompt closed. When the input box does not show up in time,
	 * press the key again instead of failing.
	 */
	private async openCommandPromptInputBox(attemptsLeft: number): Promise<InputBox> {
		await this.pressCommandPromptKeys();
		const lastAttempt = attemptsLeft <= 1;
		try {
			return await InputBox.create(lastAttempt ? 5000 : 2000);
		} catch (e) {
			if (lastAttempt || !(e instanceof error.TimeoutError)) {
				throw e;
			}
		}
		return await this.openCommandPromptInputBox(attemptsLeft - 1);
	}

	private async hasOpenWebview(): Promise<boolean> {
		return (await new EditorView().findElements(EditorView.locators.EditorView.webView)).length > 0;
	}

	private async pressCommandPromptKeys(): Promise<void> {
		// keyboard shortcuts do not reach the workbench while a webview iframe has focus,
		// so send F1 to the active editor tab instead
		if (await this.hasOpenWebview()) {
			const tab = await new EditorView().getActiveTab();
			if (tab) {
				await tab.sendKeys(Key.F1);
				return;
			}
		}
		// release the modifiers, keys left down stay held for later input and turn clicks and typing into shortcuts
		await this.getDriver().actions().keyDown(Workbench.ctlKey).keyDown(Key.SHIFT).sendKeys('p').keyUp(Key.SHIFT).keyUp(Workbench.ctlKey).perform();
	}

	/**
	 * Open the command prompt, type in a command and execute
	 * @param command text of the command to be executed
	 * @returns Promise resolving when the command prompt is confirmed
	 */
	async executeCommand(command: string): Promise<void> {
		const prompt = await this.openCommandPrompt();
		await prompt.setText(`>${command}`);
		const quickPicks = await Promise.all((await prompt.getQuickPicks()).map((item) => item.getLabel()));
		if (quickPicks.includes(command)) {
			await prompt.selectQuickPick(command);
		} else {
			await prompt.confirm();
		}
	}
}
