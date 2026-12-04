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

import {
	ActivityBar,
	BottomBarPanel,
	Breakpoint,
	BreakpointSectionItem,
	DebugCallStackSection,
	DebugConsoleView,
	DebugToolbar,
	DebugView,
	EditorView,
	error,
	Key,
	TextEditor,
	until,
	VSBrowser,
	WatchSection,
	WebDriver,
	Workbench,
} from 'vscode-extension-tester';
import * as path from 'path';
import { expect } from 'chai';
import { satisfies } from 'compare-versions';

const line = 7;
const varSub = satisfies(VSBrowser.instance.version, '>=1.91.0') ? 'num =' : 'num:';

describe('Debugging', function () {
	process.env.NODE = process.execPath;
	const folder = path.resolve(__dirname, '..', '..', '..', 'resources', 'debug-project');
	let view: DebugView;

	before(async function () {
		this.timeout(30000);
		const browser = VSBrowser.instance;
		await browser.openResources(folder, async () => {
			await browser.driver.sleep(3_000);
		});
		await browser.openResources(path.join(folder, 'test.js'), async () => {
			await browser.driver.sleep(3_000);
		});
		view = (await (await new ActivityBar().getViewControl('Run'))?.openView()) as DebugView;

		// clear notifications center which causes flaky tests from VS Code version 1.75.x
		await (await new Workbench().openNotificationsCenter()).clearAllNotifications();
	});

	after('After cleanup', async function () {
		this.timeout(15000);
		await new EditorView().closeAllEditors();
		await (await new ActivityBar().getViewControl('Run and Debug'))?.closeView();
		await new BottomBarPanel().toggle(false);

		await new Workbench().executeCommand('Workspaces: Close Workspace');
		await new Promise((res) => setTimeout(res, 5000));
	});

	describe('Debug View', () => {
		it('getLaunchConfiguration works', async function () {
			if (process.platform !== 'darwin' && satisfies(VSBrowser.instance.version, '>=1.87.0')) {
				this.skip();
			}
			const config = await view.getLaunchConfiguration();
			expect(config).equals('Test Launch');
		});

		it('getLaunchConfigurations works', async function () {
			const configs = await view.getLaunchConfigurations();
			expect(configs).contains('Test Launch');
			expect(configs).contains('Test Launch2');
		});

		it('selectLaunchConfiguration works', async function () {
			if (process.platform !== 'darwin' && satisfies(VSBrowser.instance.version, '>=1.87.0')) {
				this.skip();
			}
			await view.selectLaunchConfiguration('Test Launch2');
			const config = await view.getLaunchConfiguration();
			expect(config).equals('Test Launch2');
		});
	});

	describe('Debug Session', function () {
		let editor: TextEditor;
		let debugBar: DebugToolbar;
		let driver: WebDriver;
		let breakpoint!: Breakpoint;
		let callStack: DebugCallStackSection;
		let watchSection: WatchSection;

		before(async function () {
			editor = (await new EditorView().openEditor('test.js')) as TextEditor;
			driver = editor.getDriver();
		});

		after(async function () {
			this.timeout(15000);
			// debugBar stays undefined when 'start the debug session' failed —
			// cleanup must not mask the original failure with a TypeError.
			if (debugBar && (await debugBar.isDisplayed().catch(() => false))) {
				await debugBar.stop();
			}
		});

		it('set first breakpoint', async function () {
			const result = await editor.toggleBreakpoint(line + 1);
			expect(result).to.be.true;
		});

		it('set second breakpoint', async function () {
			const result = await editor.toggleBreakpoint(line);
			expect(result).to.be.true;
		});

		it('start the debug session', async function () {
			// The debug adapter can take a while to spin up on slow CI runners —
			// give the internal waits (toolbar creation + breakpoint pause, up to
			// ~30s combined) more room than the global 10s mocha timeout.
			this.timeout(40000);
			await view.start();
			debugBar = await DebugToolbar.create(10000);
			await debugBar.waitForBreakPoint();
		});

		it('TextEditor: getPausedBreakpoint works', async function () {
			breakpoint = (await driver.wait<Breakpoint>(
				async () => await editor.getPausedBreakpoint(),
				10000,
				'could not find paused breakpoint',
			)) as Breakpoint;
		});

		it('TextEditor: getBreakpoint works', async function () {
			editor = (await new EditorView().openEditor('test.js')) as TextEditor;
			const breakpoint = (await driver.wait<Breakpoint>(
				async () => await editor.getBreakpoint(7),
				10000,
				'could not find breakpoint at line 7',
			)) as Breakpoint;
			expect(breakpoint).not.undefined;
		});

		it('TextEditor: getBreakpoints works', async function () {
			editor = (await new EditorView().openEditor('test.js')) as TextEditor;
			const breakpoints = (await driver.wait<Breakpoint[]>(
				async () => {
					const bps = await editor.getBreakpoints();
					return bps.length === 2 ? bps : null;
				},
				10000,
				'could not find 2 breakpoints',
			)) as Breakpoint[];
			expect(breakpoints.length).equals(2);
			expect(await breakpoints.at(0)?.getLineNumber()).equals(7);
		});

		it('Breakpoint: getLineNumber works', async function () {
			// The paused-marker-to-line mapping matches elements by their CSS top
			// value, which can transiently mis-pair while the glyph margin
			// re-renders — poll until the paused breakpoint reports the expected
			// line instead of asserting a single sample.
			await driver.wait(
				async () => {
					breakpoint = (await editor.getPausedBreakpoint()) as Breakpoint;
					return breakpoint !== undefined && (await breakpoint.getLineNumber()) === line;
				},
				10000,
				`paused breakpoint did not report line ${line}`,
			);
		});

		it('Breakpoint: isPaused works', async function () {
			breakpoint = (await driver.wait<Breakpoint>(
				async () => await editor.getPausedBreakpoint(),
				10000,
				'could not find paused breakpoint',
			)) as Breakpoint;
			expect(await breakpoint.isPaused()).to.be.true;
		});

		it('BreakpointSectionItem.getBreakpoint', async function () {
			const item = await getBreakpointItem(view, this.timeout() - 2000);
			const breakpoint = await item?.getBreakpoint();
			expect(breakpoint).not.undefined;
		});

		it('BreakpointSectionItem.isBreakpointEnabled', async function () {
			const item = await getBreakpointItem(view, this.timeout() - 2000);
			expect(await item?.isBreakpointEnabled()).to.be.true;
		});

		it('BreakpointSectionItem.setBreakpointEnabled', async function () {
			let item = await getBreakpointItem(view, this.timeout() - 2000);
			if (item === undefined) {
				throw Error('Breakpoint Item was not found!');
			}
			const driver = item.getDriver();
			const status = await item.isBreakpointEnabled(); // true

			await item?.setBreakpointEnabled(status); // true --> true
			await driver?.wait(
				async () => {
					item = await getBreakpointItem(view, this.timeout() - 2000);
					return (await item?.isBreakpointEnabled()) === status;
				},
				this.timeout() - 2000,
				`could not set status from ${status} to ${status}`,
			);

			await item?.setBreakpointEnabled(!status); // true --> false
			await driver?.wait(
				async () => {
					item = await getBreakpointItem(view, this.timeout() - 2000);
					return (await item?.isBreakpointEnabled()) === !status;
				},
				this.timeout() - 2000,
				`could not set status from ${status} to ${!status}`,
			);

			await item?.setBreakpointEnabled(status); // false --> true
			await driver?.wait(
				async () => {
					item = await getBreakpointItem(view, this.timeout() - 2000);
					return (await item?.isBreakpointEnabled()) === status;
				},
				this.timeout() - 2000,
				`could not set status from ${!status} to ${status}`,
			);
		});

		it('BreakpointSectionItem.getLabel', async function () {
			const item = await getBreakpointItem(view, this.timeout() - 2000);
			expect(await item?.getLabel()).equals('test.js');
		});

		// Currently not supported
		it.skip('BreakpointSectionItem.getBreakpointFilePath', async function () {
			const item = await getBreakpointItem(view, this.timeout() - 2000);
			expect(await item?.getBreakpointFilePath()).equals('test.js');
		});

		it('BreakpointSectionItem.getBreakpointLine', async function () {
			const item = await getBreakpointItem(view, this.timeout() - 2000);
			expect(await item?.getBreakpointLine()).equals(line);
		});

		it('BreakpointSectionItem.getActionButtons', async function () {
			await VSBrowser.instance.driver.wait(
				async () => {
					try {
						const item = await getBreakpointItem(view, this.timeout() - 2000);
						const actionBtns = (await item?.getActionButtons()) ?? [];
						return actionBtns.length > 0;
					} catch (e) {
						if (e instanceof error.StaleElementReferenceError) {
							return false;
						}
						throw e;
					}
				},
				this.timeout() - 2000,
				'actions are empty',
			);
		});

		it('VariableSectionItem.getVariableName', async function () {
			const item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableName()).equals(varSub);
		});

		it('VariableSectionItem.getVariableValue', async function () {
			const item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableValue()).equals('5');
		});

		it('VariableSectionItem.getVariableNameTooltip', async function () {
			if (satisfies(VSBrowser.instance.version, '>=1.88.0')) {
				this.skip();
			}
			const item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableNameTooltip()).equals('number');
		});

		it('VariableSectionItem.getVariableValueTooltip', async function () {
			if (satisfies(VSBrowser.instance.version, '>=1.89.0')) {
				this.skip();
			}
			const item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableValueTooltip()).equals('5');
		});

		it('Variable view: setVariableValue', async function () {
			let item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableValue()).equals('5');
			await item?.setVariableValue('42');
			item = await getNumVariable(view, this.timeout() - 2000);
			expect(await item?.getVariableValue()).equals('42');
			await item
				?.getDriver()
				.actions()
				.move({ x: Math.ceil(0), y: Math.ceil(0) })
				.click()
				.perform(); // dismiss hover to prevent errors in next tests
		});

		it('WatchSection.getWatchSection', async function () {
			watchSection = await view.getWatchSection();
			expect(watchSection).not.undefined;
		});

		it('WatchSection.getVisibleItems', async function () {
			const items = await watchSection.getVisibleItems();
			expect(items).to.have.lengthOf(0);
		});

		it('WatchSection.addItem', async function () {
			await watchSection.addItem('num');
			await watchSection.addItem('bool');
			await watchSection.addItem('line');

			const items = await watchSection.getVisibleItems();
			expect(items).to.have.lengthOf(3);
		});

		it('WatchSectionItem.getLabel', async function () {
			const items = await watchSection.getVisibleItems();
			expect(await items.at(0)?.getLabel()).to.contain('num');
			expect(await items.at(1)?.getLabel()).to.contain('bool');
			expect(await items.at(2)?.getLabel()).to.contain('line');
		});

		it('WatchSectionItem.getValue', async function () {
			const items = await watchSection.getVisibleItems();
			expect(await items.at(0)?.getValue()).to.contain('42');
			expect(await items.at(1)?.getValue()).to.contain('false');
			expect(await items.at(2)?.getValue()).to.contain("'line'");
		});

		it('WatchSectionItem.remove', async function () {
			let items = await watchSection.getVisibleItems();
			await items.at(0)?.remove();
			items = await watchSection.getVisibleItems();
			expect(items).to.have.lengthOf(2);
			expect(await items.at(0)?.getLabel()).to.contain('bool');
			expect(await items.at(1)?.getLabel()).to.contain('line');
		});

		it('WatchSection.removeAllExpressions', async function () {
			await watchSection.removeAllExpressions();
			const items = await watchSection.getVisibleItems();
			expect(items).to.have.lengthOf(0);
		});

		it('CallStack: getCallStackSection', async function () {
			callStack = await view.getCallStackSection();
			expect(callStack).not.undefined;
		});

		it('CallStackItem.getVisibleItems', async function () {
			const items = await callStack.getVisibleItems();
			expect(items).to.have.lengthOf(3);
		});

		it('CallStackItem.getLabel', async function () {
			const items = await callStack.getVisibleItems();
			const label = await items.at(0)?.getLabel();
			expect(label).to.contain('Test Launch');
		});

		it('CallStackItem.getText', async function () {
			const items = await callStack.getVisibleItems();
			const text = await items.at(0)?.getText();
			expect(text?.toLowerCase()).to.contain('paused on breakpoint');
		});

		it('CallStackItem.getActionButtons', async function () {
			const items = await callStack.getVisibleItems();
			const buttons = await items.at(0)?.getActionButtons();
			const button = await buttons?.at(0)?.getLabel();
			expect(buttons?.length).equals(8);
			expect(button).to.contain('Take Performance Profile');
		});

		it('evaluate an expression', async function () {
			const debugConsole = new DebugConsoleView();
			await debugConsole.setExpression(`console.log('foo')`);
			await debugConsole.evaluateExpression();

			await debugConsole.evaluateExpression(`console.log('bar')`);
			await new Promise((res) => setTimeout(res, 1000));

			const text = await debugConsole.getText();
			expect(text).to.have.string('foo');
			expect(text).to.have.string('bar');
		});

		it('check content assist', async function () {
			const debugConsole = new DebugConsoleView();
			await debugConsole.setExpression('i');
			await new Promise((res) => setTimeout(res, 1000));
			let assist;
			try {
				assist = await debugConsole.getContentAssist();
			} catch (err) {
				await VSBrowser.instance.driver.actions().keyDown(Key.CONTROL).sendKeys(Key.SPACE).keyUp(Key.CONTROL).perform();
				assist = await debugConsole.getContentAssist();
			}
			const list = await assist.getItems();

			expect(list).not.to.be.empty;
		});

		it('stop the debug session', async function () {
			await debugBar.stop();
			await editor.getDriver().wait(until.elementIsNotVisible(debugBar), 5000, 'Debug toolbar did not disappear after stopping the session');
		});

		it('remove the second breakpoint', async function () {
			const result = await editor.toggleBreakpoint(line + 1);
			expect(result).to.be.false;
		});

		it('remove the first breakpoint', async function () {
			const result = await editor.toggleBreakpoint(line);
			expect(result).to.be.false;
		});
	});

	describe('Debug Console view', function () {
		it('can get text', async function () {
			const view = await new BottomBarPanel().openDebugConsoleView();
			expect(await view.isDisplayed()).is.true;

			const text = await view.getText();
			expect(text).is.not.empty;
		});
	});
});

async function getNumVariable(view: DebugView, timeout: number) {
	try {
		return await view.getDriver().wait(
			async () => {
				try {
					const variablesSection = await view.getVariablesSection();
					await variablesSection?.openItem('Local');
					return await variablesSection.findItem(varSub);
				} catch (e) {
					if (
						e instanceof error.StaleElementReferenceError ||
						e instanceof error.NoSuchElementError ||
						e instanceof error.ElementNotInteractableError
					) {
						return undefined;
					}
					throw e;
				}
			},
			timeout,
			'could not find num variable',
		);
	} catch (e) {
		if (e instanceof error.TimeoutError) {
			console.log('items');
			const variablesSection = await view.getVariablesSection();
			const items = await variablesSection.getVisibleItems();
			for (const item of items) {
				console.log(`Item: ${await item.getLabel().catch(() => '___error')}`);
			}
		}
		throw e;
	}
}

async function getBreakpointItem(view: DebugView, timeout: number) {
	try {
		return await view.getDriver().wait(
			async function () {
				try {
					const breakpointSection = await view.getBreakpointSection();
					return await breakpointSection.findItem(async (item: BreakpointSectionItem) => (await item.getBreakpointLine()) === line);
				} catch (e) {
					if (
						e instanceof error.StaleElementReferenceError ||
						e instanceof error.NoSuchElementError ||
						e instanceof error.ElementNotInteractableError
					) {
						return undefined;
					}
					throw e;
				}
			},
			timeout,
			'could not find breakpoint item',
		);
	} catch (e) {
		if (e instanceof error.TimeoutError) {
			console.log('items');
			const variablesSection = await view.getBreakpointSection();
			const items = await variablesSection.getVisibleItems();
			for (const item of items) {
				console.log(`Item: ${await item.getLabel().catch(() => '___error')}`);
			}
		}
		throw e;
	}
}
