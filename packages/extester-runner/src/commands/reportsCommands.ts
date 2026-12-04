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
import { ReportsTreeProvider, ReportsResourcesItem } from '../providers/reportsTreeProvider';
import { clearResourceDirectory, deleteResourceItem, revealResourceDirectory, revealResourceItem } from './resourceCommands';

/**
 * Registers Reports view related commands for the VS Code extension.
 *
 * @param {vscode.ExtensionContext} context - The extension context, used for registering commands.
 * @param {ReportsTreeProvider} reportsDataProvider - The tree data provider responsible for managing the reports view.
 * @param {Logger} logger - The logging utility for debugging and tracking command execution.
 */
export function registerReportsCommands(context: vscode.ExtensionContext, reportsDataProvider: ReportsTreeProvider, logger: Logger) {
	context.subscriptions.push(
		vscode.commands.registerCommand('extester-runner.refreshReports', () => {
			logger.debug('Command triggered: extester-runner.refreshReports');
			reportsDataProvider.refresh();
		}),
		vscode.commands.registerCommand('extester-runner.clearReports', () => {
			logger.debug('Command triggered: extester-runner.clearReports');
			return clearResourceDirectory(reportsDataProvider, 'reports', logger);
		}),
		vscode.commands.registerCommand('extester-runner.deleteReportsItem', (item: ReportsResourcesItem) => {
			logger.debug(`Command triggered: extester-runner.deleteReportsItem on ${item?.filePath}`);
			return deleteResourceItem(item, reportsDataProvider, logger);
		}),
		vscode.commands.registerCommand('extester-runner.revealReports', () => {
			logger.debug('Command triggered: extester-runner.revealReports');
			return revealResourceDirectory(reportsDataProvider, logger);
		}),
		vscode.commands.registerCommand('extester-runner.revealReportsItem', (item: ReportsResourcesItem) => {
			logger.debug(`Command triggered: extester-runner.revealReportsItem on ${item?.filePath}`);
			return revealResourceItem(item, logger);
		}),
	);
}
