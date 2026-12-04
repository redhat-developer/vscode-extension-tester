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
import { ReportsTreeProvider } from '../providers/reportsTreeProvider';
import { watchResourceFolder } from './watcherStore';

/**
 * Creates (or re-creates) the file system watcher of the reports folder, which refreshes the reports view.
 *
 * @param {vscode.ExtensionContext} context - The extension context that disposes of the watcher.
 * @param {ReportsTreeProvider} provider - The tree data provider of the reports view.
 * @param {Logger} logger - The logging utility.
 */
export function createReportsWatcher(context: vscode.ExtensionContext, provider: ReportsTreeProvider, logger: Logger) {
	watchResourceFolder(context, 'reports', provider, logger);
}
