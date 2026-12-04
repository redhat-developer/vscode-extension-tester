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
 * Provides a tree view of the failure reports that ExTester writes for failed tests and hooks:
 * a JSON report of each failure and `failures.json` in `<storage>/reports/<run>/`.
 */
export class ReportsTreeProvider extends ResourceTreeProvider<ReportsResourcesItem> {
	constructor(logger: Logger) {
		super(logger, 'reports');
	}

	resolveRootPath(): string {
		return this.resolveBasePath('reports');
	}

	getChildren(element?: ReportsResourcesItem): Promise<ReportsResourcesItem[]> {
		return this.listFolder(element, 'No reports', (label, filePath, isDir) => new ReportsResourcesItem(label, filePath, isDir));
	}
}

/**
 * Represents a tree item in the reports explorer.
 */
export class ReportsResourcesItem extends ResourceTreeItem {
	constructor(label: string, filePath: string, isDir: boolean) {
		super(label, filePath, isDir, 'reportFolder', 'reportFile');
	}

	protected buildOpenCommand(filePath: string): vscode.Command {
		return {
			command: 'vscode.open',
			title: 'Open Report',
			arguments: [vscode.Uri.file(filePath)],
		};
	}
}
