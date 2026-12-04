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

import * as vscode from 'vscode';
import { Logger } from '../logger/logger';
import { ResourceTreeItem, ResourceTreeProvider } from './resourceTreeProvider';

/**
 * Provides a tree view for displaying screenshots within the ExTester VS Code extension.
 */
export class ScreenshotsTreeProvider extends ResourceTreeProvider<ScreenshotsResourcesItem> {
	constructor(logger: Logger) {
		super(logger, 'screenshots');
	}

	resolveRootPath(): string {
		return this.resolveBasePath('screenshots');
	}

	getChildren(element?: ScreenshotsResourcesItem): Promise<ScreenshotsResourcesItem[]> {
		return this.listFolder(element, 'No screenshots', (label, filePath, isDir) => new ScreenshotsResourcesItem(label, filePath, isDir));
	}
}

/**
 * Represents a tree item in the screenshots explorer.
 */
export class ScreenshotsResourcesItem extends ResourceTreeItem {
	constructor(label: string, filePath: string, isDir: boolean) {
		super(label, filePath, isDir, 'screenshotFolder', 'screenshotFile');
	}

	protected buildOpenCommand(filePath: string): vscode.Command {
		return {
			command: 'vscode.open',
			title: 'Open Screenshot',
			arguments: [vscode.Uri.file(filePath)],
		};
	}
}
