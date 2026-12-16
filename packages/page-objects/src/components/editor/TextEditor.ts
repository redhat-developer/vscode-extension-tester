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

import { ContentAssist, ContextMenu, InputBox, CodeActionMenu } from '../..';
import { Key, until, WebElement, error } from 'selenium-webdriver';
import { fileURLToPath } from 'node:url';
import { StatusBar } from '../statusBar/StatusBar';
import { Editor } from './Editor';
import { ElementWithContextMenu } from '../ElementWithContextMenu';
import { AbstractElement } from '../AbstractElement';
import { Breakpoint } from './Breakpoint';
import { satisfies } from 'compare-versions';

export class BreakpointError extends Error {}

/**
 * Page object representing the active text editor
 */
export class TextEditor extends Editor {
	breakPoints: number[] = [];

	/**
	 * Find whether the active editor has unsaved changes
	 * @returns Promise resolving to true/false
	 */
	async isDirty(): Promise<boolean> {
		const tab = await this.enclosingItem.findElement(TextEditor.locators.TextEditor.activeTab);
		const klass = (await tab.getAttribute('class'))!;
		return klass.includes('dirty');
	}

	/**
	 * Saves the active editor
	 * @returns Promise resolving when ctrl+s is invoked
	 */
	async save(): Promise<void> {
		const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
		await inputarea.sendKeys(Key.chord(TextEditor.ctlKey, 's'));
	}

	/**
	 * Open the Save as prompt
	 *
	 * @returns InputBox serving as a simple file dialog
	 */
	async saveAs(): Promise<InputBox> {
		const tab = await this.getTab();
		await tab.sendKeys(Key.chord(TextEditor.ctlKey, Key.SHIFT, 's'));
		return await InputBox.create();
	}

	/**
	 * Retrieve the Uri of the file opened in the active editor
	 * @returns Promise resolving to editor's underlying Uri
	 */
	async getFileUri(): Promise<string> {
		const ed = await this.findElement(TextEditor.locators.TextEditor.editorContainer);
		return (await ed.getAttribute(TextEditor.locators.TextEditor.dataUri))!;
	}

	/**
	 * Retrieve the path to the file opened in the active editor.
	 * On Windows, the drive letter is returned in upper case (e.g. `C:\...`),
	 * matching what Node.js path APIs such as `path.resolve` and `__dirname` produce.
	 * @returns Promise resolving to editor's underlying file path
	 */
	async getFilePath(): Promise<string> {
		const filePath = fileURLToPath(await this.getFileUri());
		// VS Code serializes file URIs with a lower case drive letter (file:///c%3A/...)
		return filePath.replace(/^[a-z](?=:)/, (drive) => drive.toUpperCase());
	}

	/**
	 * Open Quick Fix at the cursor. Throws a timeout error if no actions appear.
	 * @param timeout maximum time in milliseconds to wait for the menu
	 */
	async openQuickFix(timeout: number = 5000): Promise<CodeActionMenu> {
		if (!Number.isFinite(timeout) || timeout <= 0) {
			throw new RangeError('Quick Fix timeout must be a positive finite number');
		}
		const widget = TextEditor.locators.CodeActionMenu.constructor;
		// Ctrl+. can accept the focused action if an action menu is already open.
		for (const popup of await this.getDriver().findElements(widget)) {
			if (await new CodeActionMenu(popup).isOpen(true)) {
				throw new Error('An action menu is already open');
			}
		}
		const input = await this.findElement(TextEditor.locators.Editor.inputArea);
		await input.sendKeys(Key.chord(TextEditor.ctlKey, '.'));
		const menu = await this.getDriver().wait(
			async () => {
				try {
					for (const popup of await this.findElements(widget)) {
						const candidate = new CodeActionMenu(popup);
						if ((await candidate.isOpen(true)) && (await popup.findElements(TextEditor.locators.CodeActionMenu.item)).length) {
							return candidate;
						}
					}
				} catch (err) {
					if (!(err instanceof error.StaleElementReferenceError)) {
						throw err;
					}
				}
				return undefined;
			},
			timeout,
			'No Quick Fix actions appeared at the cursor',
		);
		return menu!;
	}

	/**
	 * Open/Close the content assistant at the current position in the editor by sending the default
	 * keyboard shortcut signal
	 * @param open true to open, false to close
	 * @returns Promise resolving to ContentAssist object when opening, void otherwise
	 */
	async toggleContentAssist(open: boolean): Promise<ContentAssist | void> {
		return this.withRecovery(async (self) => {
			let isHidden = true;
			try {
				const assist = await self.findElement(TextEditor.locators.ContentAssist.constructor);
				const klass = (await assist.getAttribute('class'))!;
				const visibility = await assist.getCssValue('visibility');
				isHidden = klass.indexOf('visible') < 0 || visibility === 'hidden';
			} catch (err) {
				isHidden = true;
			}
			const inputarea = await self.findElement(TextEditor.locators.Editor.inputArea);

			if (open) {
				if (isHidden) {
					await inputarea.sendKeys(Key.chord(Key.CONTROL, Key.SPACE));
					await self.getDriver().wait(until.elementLocated(TextEditor.locators.ContentAssist.constructor), 2000);
				}
				const assist = await new ContentAssist(self).wait();
				await self.getDriver().wait(() => {
					return assist.isLoaded();
				}, 10000);
				return assist;
			} else {
				if (!isHidden) {
					await inputarea.sendKeys(Key.ESCAPE);
				}
			}
		});
	}

	/**
	 * Find out whether this editor currently has VS Code keyboard focus
	 * @returns Promise resolving to true when the editor's text input is focused
	 */
	async hasFocus(): Promise<boolean> {
		const container = await this.findElement(TextEditor.locators.TextEditor.editorContainer);
		const klass = (await container.getAttribute('class')) ?? '';
		return klass.split(/\s+/).includes('focused');
	}

	/**
	 * Bring VS Code keyboard focus into this editor without moving the cursor.
	 *
	 * Editor commands (select all, clipboard actions, the `:Ln,Col` go-to prompt)
	 * and the status bar cursor position all target whichever editor VS Code has
	 * focused, and the editor's zero-width `native-edit-context` input element only
	 * accepts keys while it is the focused element. With several editor groups open
	 * this makes the page object act on its own editor instance instead of on the
	 * group that happened to be focused before.
	 *
	 * @returns Promise resolving once the editor has focus
	 */
	async focus(): Promise<void> {
		if (await this.hasFocus()) {
			return;
		}
		const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
		await this.getDriver().executeScript('arguments[0].focus()', inputarea);
		await this.getWaitHelper().forCondition(() => this.hasFocus(), {
			timeout: 2000,
			pollInterval: 50,
			message: 'Editor did not receive focus',
		});
	}

	/**
	 * Open the command palette with this editor focused, so editor commands
	 * (select all, clipboard actions, the `:Ln,Col` go-to prompt) run against
	 * this editor instance.
	 *
	 * Focus is moved into this editor first, then the palette is opened with the
	 * global `Ctrl/Cmd+Shift+P` chord. `Workbench.openCommandPrompt()` cannot be
	 * reused here: while any webview editor is open it sends the key to the first
	 * active tab of whatever group, which need not be this editor's group.
	 */
	private async openCommandPrompt(): Promise<InputBox> {
		await this.focus();
		await this.getDriver()
			.actions()
			.keyDown(AbstractElement.ctlKey)
			.keyDown(Key.SHIFT)
			.sendKeys('p')
			.keyUp(Key.SHIFT)
			.keyUp(AbstractElement.ctlKey)
			.perform();
		return await InputBox.create();
	}

	/**
	 * Execute a command from the command palette opened on this editor
	 * @param command id or title of the command
	 */
	private async executeCommand(command: string): Promise<void> {
		const prompt = await this.openCommandPrompt();
		await prompt.setText(`>${command}`);
		const quickPicks = await Promise.all((await prompt.getQuickPicks()).map((item) => item.getLabel()));
		if (quickPicks.includes(command)) {
			await prompt.selectQuickPick(command);
		} else {
			await prompt.confirm();
		}
	}

	/**
	 * Get all text from the editor
	 * @returns Promise resolving to editor text
	 */
	async getText(): Promise<string> {
		return this.withRecovery(async (self) => {
			const clipboard = (await import('clipboardy')).default;
			let originalClipboard = '';
			try {
				originalClipboard = clipboard.readSync();
			} catch (error) {
				// workaround issue https://github.com/redhat-developer/vscode-extension-tester/issues/835
				// do not fail if clipboard is empty
			}

			// The status bar position, the select-all/copy commands and the cursor
			// restore below all act on the focused editor: make sure it is this one.
			await self.focus();

			// Store current position. It is only used to put the cursor back afterwards, so a status
			// bar that does not show it (focus coming back from a webview can be slow) must not fail the read.
			const position = await self.getCoordinates().catch(() => undefined);

			// Select/copy contents
			await self.executeCommand('editor.action.selectAll');
			await self.executeCommand('editor.action.clipboardCopyAction');

			// Wait for clipboard operation to complete
			await self.getWaitHelper().forCondition(
				async () => {
					try {
						const currentClip = clipboard.readSync();
						return currentClip !== originalClipboard || currentClip.length > 0;
					} catch {
						return false;
					}
				},
				{ timeout: 2000, pollInterval: 50, message: 'Clipboard copy operation did not complete' },
			);
			const text = clipboard.readSync();

			if (originalClipboard.length > 0) {
				clipboard.writeSync(originalClipboard);
			}

			try {
				// Restore original cursor position
				if (position) {
					await self.setCursor(position[0], position[1]);
				}
			} catch {
				await self.sendKeys(Key.UP);
			}

			return text;
		});
	}

	/**
	 * Replace the contents of the editor with a given text
	 * @param text text to type into the editor
	 * @param formatText format the new text, default false
	 * @returns Promise resolving once the new text is copied over
	 */
	async setText(text: string, formatText: boolean = false): Promise<void> {
		const clipboard = (await import('clipboardy')).default;
		let originalClipboard = '';
		try {
			originalClipboard = clipboard.readSync();
		} catch (error) {
			// workaround issue https://github.com/redhat-developer/vscode-extension-tester/issues/835
			// do not fail if clipboard is empty
		}
		await this.focus();
		const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
		clipboard.writeSync(text);
		await this.executeCommand('editor.action.selectAll');
		await inputarea.sendKeys(Key.chord(TextEditor.ctlKey, 'v'));
		if (originalClipboard.length > 0) {
			clipboard.writeSync(originalClipboard);
		}
		if (formatText) {
			await this.formatDocument();
		}
	}

	/**
	 * Deletes all text within the editor
	 * @returns Promise resolving once the text is deleted
	 */
	async clearText(): Promise<void> {
		// Dismiss any open menu or overlay first (e.g. context menu left open after
		// formatDocument), then focus the editor container so the inputArea becomes
		// interactable.  We press Escape via the driver (safe regardless of focus) and
		// click the outer editor element — NOT the native-edit-context, which cannot
		// receive a synthetic click when it is not the active focus target.
		await this.getDriver().actions().sendKeys(Key.ESCAPE).perform();
		await this.enclosingItem.click();
		return this.withRecovery(async (self) => {
			const input = await self.findElement(TextEditor.locators.Editor.inputArea);
			await input.sendKeys(Key.chord(TextEditor.ctlKey, 'a'));
			await input.sendKeys(Key.BACK_SPACE);
		});
	}

	/**
	 * Get text from a given line
	 * @param line number of the line to retrieve
	 * @returns Promise resolving to text at the given line number
	 */
	async getTextAtLine(line: number): Promise<string> {
		const text = await this.getText();
		const lines = text.split('\n');
		if (line < 1 || line > lines.length) {
			throw new Error(`Line number ${line} does not exist`);
		}
		return lines[line - 1];
	}

	/**
	 * Replace the contents of a line with a given text
	 * @param line number of the line to edit
	 * @param text text to set at the line
	 * @returns Promise resolving when the text is typed in
	 */
	async setTextAtLine(line: number, text: string): Promise<void> {
		if (line < 1 || line > (await this.getNumberOfLines())) {
			throw new Error(`Line number ${line} does not exist`);
		}
		const lines = (await this.getText()).split('\n');
		lines[line - 1] = text;
		await this.setText(lines.join('\n'));
	}

	/**
	 * Get line number that contains the given text. Not suitable for multi line inputs.
	 *
	 * @param text text to search for
	 * @param occurrence select which occurrence of the search text to look for in case there are multiple in the document, defaults to 1 (the first instance)
	 *
	 * @returns Number of the line that contains the start of the given text. -1 if no such text is found.
	 * If occurrence number is specified, searches until it finds as many instances of the given text.
	 * Returns the line number that holds the last occurrence found this way.
	 */
	async getLineOfText(text: string, occurrence = 1): Promise<number> {
		return (await this.findTextOccurrence(text, occurrence))[0];
	}

	/**
	 * Find and select a given text. Not usable for multi line selection.
	 *
	 * @param text text to select
	 * @param occurrence specify which occurrence of text to select if multiple are present in the document
	 */
	async selectText(text: string, occurrence = 1): Promise<void> {
		const [lineNum, column] = await this.findTextOccurrence(text, occurrence);
		if (lineNum < 1) {
			throw new Error(`Text '${text}' not found`);
		}

		await this.setCursor(lineNum, column);

		let actions = this.getDriver().actions();
		await actions.clear();
		actions.keyDown(Key.SHIFT);
		for (let i = 0; i < text.length; i++) {
			actions = actions.sendKeys(Key.RIGHT);
		}
		actions = actions.keyUp(Key.SHIFT);
		await actions.perform();
		// Wait for selection to be rendered
		await this.getWaitHelper().forCondition(
			async () => {
				const selection = await this.findElements(TextEditor.locators.TextEditor.selection);
				return selection.length > 0;
			},
			{ timeout: 2000, pollInterval: 50, message: 'Text selection did not appear' },
		);
		// The selection appears after the first key press, while the rest of the queued key presses can
		// still be processing. Wait until the status bar reports the whole text as selected, so that
		// callers reading the cursor position or the selection see the final state.
		const statusBar = new StatusBar();
		await this.getWaitHelper()
			.forCondition(async () => (await statusBar.getCurrentPosition()).includes(`(${text.length} selected)`), { timeout: 2000, pollInterval: 50 })
			.catch(() => {
				/* The selection count can differ from text.length (e.g. line endings), keep the selection as it is */
			});
	}

	/**
	 * Get the text that is currently selected as string
	 */
	async getSelectedText(): Promise<string> {
		const clipboard = (await import('clipboardy')).default;
		let originalClipboard = '';
		try {
			originalClipboard = clipboard.readSync();
		} catch (error) {
			// workaround issue https://github.com/redhat-developer/vscode-extension-tester/issues/835
			// do not fail if clipboard is empty
		}
		if (process.platform !== 'darwin') {
			const selection = await this.getSelection();
			if (!selection) {
				return '';
			}
			const menu = await selection.openContextMenu();
			await menu.select('Copy');
		} else {
			const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
			await inputarea.sendKeys(Key.chord(TextEditor.ctlKey, 'c'));
			await inputarea.sendKeys(Key.UP);
		}
		// Wait for clipboard operation to complete
		await this.getWaitHelper().forCondition(
			async () => {
				try {
					const currentClip = clipboard.readSync();
					return currentClip !== originalClipboard;
				} catch {
					return false;
				}
			},
			{ timeout: 2000, pollInterval: 50, message: 'Copy operation did not complete' },
		);
		const text = clipboard.readSync();
		if (originalClipboard.length > 0) {
			clipboard.writeSync(originalClipboard);
		}
		return text;
	}

	/**
	 * Get the selection block as a page object
	 * @returns Selection page object
	 */
	async getSelection(): Promise<Selection | undefined> {
		const selection = await this.findElements(TextEditor.locators.TextEditor.selection);
		if (selection.length < 1) {
			return undefined;
		}
		return new Selection(selection[0], this);
	}

	async openFindWidget(timeout: number = 2_000): Promise<FindWidget> {
		const actions = this.getDriver().actions();
		await actions.clear();
		await actions.keyDown(TextEditor.ctlKey).sendKeys('f').keyUp(TextEditor.ctlKey).perform();
		const widget = await this.getDriver().wait(until.elementLocated(TextEditor.locators.TextEditor.findWidget), timeout);
		await this.getDriver().wait(until.elementIsVisible(widget), timeout);

		return new FindWidget(widget, this);
	}

	/**
	 * Add the given text to the given coordinates
	 * @param line number of the line to type into
	 * @param column number of the column to start typing at
	 * @param text text to add
	 * @returns Promise resolving when the text is typed in
	 */
	async typeTextAt(line: number, column: number, text: string): Promise<void> {
		await this.setCursor(line, column);
		await this.typeText(text);
	}

	/**
	 * Type given text at the current coordinates
	 * @param text text to type
	 * @returns promise resolving when the text is typed in
	 */
	async typeText(text: string): Promise<void> {
		const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
		await inputarea.sendKeys(text);
	}

	/**
	 * Set cursor to given position using command prompt :Ln,Col
	 * @param line line number to set to
	 * @param column column number to set to
	 * @returns Promise resolving when the cursor has reached the given coordinates
	 */
	async setCursor(line: number, column: number, timeout: number = 2_500): Promise<void> {
		const input = await this.openCommandPrompt();
		await input.setText(`:${line},${column}`);
		try {
			await this.getWaitHelper().forCondition(
				async () => {
					const picks = await input.getQuickPicks().catch(() => []);
					return picks.length > 0;
				},
				{ timeout: 2000, pollInterval: 50 },
			);
			await input.selectQuickPick(0);
		} catch {
			await input.confirm();
		}
		await this.waitForCursorPositionAt(line, column, timeout);
	}

	/**
	 * Get indentation from the status bar for the currently opened text editor
	 * @returns \{ string, number \} object which contains label and value of indentation
	 */
	async getIndentation(): Promise<{ label: string; value: number }> {
		const indentation = await new StatusBar().getCurrentIndentation();
		const value = Number(indentation.match(/\d+/g)?.at(0));
		const label = indentation.match(/^[a-zA-Z\s]+/g)?.at(0) as string;
		return { label, value };
	}

	/**
	 * Move the cursor to the given coordinates
	 * @param line line number to move to
	 * @param column column number to move to
	 * @returns Promise resolving when the cursor has reached the given coordinates
	 */
	async moveCursor(line: number, column: number, timeout: number = 10_000): Promise<void> {
		if (line < 1 || line > (await this.getNumberOfLines())) {
			throw new Error(`Line number ${line} does not exist`);
		}
		if (column < 1) {
			throw new Error(`Column number ${column} does not exist`);
		}
		const inputarea = await this.findElement(TextEditor.locators.Editor.inputArea);
		await inputarea.getDriver().wait(
			async () => {
				await this.moveCursorToLine(inputarea, line);
				return await this.isLine(line);
			},
			timeout,
			`Unable to move cursor to line: ${line}`,
		);
		await inputarea.getDriver().wait(
			async () => {
				await this.moveCursorToColumn(inputarea, column);
				return await this.isColumn(column);
			},
			timeout,
			`Unable to move cursor to column: ${column}`,
		);
	}

	/**
	 * (private) Move the cursor to the given line coordinate
	 * @param inputArea WebElement of an editor input area
	 * @param line line number to move to
	 * @returns Promise resolving when the cursor has reached the given line coordinate
	 */
	private async moveCursorToLine(inputArea: WebElement, line: number): Promise<void> {
		const coordinates = await this.getCoordinates();
		const lineGap = coordinates[0] - line;
		const lineKey = lineGap >= 0 ? Key.UP : Key.DOWN;
		await this.pressUntil(inputArea, lineKey, coordinates, Math.abs(lineGap), (now) => now[0] === line);
	}

	/**
	 * (private) Move the cursor to the given column coordinate
	 * @param inputArea WebElement of an editor input area
	 * @param column column number to move to
	 * @returns Promise resolving when the cursor has reached the given column coordinate
	 */
	private async moveCursorToColumn(inputArea: WebElement, column: number): Promise<void> {
		const start = await this.getCoordinates();
		const columnGap = start[1] - column;
		const columnKey = columnGap >= 0 ? Key.LEFT : Key.RIGHT;
		await this.pressUntil(inputArea, columnKey, start, Math.abs(columnGap), (now) => {
			if (now[0] !== start[0]) {
				throw new Error(`Column number ${column} is not accessible on line ${start[0]}`);
			}
			return now[1] === column;
		});
	}

	/**
	 * (private) Press a key one at a time, reading the new position after each press, until the
	 * position is reached or the given number of presses is used up.
	 * @param reached whether the cursor is where it should be; may throw when it cannot get there
	 */
	private async pressUntil(
		inputArea: WebElement,
		key: string,
		coordinates: [number, number],
		pressesLeft: number,
		reached: (coordinates: [number, number]) => boolean,
	): Promise<void> {
		if (pressesLeft <= 0 || reached(coordinates)) {
			return;
		}
		await inputArea.getDriver().actions().clear();
		await inputArea.sendKeys(key);
		const next = await this.coordinatesAfterKey(coordinates);
		await this.pressUntil(inputArea, key, next, pressesLeft - 1, reached);
	}

	/**
	 * (private) Cursor coordinates after a key press. The status bar shows the new position on a later
	 * animation frame, which can take much longer than the key press on a slow or hidden window. Reading
	 * it too early returns the old position and makes the callers press the key once too often.
	 * @param previous coordinates before the key press
	 * @returns the new coordinates, or the previous ones when the cursor did not move (e.g. at the end of a line)
	 */
	private async coordinatesAfterKey(previous: [number, number], timeout: number = 1_000): Promise<[number, number]> {
		let coordinates = previous;
		try {
			await this.getDriver().wait(
				async () => {
					coordinates = await this.getCoordinates();
					return coordinates[0] !== previous[0] || coordinates[1] !== previous[1];
				},
				timeout,
				undefined,
				20,
			);
		} catch (e) {
			if (!(e instanceof error.TimeoutError)) {
				throw e;
			}
		}
		return coordinates;
	}

	/**
	 * (private) Check if the cursor is already on requested line
	 * @param line line number to check against current cursor position
	 * @returns true / false
	 */
	private async isLine(line: number): Promise<boolean> {
		const actualCoordinates = await this.getCoordinates();
		if (actualCoordinates[0] === line) {
			return true;
		}
		return false;
	}

	/**
	 * (private) Check if the cursor is already on requested column
	 * @param column column number to check against current cursor position
	 * @returns true / false
	 */
	private async isColumn(column: number): Promise<boolean> {
		const actualCoordinates = await this.getCoordinates();
		if (actualCoordinates[1] === column) {
			return true;
		}
		return false;
	}

	/**
	 * (private) Dynamic waiting for cursor position movements
	 * @param line line number to wait
	 * @param column column number to wait
	 * @param timeout default timeout
	 */
	private async waitForCursorPositionAt(line: number, column: number, timeout: number = 2_500): Promise<void> {
		(await this.waitForCursorPositionAtLine(line, timeout)) && (await this.waitForCursorPositionAtColumn(column, timeout));
	}

	/**
	 * (private) Dynamic waiting for cursor position movements at line
	 * @param line line number to wait
	 * @param timeout
	 */
	private async waitForCursorPositionAtLine(line: number, timeout: number): Promise<boolean> {
		return await this.getDriver().wait(
			async () => {
				return await this.isLine(line);
			},
			timeout,
			`Unable to set cursor at line ${line}`,
			500,
		);
	}

	/**
	 * (private) Dynamic waiting for cursor position movements at column
	 * @param column column number to wait
	 * @param timeout
	 */
	private async waitForCursorPositionAtColumn(column: number, timeout: number): Promise<boolean> {
		return await this.getDriver().wait(
			async () => {
				return await this.isColumn(column);
			},
			timeout,
			`Unable to set cursor at column ${column}`,
			500,
		);
	}

	/**
	 * (private) Find the position of text in the editor.
	 * @param text text to search for
	 * @param occurrence select which occurrence of the search text to look for in case there are multiple in the document
	 * @returns The (line, column) numbers in case the occurrence is found
	 */
	private async findTextOccurrence(text: string, occurrence: number): Promise<[number, number]> {
		let line = -1;
		let column = -1;
		let found = 0;
		const lines = (await this.getText()).split('\n');
		const tabSize = await this.getTabSize();

		for (let i = 0; i < lines.length; i++) {
			let searchIndex = -1; // start at the beginning of the line
			while ((searchIndex = lines[i].indexOf(text, searchIndex)) > -1) {
				found++;
				// Compute offset for tabs
				const nTabs = lines[i].substring(0, searchIndex + 1).split('\t').length - 1;
				const tabOffset = nTabs * (tabSize - 1); // 1 character per tab has already been counted ('\t') - now offset for the tab size
				column = searchIndex + 1 + tabOffset;
				line = i + 1;
				if (found >= occurrence) {
					return [line, column];
				}
				searchIndex += text.length;
			}
		}
		return [line, column];
	}

	/**
	 * Get number of lines in the editor
	 * @returns Promise resolving to number of lines
	 */
	async getNumberOfLines(): Promise<number> {
		const lines = (await this.getText()).split('\n');
		return lines.length;
	}

	/**
	 * Use the built-in 'Format Document' option to format the text
	 * @returns Promise resolving when the Format Document command is invoked
	 */
	async formatDocument(): Promise<void> {
		const menu = await this.openContextMenu();
		try {
			await menu.select('Format Document');
		} catch (err) {
			console.log('Warn: Format Document not available for selected language');
			if (await menu.isDisplayed()) {
				await menu.close();
			}
		}
	}

	async openContextMenu(): Promise<ContextMenu> {
		await this.getDriver().actions().contextClick(this).perform();
		const menu = await this.waitForShadowRootMenu();
		if (menu) {
			return menu;
		}
		return await super.openContextMenu();
	}

	/**
	 * Get the cursor's coordinates as an array of two numbers: `[line, column]`
	 *
	 * **Caution** line & column coordinates do not start at `0` but at `1`!
	 *
	 * @param timeout ms to wait for the status bar to show a valid position (default 5000)
	 */
	async getCoordinates(timeout: number = 5_000): Promise<[number, number]> {
		const statusBar = new StatusBar();
		// The status bar position item may not update immediately after a cursor move,
		// especially on slow CI runners. Poll until it returns a valid "Ln X, Col Y" string.
		let positionText: string = '';
		await this.getDriver().wait(
			async () => {
				try {
					// check first, so a missing item is polled here instead of waited for in the status bar
					if ((await statusBar.findElements(TextEditor.locators.StatusBar.selection)).length === 0) {
						return false;
					}
					const text = await statusBar.getCurrentPosition();
					const match = text.match(/\d+/g);
					if (match && match.length >= 2) {
						positionText = text;
						return true;
					}
				} catch {
					// Status bar item not yet available — keep polling
				}
				return false;
			},
			timeout,
			`Status bar did not show a valid cursor position within ${timeout}ms`,
		);
		const coordinates = <RegExpMatchArray>positionText.match(/\d+/g);
		return [+coordinates[0], +coordinates[1]];
	}

	private async getTabSize(): Promise<number> {
		const statusBar = new StatusBar();
		const indent = await statusBar.getCurrentIndentation();
		const matches = <RegExpMatchArray>indent.match(/\d+/g);
		return +matches[0];
	}

	/**
	 * Toggle breakpoint on a given line
	 *
	 * @param line target line number
	 * @returns promise resolving to True when a breakpoint was added, False when removed
	 */
	async toggleBreakpoint(line: number): Promise<boolean> {
		const margin = await this.findElement(TextEditor.locators.TextEditor.marginArea);
		const lineNum = await margin.findElement(TextEditor.locators.TextEditor.lineNumber(line));
		await this.getDriver().actions().move({ origin: lineNum }).perform();

		const lineOverlay = await margin.findElement(TextEditor.locators.TextEditor.lineOverlay(line));
		const breakpointContainer = satisfies(TextEditor.versionInfo.version, '>=1.80.0')
			? await this.findElement(TextEditor.locators.TextEditor.glyphMarginWidget)
			: lineOverlay;
		const breakPoint = await breakpointContainer.findElements(TextEditor.locators.TextEditor.breakpoint.generalSelector);
		if (breakPoint.length > 0) {
			if (this.breakPoints.includes(line)) {
				await breakPoint[this.breakPoints.indexOf(line)].click();
				// Wait for breakpoint to be removed
				await this.getWaitHelper().forCondition(
					async () => {
						const remaining = await breakpointContainer.findElements(TextEditor.locators.TextEditor.breakpoint.generalSelector);
						return remaining.length < breakPoint.length;
					},
					{ timeout: 1000, pollInterval: 50 },
				);
				this.breakPoints.splice(this.breakPoints.indexOf(line), 1);
				return false;
			}
		}
		const noBreak = await breakpointContainer.findElements(TextEditor.locators.TextEditor.debugHint);
		if (noBreak.length > 0) {
			await noBreak[0].click();
			// Wait for breakpoint to be added
			await this.getWaitHelper().forCondition(
				async () => {
					const added = await breakpointContainer.findElements(TextEditor.locators.TextEditor.breakpoint.generalSelector);
					return added.length > breakPoint.length;
				},
				{ timeout: 1000, pollInterval: 50 },
			);
			this.breakPoints.push(line);
			return true;
		}
		return false;
	}

	/**
	 * Get paused breakpoint if available. Otherwise, return undefined.
	 * @returns promise which resolves to either Breakpoint page object or undefined
	 */
	async getPausedBreakpoint(): Promise<Breakpoint | undefined> {
		const breakpointLocators = Breakpoint.locators.TextEditor.breakpoint;
		const breakpointContainer = satisfies(TextEditor.versionInfo.version, '>=1.80.0')
			? await this.findElement(TextEditor.locators.TextEditor.glyphMarginWidget)
			: this;
		const breakpoints = await breakpointContainer.findElements(breakpointLocators.pauseSelector);

		if (breakpoints.length === 0) {
			return undefined;
		}

		if (breakpoints.length > 1) {
			throw new BreakpointError(`unexpected number of paused breakpoints: ${breakpoints.length}; expected 1 at most`);
		}

		// get parent
		let lineElement: WebElement;
		if (satisfies(TextEditor.versionInfo.version, '>=1.80.0')) {
			const styleTopAttr = await breakpoints[0].getCssValue('top');
			lineElement = await this.findElement(TextEditor.locators.TextEditor.marginArea).findElement(
				TextEditor.locators.TextEditor.lineElement(styleTopAttr),
			);
		} else {
			lineElement = await breakpoints[0].findElement(TextEditor.locators.TextEditor.elementLevelBack);
		}
		return new Breakpoint(breakpoints[0], lineElement);
	}

	/**
	 * Get paused breakpoint on line if available. Otherwise, return undefined.
	 * @param line number of the line to retrieve
	 * @returns promise which resolves to either Breakpoint page object or undefined
	 */
	async getBreakpoint(line: number): Promise<Breakpoint | undefined> {
		const breakpoints = await this.getBreakpoints();
		for (const breakpoint of breakpoints) {
			try {
				if ((await breakpoint.getLineNumber()) === line) {
					return breakpoint;
				}
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}
		return undefined;
	}

	/**
	 * Get all breakpoints.
	 * @returns List of Breakpoints.
	 */
	async getBreakpoints(): Promise<Breakpoint[]> {
		const breakpoints: Breakpoint[] = [];

		const breakpointLocators = Breakpoint.locators.TextEditor.breakpoint;
		const isNewVersion = satisfies(TextEditor.versionInfo.version, '>=1.80.0');
		const breakpointContainer = isNewVersion ? await this.findElement(TextEditor.locators.TextEditor.glyphMarginWidget) : this;
		const breakpointsSelectors = await breakpointContainer.findElements(breakpointLocators.generalSelector);

		// When a debug session is paused at a breakpoint, VS Code renders two overlapping
		// elements with the `codicon-debug-breakpoint` class at the same vertical position
		// (the regular breakpoint dot and the stackframe arrow). Deduplicate by `top` so
		// that each line contributes at most one Breakpoint.
		const seenTops = new Set<string>();

		for (const breakpointSelector of breakpointsSelectors) {
			try {
				let lineElement: WebElement;
				if (isNewVersion) {
					const styleTopAttr = await breakpointSelector.getCssValue('top');
					if (seenTops.has(styleTopAttr)) {
						continue;
					}
					seenTops.add(styleTopAttr);
					lineElement = await this.findElement(TextEditor.locators.TextEditor.marginArea).findElement(
						TextEditor.locators.TextEditor.lineElement(styleTopAttr),
					);
				} else {
					lineElement = await breakpointSelector.findElement(TextEditor.locators.TextEditor.elementLevelBack);
				}
				breakpoints.push(new Breakpoint(breakpointSelector, lineElement));
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError') {
					continue;
				}
				throw e;
			}
		}
		return breakpoints;
	}

	/**
	 * Get all code lenses within the editor
	 * @returns list of CodeLens page objects
	 */
	async getCodeLenses(): Promise<CodeLens[]> {
		const lenses: CodeLens[] = [];
		// Use findElements so that a missing/not-yet-visible contentWidgets container
		// returns an empty array rather than throwing a TimeoutError.  The caller
		// (or the before-hook poll loop) is responsible for retrying until lenses appear.
		const widgetContainers = await this.findElements(TextEditor.locators.TextEditor.contentWidgets);
		if (widgetContainers.length === 0) {
			return lenses;
		}
		const items = await widgetContainers[0].findElements(TextEditor.locators.TextEditor.contentWidgetsElements);
		for (const item of items) {
			try {
				lenses.push(await new CodeLens(item, this).wait());
			} catch (e: any) {
				// Skip stale or not-yet-visible lens elements.  TimeoutError means the
				// lens widget exists in the DOM but is not visible yet (e.g. the editor
				// is still rendering); the caller's poll loop will retry the whole call.
				if (e.name === 'StaleElementReferenceError' || e.name === 'TimeoutError') {
					continue;
				}
				throw e;
			}
		}
		return lenses;
	}

	/**
	 * Get a code lens based on title, or zero based index
	 *
	 * @param indexOrTitle zero based index (counting from the top of the editor), or partial title of the code lens
	 * @returns CodeLens object if such a code lens exists, undefined otherwise
	 */
	async getCodeLens(indexOrTitle: number | string): Promise<CodeLens | undefined> {
		const lenses = await this.getCodeLenses();

		if (typeof indexOrTitle === 'string') {
			for (const lens of lenses) {
				try {
					const title = await lens.getText();
					const match = title.match(indexOrTitle);
					if (match && match.length > 0) {
						return lens;
					}
				} catch (e: any) {
					if (e.name === 'StaleElementReferenceError') {
						continue;
					}
					throw e;
				}
			}
		} else if (lenses[indexOrTitle]) {
			return lenses[indexOrTitle];
		}
		return undefined;
	}
}

/**
 * Text selection block
 */
class Selection extends ElementWithContextMenu {
	constructor(el: WebElement, editor: TextEditor) {
		super(el, editor);
	}

	async openContextMenu(): Promise<ContextMenu> {
		const ed = this.getEnclosingElement() as TextEditor;

		// Selection elements can become stale easily. Retry with fresh element if needed.
		let recoveredElement: WebElement | undefined;
		const maxRetries = 3;
		for (let attempt = 0; attempt < maxRetries; attempt++) {
			try {
				await this.getDriver()
					.actions()
					.contextClick(recoveredElement ?? this)
					.perform();
				break;
			} catch (e: any) {
				if (e.name === 'StaleElementReferenceError' && attempt < maxRetries - 1) {
					// Re-fetch the selection element from the editor
					const selections = await ed.findElements(TextEditor.locators.TextEditor.selection);
					if (selections.length > 0) {
						recoveredElement = selections[0];
					} else {
						throw e;
					}
				} else {
					throw e;
				}
			}
		}

		const menu = await this.waitForShadowRootMenu();
		if (menu) {
			return menu;
		}
		return await super.openContextMenu();
	}
}

/**
 * Page object for Code Lens inside a text editor
 */
export class CodeLens extends AbstractElement {
	/**
	 * Get tooltip of the code lens
	 * @returns tooltip as string
	 */
	async getTooltip(): Promise<string> {
		return (await this.getAttribute('title'))!;
	}
}

/**
 * Text Editor's Find Widget
 */
export class FindWidget extends AbstractElement {
	constructor(element: WebElement, editor: TextEditor) {
		super(element, editor);
	}

	protected async reinitialize(): Promise<this> {
		const editor = this.enclosingItem as TextEditor;
		const widgetElement = await editor.findElement(FindWidget.locators.TextEditor.findWidget);
		return new (this.constructor as any)(widgetElement, editor) as this;
	}

	/**
	 * Toggle between find and replace mode
	 * @param replace true for replace, false for find
	 */
	async toggleReplace(replace: boolean): Promise<void> {
		const btn = await this.findElement(FindWidget.locators.FindWidget.toggleReplace);
		const klass = (await btn.getAttribute('class'))!;

		if ((replace && klass.includes('collapsed')) || (!replace && !klass.includes('collapsed'))) {
			await btn.sendKeys(Key.SPACE);
			const repl = await this.getDriver().wait(until.elementLocated(FindWidget.locators.FindWidget.replacePart), 2000);
			if (replace) {
				await this.getDriver().wait(until.elementIsVisible(repl), 2000);
			} else {
				await this.getDriver().wait(until.elementIsNotVisible(repl), 2000);
			}
		}
	}

	/**
	 * Set text in the search box
	 * @param text text to fill in
	 */
	async setSearchText(text: string): Promise<void> {
		const findPart = await this.findElement(FindWidget.locators.FindWidget.findPart);
		await this.setText(text, findPart);
	}

	/**
	 * Get text from Find input box
	 * @returns value of find input as string
	 */
	async getSearchText(): Promise<string> {
		const findPart = await this.findElement(FindWidget.locators.FindWidget.findPart);
		return (await this.getInputText(findPart))!;
	}

	/**
	 * Set text in the replace box. Will toggle replace mode on if called in find mode.
	 * @param text text to fill in
	 */
	async setReplaceText(text: string): Promise<void> {
		await this.toggleReplace(true);
		const replacePart = await this.findElement(FindWidget.locators.FindWidget.replacePart);
		await this.setText(text, replacePart);
	}

	/**
	 * Get text from Replace input box
	 * @returns value of replace input as string
	 */
	async getReplaceText(): Promise<string> {
		const replacePart = await this.findElement(FindWidget.locators.FindWidget.replacePart);
		return (await this.getInputText(replacePart))!;
	}

	/**
	 * Click 'Next match'
	 */
	async nextMatch(): Promise<void> {
		await this.clickButton(FindWidget.locators.FindWidget.nextMatch, 'find');
	}

	/**
	 * Click 'Previous match'
	 */
	async previousMatch(): Promise<void> {
		await this.clickButton(FindWidget.locators.FindWidget.previousMatch, 'find');
	}

	/**
	 * Click 'Replace'. Only works in replace mode.
	 */
	async replace(): Promise<void> {
		await this.clickButton('Replace', 'replace');
	}

	/**
	 * Click 'Replace All'. Only works in replace mode.
	 */
	async replaceAll(): Promise<void> {
		await this.clickButton('Replace All', 'replace');
	}

	/**
	 * Close the widget.
	 */
	async close(): Promise<void> {
		const part = satisfies(TextEditor.versionInfo.version, '>=1.80.0') ? 'close' : 'find';
		await this.clickButton('Close', part);
	}

	/**
	 * Get the number of results as an ordered pair of numbers
	 * @returns pair in form of [current result index, total number of results]
	 */
	async getResultCount(): Promise<[number, number]> {
		const count = await this.findElement(FindWidget.locators.FindWidget.matchCount);
		const text = await count.getText();

		if (text.includes('No results')) {
			return [0, 0];
		}
		const numbers = text.split(' of ');
		return [+numbers[0], +numbers[1]];
	}

	/**
	 * Toggle the search to match case
	 * @param toggle true to turn on, false to turn off
	 */
	async toggleMatchCase(toggle: boolean) {
		await this.toggleControl('Match Case', 'find', toggle);
	}

	/**
	 * Toggle the search to match whole words
	 * @param toggle true to turn on, false to turn off
	 */
	async toggleMatchWholeWord(toggle: boolean) {
		await this.toggleControl('Match Whole Word', 'find', toggle);
	}

	/**
	 * Toggle the search to use regular expressions
	 * @param toggle true to turn on, false to turn off
	 */
	async toggleUseRegularExpression(toggle: boolean) {
		await this.toggleControl('Use Regular Expression', 'find', toggle);
	}

	/**
	 * Toggle the replace to preserve case
	 * @param toggle true to turn on, false to turn off
	 */
	async togglePreserveCase(toggle: boolean) {
		await this.toggleControl('Preserve Case', 'replace', toggle);
	}

	private async toggleControl(title: string, part: 'find' | 'replace', toggle: boolean) {
		let element!: WebElement;
		if (part === 'find') {
			element = await this.findElement(FindWidget.locators.FindWidget.findPart);
		}
		if (part === 'replace') {
			element = await this.findElement(FindWidget.locators.FindWidget.replacePart);
			await this.toggleReplace(true);
		}

		const control = await element.findElement(FindWidget.locators.FindWidget.checkbox(title));
		const checked = await control.getAttribute('aria-checked');
		if ((toggle && checked !== 'true') || (!toggle && checked === 'true')) {
			await control.click();
		}
	}

	private async clickButton(title: string, part: 'find' | 'replace' | 'close') {
		let element!: WebElement;
		if (part === 'find') {
			element = await this.findElement(FindWidget.locators.FindWidget.findPart);
		}
		if (part === 'replace') {
			element = await this.findElement(FindWidget.locators.FindWidget.replacePart);
			await this.toggleReplace(true);
		}
		if (part === 'close') {
			element = this;
		}

		const btn = await element.findElement(FindWidget.locators.FindWidget.button(title));
		await btn.click();
		// Give the widget a moment to settle after the action (animations, relayout).
		// Best-effort: a slow animation must not fail the interaction that already
		// happened, so a stability timeout is not an error here.
		await this.getWaitHelper()
			.forStable(element, { timeout: 2000 })
			.catch(() => undefined);
	}

	private async setText(text: string, composite: WebElement) {
		const input = await composite.findElement(FindWidget.locators.FindWidget.input);
		await input.clear();
		await input.sendKeys(text);
	}

	private async getInputText(composite: WebElement) {
		const input = await composite.findElement(FindWidget.locators.FindWidget.content);
		return await input.getAttribute('innerHTML');
	}
}
