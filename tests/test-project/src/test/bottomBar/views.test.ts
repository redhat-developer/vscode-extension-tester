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
import { BottomBarPanel, OutputView, TerminalView, VSBrowser, Workbench } from 'vscode-extension-tester';
import { satisfies } from 'compare-versions';
import { getWaitHelper, waitFor } from '../testUtils';

describe('Output View/Text Views', function () {
	let panel: BottomBarPanel;
	let view: OutputView;
	const channelName = satisfies(VSBrowser.instance.version, '>1.72.2 <1.74.0') ? 'Log (Git)' : 'Git';

	before(async function () {
		this.timeout(25000);
		const wait = getWaitHelper();
		await VSBrowser.instance.openResources(path.resolve(__dirname, '..', '..', '..', 'resources'), async () => {
			await wait.sleep(3_000);
		});
		await VSBrowser.instance.waitForWorkbench();
	});

	before(async function () {
		this.timeout(20_000);
		const wait = getWaitHelper();
		const center = await new Workbench().openNotificationsCenter();
		await center.clearAllNotifications();
		try {
			await center.close();
		} catch {
			// center may have already closed itself
		}
		panel = new BottomBarPanel();
		await panel.toggle(true);
		await panel.maximize();
		// Wait for maximize animation to settle before opening the view
		await wait.forStable(panel, { timeout: 2000 });
		view = await panel.openOutputView();
		// Wait for output view to stabilize
		await wait.forStable(view, { timeout: 3000 });
	});

	after(async function () {
		this.timeout(10_000);
		const wait = getWaitHelper();
		await panel.restore();
		await wait.forStable(panel, { timeout: 2000 });
		await panel.toggle(false);
	});

	it('getChannelNames returns list of channels', async function () {
		const channels = await view.getChannelNames();
		expect(channels).not.empty;
	});

	it('getCurrentChannel returns the selected channel name', async function () {
		if (process.platform !== 'darwin' && satisfies(VSBrowser.instance.version, '>=1.87.0')) {
			this.skip();
		}
		const channel = await view.getCurrentChannel();
		expect(channel).not.empty;
	});

	it('selectChannel works', async function () {
		this.timeout(10000);
		if (process.platform !== 'darwin' && satisfies(VSBrowser.instance.version, '>=1.87.0')) {
			this.skip();
		}
		await view.selectChannel('Tasks');
		const final = await view.getCurrentChannel();
		expect('Tasks').equals(final);
	});

	it('getText returns all current text', async function () {
		await view.selectChannel(channelName);
		// Wait for channel content to load
		await waitFor(
			async () => {
				const text = await view.getText();
				return text.length > 0;
			},
			{ timeout: 3000, message: 'Channel text did not appear' },
		);
		const text = await view.getText();
		expect(text).not.empty;
	});

	it('clearText clears the text view', async function () {
		await view.selectChannel(channelName);
		const text = await view.getText();
		await view.clearText();
		const cleared = await view.getText();
		expect(cleared).not.has.string(text);
	});

	describe('Terminal View', function () {
		let terminal: TerminalView;
		let terminalName = process.platform === 'win32' ? (satisfies(VSBrowser.instance.version, '>=1.53.0') ? 'pwsh' : 'powershell') : 'bash';

		before(async function () {
			this.timeout(20_000);
			const wait = getWaitHelper();
			// Reopen the bottom bar so that the terminal is first typed into right after the shortcut that opens the panel
			await panel.toggle(false);
			await panel.toggle(true);
			terminal = await panel.openTerminalView();
			// Wait for terminal to stabilize
			await wait.forStable(terminal, { timeout: 5000 });
		});

		it('executeCommand works as the first input of the terminal', async function () {
			this.timeout(15_000);
			const marker = 'extesterfirstinput';
			// split the marker in the typed command, so that only the echoed output matches it
			const command = process.platform === 'win32' ? `echo ('extester' + 'firstinput')` : `echo extester""firstinput`;
			await terminal.executeCommand(command, 5000);
			expect(await terminal.getText()).to.have.string(marker);
		});

		it('getText returns all current text', async function () {
			try {
				await terminal.selectChannel(`1: ${terminalName}`);
			} catch (err) {
				try {
					terminalName = 'sh';
					await terminal.selectChannel(`1: ${terminalName}`);
				} catch (error) {
					terminalName = 'zsh';
					await terminal.selectChannel(`1: ${terminalName}`);
				}
			}
			const text = await terminal.getText();
			expect(text).not.empty;
		});

		it('executeCommand waits for the command to finish', async function () {
			this.timeout(30_000);
			const command = `${process.platform === 'win32' ? 'start-sleep -s' : 'sleep'} 3`;
			const start = Date.now();
			await terminal.executeCommand(command, 15_000);
			expect(Date.now() - start).to.be.at.least(2_800);
		});

		it('executeCommand works', async function () {
			const command = `${process.platform === 'win32' ? 'start-sleep -s' : 'sleep'} 2`;
			await terminal.executeCommand(command, 5000);
			expect(await terminal.getText()).to.have.string('sleep');
		});

		it('executeCommand detects a command that clears the terminal', async function () {
			this.timeout(20_000);
			const start = Date.now();
			await terminal.executeCommand('clear', 10_000);
			expect(Date.now() - start).to.be.below(5_000);
		});

		it('executeCommand waits for a command with more output than the terminal shows', async function () {
			this.timeout(30_000);
			const numbers = process.platform === 'win32' ? '1..300' : 'seq 1 300';
			await terminal.executeCommand(`${numbers}; echo extester'long'`, 15_000);
			expect(await terminal.getText()).to.have.string('extesterlong');
		});

		it('executeCommand throws when the command does not finish in time', async function () {
			this.timeout(30_000);
			const command = `${process.platform === 'win32' ? 'start-sleep -s' : 'sleep'} 3`;
			let message = '';
			try {
				await terminal.executeCommand(command, 1000);
			} catch (err) {
				message = (err as Error).message;
			}
			expect(message).to.have.string('did not complete within 1000ms');
			// let the command finish, so the next test starts at an idle prompt
			await VSBrowser.instance.driver.sleep(3000);
		});

		it('executeCommand without a timeout does not wait, even behind a running command', async function () {
			this.timeout(30_000);
			const sleep = process.platform === 'win32' ? 'start-sleep -s' : 'sleep';
			const start = Date.now();
			await terminal.executeCommand(`${sleep} 3`);
			await terminal.executeCommand(`${sleep} 1`);
			expect(Date.now() - start).to.be.below(1_500);
			// let both commands finish, so the next test starts at an idle prompt
			await VSBrowser.instance.driver.sleep(5000);
		});

		it('newTerminal opens a new term channel', async function () {
			const expectedChannel = [`2: ${terminalName}`, `2: zsh`];
			await terminal.newTerminal();
			await waitFor(
				async () => {
					try {
						return expectedChannel.includes(await terminal.getCurrentChannel());
					} catch (err) {
						return false;
					}
				},
				{ timeout: 10000, pollInterval: 1000, message: 'New terminal channel did not appear' },
			);
			expect(expectedChannel).contains(await terminal.getCurrentChannel());
		});

		it('executeCommand works with more than one terminal', async function () {
			// https://github.com/redhat-developer/vscode-extension-tester/issues/1494
			// the hidden terminal's input comes first in the DOM
			this.timeout(30_000);
			await terminal.newTerminal();
			await terminal.executeCommand(`echo extester'1494'`, 5000);
			await waitForTerminalOutput('extester1494');
		});

		it('executeCommand types into the active split terminal when the terminal has no focus', async function () {
			this.timeout(30_000);
			const workbench = new Workbench();
			await workbench.executeCommand('Terminal: Split Terminal');
			// compare the terminal number only, a new terminal's name changes once its shell has started
			const splitNumber = async () => (await terminal.getCurrentChannel()).split(':')[0];
			const activeSplit = await splitNumber();
			await workbench.executeCommand('View: Show Explorer');
			const focused = await VSBrowser.instance.driver.switchTo().activeElement();
			expect(await focused.getAttribute('class')).not.contains('xterm-helper-textarea');
			await terminal.executeCommand(`echo extester'split'`, 5000);
			// typing into another split would make that split the active one
			expect(await splitNumber()).equals(activeSplit);
			await waitForTerminalOutput('extestersplit');
		});

		it('executeCommand returns when the command closes the terminal', async function () {
			this.timeout(20_000);
			const start = Date.now();
			// 0 waits with no limit, so this hangs unless a closed terminal ends the wait
			await terminal.executeCommand('exit', 0);
			expect(Date.now() - start).to.be.below(10_000);
		});

		/**
		 * The typed command contains quotes (extester'1494'), so only the command's output contains the joined text.
		 */
		async function waitForTerminalOutput(output: string): Promise<void> {
			await waitFor(
				async () => {
					try {
						return (await terminal.getText()).includes(output);
					} catch (err) {
						return false;
					}
				},
				{ timeout: 10000, pollInterval: 500, message: `Terminal output '${output}' did not appear` },
			);
		}
	});
});
