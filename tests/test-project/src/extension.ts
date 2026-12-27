import * as path from 'path';
import * as vscode from 'vscode';
import { CatScratchEditorProvider } from './catScratchEditor';
import { CodelensProvider } from './codelensProvider';
import { TreeView, TreeView2 } from './treeView';

export const ERROR_MESSAGE_COMMAND = 'extension.errorMsg';

export function activate(context: vscode.ExtensionContext) {
	context.subscriptions.push(
		vscode.languages.registerCodeActionsProvider(
			{ scheme: 'file', pattern: '**/quick-fix.txt' },
			{
				provideCodeActions(document, range) {
					const line = range.start.line;
					if (line > 1) {
						return [];
					}
					const titles = line === 0 ? ['First fix', 'Second fix', 'Disabled fix'] : Array.from({ length: 60 }, (_, i) => 'Fix ' + (i + 1));
					return titles.map((title) => {
						const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
						if (title === 'Disabled fix') {
							action.disabled = { reason: 'Unavailable' };
							return action;
						}
						action.edit = new vscode.WorkspaceEdit();
						action.edit.replace(document.uri, document.lineAt(line).range, title);
						return action;
					});
				},
			},
		),
	);
	const openCommand = vscode.commands.registerCommand('extension.openFile', async () => {
		const document = await vscode.workspace.openTextDocument(vscode.Uri.file(path.resolve(__dirname, '..', '..', 'resources', 'test-file.ts')));
		await vscode.window.showTextDocument(document);
	});
	const openFolder = vscode.commands.registerCommand('extension.openFolder', () => {
		const dirpath = path.resolve(__dirname, '..', '..', 'resources', 'test-folder');
		vscode.workspace.updateWorkspaceFolders(vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders.length : 0, null, {
			uri: vscode.Uri.file(dirpath),
		});
	});
	const closeFolder = vscode.commands.registerCommand('extension.closeFolder', () => {
		vscode.workspace.updateWorkspaceFolders(0, 1);
	});
	const testCommand = vscode.commands.registerCommand('extension.test', async () => {
		await vscode.window.showQuickPick([
			{ label: 'TestLabel', description: 'Test Description', detail: '/full/path/to/TestLabel' },
			{ label: 'NoDetail' },
			...Array.from({ length: 100 }, (_, index) => ({ label: `Item ${index + 1}` })),
		]);
	});
	const webViewCommand = vscode.commands.registerCommand('extension.webview', async () => {
		const col: vscode.ViewColumn = (vscode.window.activeTextEditor ? vscode.window.activeTextEditor.viewColumn : undefined) || vscode.ViewColumn.One;
		openTestView(col);
	});

	// Hidden webviews that retain their context stay in the DOM (#1890)
	const retainedWebViewCommand = vscode.commands.registerCommand('extension.webview.retained', () => {
		openTestView(vscode.ViewColumn.One, true);
	});
	context.subscriptions.push(retainedWebViewCommand);

	const columns: vscode.ViewColumn[] = [vscode.ViewColumn.Two, vscode.ViewColumn.Three, vscode.ViewColumn.Four];
	for (const c of columns) {
		const webViewCmd = vscode.commands.registerCommand(`extension.webview.${c}`, async () => {
			openTestView(c);
		});
		context.subscriptions.push(webViewCmd);
	}

	const notificationCommand = vscode.commands.registerCommand('extension.notification', async () => {
		await vscode.window.showInformationMessage('This is a notification', 'Yes', "Don't Show Again");
	});
	const quickPickCommand = vscode.commands.registerCommand('extension.quickpick', async () => {
		await vscode.window.showQuickPick(['test1', 'test2', 'test3'], {
			canPickMany: true,
			ignoreFocusOut: true,
		});
	});
	const quickPickButtonsCommand = vscode.commands.registerCommand('extension.quickPickButtons', () => {
		const quickPick = vscode.window.createQuickPick();
		quickPick.title = 'Test Quick Input Buttons';
		quickPick.items = [
			{
				label: 'Item A',
				buttons: [{ iconPath: new vscode.ThemeIcon('trash'), tooltip: 'Delete item' }],
			},
			{ label: 'Item B' },
		];
		quickPick.buttons = [
			vscode.QuickInputButtons.Back,
			{
				iconPath: new vscode.ThemeIcon('refresh'),
				tooltip: 'Reload items',
			},
			{
				iconPath: new vscode.ThemeIcon('eye'),
				tooltip: 'Toggle filter',
				toggle: { checked: false },
			},
		];
		quickPick.onDidTriggerButton((button) => {
			if (button.tooltip === 'Reload items') {
				quickPick.items = [{ label: 'Item C' }, { label: 'Item D' }];
			} else if (button.tooltip === 'Toggle filter' && button.toggle) {
				button.toggle.checked = !button.toggle.checked;
			} else if (button === vscode.QuickInputButtons.Back) {
				quickPick.hide();
			}
		});
		quickPick.onDidAccept(() => quickPick.hide());
		quickPick.show();
	});

	context.subscriptions.push(
		vscode.commands.registerCommand('extension.helloWorld', async () => {
			await vscode.window.showInformationMessage('Hello World!');
		}),
	);
	context.subscriptions.push(
		vscode.commands.registerCommand('extension.helloWorld2', async () => {
			await vscode.window.showInformationMessage('Hello World, Test Project!');
		}),
	);
	context.subscriptions.push(openCommand);
	context.subscriptions.push(openFolder);
	context.subscriptions.push(closeFolder);
	context.subscriptions.push(testCommand);
	context.subscriptions.push(webViewCommand);
	context.subscriptions.push(notificationCommand);
	context.subscriptions.push(quickPickCommand);
	context.subscriptions.push(quickPickButtonsCommand);
	context.subscriptions.push(vscode.commands.registerCommand('extension.warningMsg', () => vscode.window.showWarningMessage('This is a warning!')));
	context.subscriptions.push(vscode.commands.registerCommand(ERROR_MESSAGE_COMMAND, () => vscode.window.showErrorMessage('This is an error!')));
	context.subscriptions.push(CatScratchEditorProvider.register(context));

	new TreeView(context, 'testView');
	new TreeView2(context, 'testView2');

	context.subscriptions.push(
		vscode.commands.registerCommand('testView.refresh', async () => {
			await vscode.window.showInformationMessage('Refresh View button clicked!');
		}),
	);

	context.subscriptions.push(
		vscode.window.createTreeView('emptyView', {
			treeDataProvider: {
				getChildren: async (e?: { key: string }) => {
					if (emptyViewNoContent) {
						return undefined;
					}
					if (!e) {
						return [{ key: 'There is content!' }, { key: SLOW_ITEM }];
					}
					// a slow provider, like one that asks a remote server: VS Code shows a loading spinner meanwhile
					await new Promise((resolve) => setTimeout(resolve, 4000));
					return [{ key: `${SLOW_ITEM} child` }];
				},
				getTreeItem: (e) =>
					new vscode.TreeItem(e.key, e.key === SLOW_ITEM ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None),
				onDidChangeTreeData: emitter.event,
			},
		}),
	);

	context.subscriptions.push(
		vscode.commands.registerCommand('extension.populateTestView', async () => {
			emptyViewNoContent = false;
			emitter.fire(undefined);
		}),
	);

	const codelensProvider = new CodelensProvider();
	context.subscriptions.push(
		vscode.languages.registerCodeLensProvider('*', codelensProvider),
		vscode.commands.registerCommand('extension.enableCodeLens', async () => {
			await vscode.workspace.getConfiguration('testProject').update('enableCodeLens', true, true);
		}),
		vscode.commands.registerCommand('extension.disableCodeLens', async () => {
			await vscode.workspace.getConfiguration('testProject').update('enableCodeLens', false, true);
		}),
		vscode.commands.registerCommand('extension.codelensAction', async (args: any) => {
			await vscode.window.showInformationMessage(`CodeLens action clicked with args=${args}`);
		}),
		vscode.window.registerWebviewViewProvider('myPanelView', new MyPanelView()),
		vscode.window.registerWebviewViewProvider('mySidePanelView', new MySidePanelView()),
		// Hidden webview views that retain their context stay in the DOM (#1890)
		vscode.window.registerWebviewViewProvider('myRetainedPanelView', new MyRetainedPanelView(), { webviewOptions: { retainContextWhenHidden: true } }),
	);

	vscode.commands.registerCommand('extension.treeItemAction', async () => {});
}

export function deactivate() {}

let emptyViewNoContent: boolean = true;
const SLOW_ITEM = 'Slow to load';
const emitter = new vscode.EventEmitter<undefined>();
// Numbers the test webviews so that tests can tell them apart by title
let webViewCount = 0;

function openTestView(viewColumn: vscode.ViewColumn, retainContextWhenHidden: boolean = false) {
	const webViewTitle = 'Test WebView ' + ++webViewCount;
	const panel = vscode.window.createWebviewPanel('testView', webViewTitle, viewColumn, { retainContextWhenHidden });
	const disposables: vscode.Disposable[] = [];

	const update = (title: string) => {
		panel.title = title;
		panel.webview.html = `<!DOCTYPE html>
			<html lang="en">
			<head>
				<meta charset="UTF-8">
				<meta name="viewport" content="width=device-width, initial-scale=1.0">
				<title>${title}</title>
			</head>
			<body>
				<h1>This is a web view with title: ${title}</h1>
			</body>
			</html>`;
	};
	update(webViewTitle);

	panel.onDidDispose(
		() => {
			while (disposables.length) {
				const x = disposables.pop();
				if (x) {
					x.dispose();
				}
			}
		},
		null,
		disposables,
	);

	panel.onDidChangeViewState(
		() => {
			if (panel.visible) {
				update(webViewTitle);
			}
		},
		null,
		disposables,
	);
}

class MyPanelView implements vscode.WebviewViewProvider {
	resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
		webviewView.webview.html =
			'<!DOCTYPE html><html><head><title>My Panel View</title></head><body><div><h1>Shopping List</h1><ul><li>Apple</li><li>Banana</li></ul></div></body></html>';
	}
}

class MySidePanelView implements vscode.WebviewViewProvider {
	resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
		webviewView.webview.html =
			'<!DOCTYPE html><html><head><title>My Side Panel View</title></head><body><div><h1>Shopping Side List</h1><ul><li>Side Apple</li><li>Side Banana</li></ul></div></body></html>';
	}
}

class MyRetainedPanelView implements vscode.WebviewViewProvider {
	resolveWebviewView(webviewView: vscode.WebviewView): void | Thenable<void> {
		webviewView.webview.html =
			'<!DOCTYPE html><html><head><title>My Retained Panel View</title></head><body><div><h1>Retained List</h1><ul><li>Retained Apple</li><li>Retained Banana</li></ul></div></body></html>';
	}
}
