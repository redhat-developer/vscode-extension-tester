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

import * as path from 'path';
import { expect } from 'chai';
import { satisfies } from 'compare-versions';
import {
	ActivityBar,
	DefaultTreeSection,
	EditorView,
	EditorTab,
	EditorTabNotFound,
	error,
	Workbench,
	TextEditor,
	SettingsEditor,
	WebView,
	QuickOpenBox,
	DiffEditor,
	InputBox,
	ViewControl,
	VSBrowser,
	NotificationType,
	ContextMenu,
} from 'vscode-extension-tester';
import { waitFor } from '../testUtils';

describe('EditorView', function () {
	let view: EditorView;

	before(async function () {
		this.timeout(60000);
		view = new EditorView();
		await view.closeAllEditors();
		await newUntitledFile('Untitled-1');
		await newUntitledFile('Untitled-2');
		await new Workbench().executeCommand('Webview Test Column 1');
		await waitFor(
			async () => {
				const titles = await view.getOpenEditorTitles();
				return titles.some((title) => title.startsWith('Test WebView'));
			},
			{ timeout: 15000, message: 'Webview Test Column 1 tab not found' },
		);
		await new Workbench().executeCommand('Open Settings UI');
		await waitFor(
			async () => {
				const titles = await view.getOpenEditorTitles();
				return titles.includes('Settings');
			},
			{ timeout: 10000, message: 'Settings tab not found' },
		);
	});

	after(async function () {
		await view.closeAllEditors();
	});

	it('openEditor works with text editor', async function () {
		const editor = (await view.openEditor('Untitled-1')) as TextEditor;
		expect(await editor.getTitle()).equals('Untitled-1');
	});

	it('openEditor works with settings editor', async function () {
		const editor = (await view.openEditor('Settings')) as SettingsEditor;
		expect(editor.findSetting).not.undefined;

		await view.closeEditor(await editor.getTitle());
	});

	it('openEditor works with webview editor', async function () {
		let editorTitle: string = '';
		for (const title of await view.getOpenEditorTitles()) {
			if (title.startsWith('Test WebView')) {
				editorTitle = title;
			}
		}
		const editor = (await view.openEditor(editorTitle)) as WebView;
		expect(editor.findWebElement).not.undefined;

		await view.closeEditor(editorTitle);
	});

	it('openEditor works with diff editor', async function () {
		await view.openEditor('Untitled-2');

		await new Workbench().executeCommand('File: Compare Active File With...');
		let quickOpen: QuickOpenBox | InputBox;
		if (satisfies(VSBrowser.instance.version, '>=1.44.0')) {
			quickOpen = await InputBox.create();
		} else {
			quickOpen = await QuickOpenBox.create();
		}
		await quickOpen.setText('Untitled-1');
		await quickOpen.confirm();
		await waitFor(
			async () => {
				const titles = await view.getOpenEditorTitles();
				return titles.includes('Untitled-2 ↔ Untitled-1');
			},
			{ timeout: 10000, message: 'Diff editor tab not found' },
		);

		const diffEditor = (await view.openEditor('Untitled-2 ↔ Untitled-1')) as DiffEditor;
		await waitFor(
			async () => {
				try {
					return (await diffEditor.getOriginalEditor()) !== undefined && (await diffEditor.getModifiedEditor()) !== undefined;
				} catch {
					return false;
				}
			},
			{ timeout: 10000, message: 'Original or Modified editor in DiffEditor did not load' },
		);
		expect(await diffEditor.getOriginalEditor()).not.undefined;
		expect(await diffEditor.getModifiedEditor()).not.undefined;
	});

	it('getTabByTitle works', async function () {
		const tab = await view.getTabByTitle('Untitled-1');
		expect(tab).not.undefined;
	});

	it('getOpenEditorTitles works', async function () {
		const tabs = await view.getOpenEditorTitles();
		expect(tabs).not.empty;
		expect(tabs).contains('Untitled-1');
		expect(tabs).contains('Untitled-2');
	});

	it('closeEditor works', async function () {
		await view.closeEditor('Untitled-1');
		await waitFor(
			async () => {
				const tabs = await view.getOpenEditorTitles();
				return !tabs.includes('Untitled-1');
			},
			{ timeout: 5000, message: 'Untitled-1 tab was not closed' },
		);
		const tabs = await view.getOpenEditorTitles();
		expect(tabs).not.contains('Untitled-1');
	});

	it('getActions works', async function () {
		const actions = await view.getActions();
		expect(actions).not.empty;
	});

	it('getAction(title: string) works', async function () {
		const action = await view.getAction('More Actions...');
		expect(await action?.getTitle()).equal('More Actions...');
	});

	it('getAction(predicate: PredicateFunction) works', async function () {
		const action = await view.getAction(async (action) => (await action.getTitle()) === 'More Actions...');
		expect(await action?.getTitle()).equal('More Actions...');
	});

	it('Editor getAction works', async function () {
		await new EditorView().openEditor('Untitled-2');
		const editorAction = await view.getAction('Hello World');
		expect(editorAction).not.undefined;
	});

	(process.platform === 'darwin' && satisfies(VSBrowser.instance.version, '<1.101.0') ? it.skip : it)('Editor getAction dropdown', async function () {
		this.timeout(20000);
		view = new EditorView();
		await view.openEditor('Untitled-2');
		await view.getDriver().wait(
			async () => {
				return (await (await view.getActiveTab())?.getTitle()) === 'Untitled-2';
			},
			5000,
			'Could not open editor Untitled-2',
		);

		const menu = await openDropDownMenuEditorAction(view, 'Run or Debug...');
		if (menu) {
			await menu.select('Hello a World');

			const center = await new Workbench().openNotificationsCenter();
			await center.getDriver().wait(async function () {
				return (await center.getNotifications(NotificationType.Any)).length > 0;
			}, 5000);

			const notifications = await center.getNotifications(NotificationType.Any);
			expect(await notifications.at(0)?.getText()).is.equal('Hello World, Test Project!');

			await center.clearAllNotifications();
			await center.close();
		} else {
			expect.fail('Cannot find any dropdown editor action!');
		}
	});

	describe('Editor Tab', function () {
		let tab2: EditorTab;
		let tab3: EditorTab;

		before(async function () {
			await newUntitledFile('Untitled-3');
			tab2 = await view.getTabByTitle('Untitled-2');
			tab3 = await view.getTabByTitle('Untitled-3');
		});

		it('getTitle works', async function () {
			expect(await tab2.getTitle()).equals('Untitled-2');
		});

		it('isSelected works on active tab', async function () {
			expect(await tab3.isSelected()).to.be.true;
		});

		it('isSelected works on inactive tab', async function () {
			expect(await tab2.isSelected()).to.be.false;
		});
	});

	describe('Editor Groups', function () {
		const testFile = 'Untitled-4';

		before(async function () {
			view = new EditorView();
			await newUntitledFile(testFile);
		});

		it('getEditorGroups works', async function () {
			this.timeout(30000);
			const driverActions = view.getDriver().actions();
			await driverActions.clear();
			await driverActions.keyDown(EditorView.ctlKey).sendKeys('\\').keyUp(EditorView.ctlKey).perform();
			await view.getDriver().wait(
				async function () {
					return (await view.getEditorGroups()).length === 2;
				},
				15000,
				'could not get 2 editor groups',
			);

			const groups = await view.getEditorGroups();
			const group1 = await view.getEditorGroup(0);
			const group2 = await view.getEditorGroup(1);

			expect(groups.length).equals(2);
			expect((await group1.getRect()).x).equals((await groups[0].getRect()).x);
			expect((await group2.getRect()).x).equals((await groups[1].getRect()).x);
		});

		it('openEditor works for different groups', async function () {
			const editor1 = await view.openEditor(testFile, 0);
			const editor2 = await view.openEditor(testFile, 1);

			expect((await editor1.getRect()).x < (await editor2.getRect()).x);
		});

		it('closeEditor works for different groups', async function () {
			await view.getDriver().actions().keyDown(EditorView.ctlKey).sendKeys('\\').keyUp(EditorView.ctlKey).perform();
			await waitFor(
				async () => {
					return (await view.getEditorGroups()).length === 3;
				},
				{ timeout: 10000, message: 'Expected 3 editor groups after split' },
			);

			await view.closeEditor(testFile, 2);
			await waitFor(
				async () => {
					return (await view.getEditorGroups()).length === 2;
				},
				{ timeout: 5000, message: 'Expected 2 editor groups after closing' },
			);
			expect((await view.getEditorGroups()).length).equals(2);
		});

		it('getOpenEditorTitles works for different editor groups', async function () {
			const titles = await view.getOpenEditorTitles();
			const titles1 = await view.getOpenEditorTitles(0);
			const titles2 = await view.getOpenEditorTitles(1);

			const allTitles = [...titles1, ...titles2];
			expect(titles).deep.equals(allTitles);
		});
	});

	async function openDropDownMenuEditorAction(editorView: EditorView, actionLabel: string): Promise<ContextMenu | undefined> {
		let contextMenu: ContextMenu | undefined = undefined;
		await view.getDriver().wait(async () => {
			try {
				const action = await editorView.getAction(actionLabel);
				if (action) {
					contextMenu = await action.open();
					return true;
				} else {
					return false;
				}
			} catch {
				return false;
			}
		});
		return contextMenu;
	}

	async function newUntitledFile(title?: string, group?: number, timeout: number = 10000): Promise<void> {
		// a direct command: the "Create: New File..." picker sometimes never opened in a freshly started hidden window
		await new Workbench().executeCommand('File: New Untitled Text File');
		if (title === undefined) {
			await view.getDriver().sleep(500);
		} else {
			let view = new EditorView();
			await view.getDriver().wait(
				async () => {
					try {
						return await view.getTabByTitle(title, group);
					} catch (e) {
						if (e instanceof EditorTabNotFound) {
							return undefined;
						}
						if (e instanceof error.StaleElementReferenceError) {
							view = new EditorView();
							return undefined;
						}
						throw e;
					}
				},
				timeout,
				`could not find tab with title '${title}' in group '${group}'`,
			);
		}
	}
});

describe('EditorTab.getTooltip', function () {
	this.timeout(90000);

	it('reads a preview tab hover without changing the active editor or keyboard focus', async function () {
		const view = new EditorView();
		const previewSetting = async () => (await new Workbench().openSettings()).findSettingByID('workbench.editor.enablePreview');
		await view.closeAllEditors();
		const setting = await previewSetting();
		const previous = await setting.getValue();
		try {
			await setting.setValue(true);
			const explorer = await ((await new ActivityBar().getViewControl('Explorer')) as ViewControl).openView();
			const section = await waitFor(() => explorer.getContent().getSection<DefaultTreeSection>('test-project'));
			await section.openItem('package.json');
			await waitFor(async () => (await (await view.getActiveTab())?.getTitle()) === 'package.json', {
				message: 'The Explorer did not open package.json',
			});
			const activeTooltip = await (await view.getTabByTitle('package.json')).getTooltip();
			expect(activeTooltip.replace(/\\/g, '/')).to.include('/test-project/package.json');
			expect(activeTooltip).to.include('(preview');

			await view.openEditor('Settings');
			const tab = await view.getTabByTitle('package.json');
			expect(await tab.isSelected()).to.be.false;
			const focused = await view.getDriver().switchTo().activeElement();
			expect(await tab.getTooltip()).to.equal(activeTooltip);
			expect(await view.getDriver().switchTo().activeElement().getId()).to.equal(await focused.getId());
			expect(await (await view.getActiveTab())?.getTitle()).to.equal('Settings');
		} finally {
			try {
				await (await previewSetting()).setValue(previous);
			} finally {
				await view.closeAllEditors();
			}
		}
	});

	it('distinguishes files with the same name without switching tabs', async function () {
		const view = new EditorView();
		const resources = path.resolve(__dirname, '..', '..', '..', 'resources');
		const files = ['debug-project/.vscode/settings.json', 'test-folder/.vscode/settings.json'];
		await view.closeAllEditors();
		try {
			await VSBrowser.instance.openResources(...files.map((file) => path.join(resources, file)));
			await waitFor(async () => (await view.getOpenTabs()).length === files.length, {
				message: 'Both settings.json tabs should be open',
			});

			const activeFile = await waitFor(
				async () => {
					const uri = await new TextEditor().getFileUri();
					return files.find((file) => uri?.endsWith('/' + file));
				},
				{ message: 'Expected one of the settings files in the active editor' },
			);
			const active = await view.getActiveTab();
			expect(active).to.exist;
			const matches: string[] = [];
			for (const tab of await view.getOpenTabs()) {
				const selected = await tab.isSelected();
				const tooltip = (await tab.getTooltip()).replace(/\\/g, '/');
				const paths = files.filter((file) => tooltip.endsWith('/' + file) || tooltip.includes('/' + file + ' \u2022 '));
				expect(paths, tooltip).to.have.lengthOf(1);
				expect(paths[0] === activeFile, tooltip).to.equal(selected);
				matches.push(paths[0]);
				expect(await active?.isSelected()).to.be.true;
			}
			expect(matches).to.have.members(files);
		} finally {
			await view.closeAllEditors();
		}
	});
});
