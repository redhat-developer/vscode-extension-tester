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

export * from './types';
export { InstallationLayout, parseBaseVersion, getExtensionGallery, expandLocation, readInstallationLayout, findInstallationLayout } from './installation';
export { EditorCli, EditorCliTarget, EditorCliOptions, cliEnvironment } from './editorCli';
export { VSCodeDistribution, vscodeDownloadPlatform, vscodeLinuxArch } from './distributions/vscodeDistribution';
export { BaseEditorProfile, EditorProfileDefinition } from './profiles/baseProfile';
export { VSCODE_PROFILE } from './profiles/vscode';
export { EditorRegistry, createDefaultRegistry } from './registry';
export { DownloadSource, resolveMacExecutable } from './sources/downloadSource';
export {
	InstalledSource,
	InstalledEditorOptions,
	CODE_PATH_ENV,
	CODE_EDITOR_ENV,
	CODE_BASE_VERSION_ENV,
	createGenericProfile,
	installedEditorOptions,
	fromEnvironment,
	selectEditorLayer,
	parseBaseVersionOption,
	resolveInstallation,
	wantsInstalledEditor,
} from './sources/installedSource';
