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

import { By, IRectangle, WebElement } from 'selenium-webdriver';
import { ViewSection } from '../components/sidebar/ViewSection';

type PartialDeep<T> = T extends object ? { [K in keyof T]?: PartialDeep<T[K]> } : T;

type WebElementFunction<E extends WebElement, T> = (element: E) => T | PromiseLike<T>;
type LocatorAwareWebElementFunction<T> = (element: WebElement, locator: Locators) => T | PromiseLike<T>;

/**
 * Type definitions for all used locators
 */
export interface Locators {
	// AbstractElement properties
	AbstractElement: {
		enabled: WebElementFunction<WebElement, boolean>;
		selected: WebElementFunction<WebElement, boolean>;
		tag: By;
	};

	// Activity Bar
	ActivityBar: {
		constructor: By;
		viewContainer: By;
		label: string;
		actionsContainer: By;
		actionItem: By;
	};
	ViewControl: {
		attribute: string;
		klass: string;
		scmId: By;
		debugId: By;
		badge: By;
	};

	// Bottom Bar
	BottomBarPanel: {
		constructor: By;
		problemsTab: string;
		outputTab: string;
		debugTab: string;
		terminalTab: string;
		maximize: string;
		restore: string;
		close: string;
		tabContainer: By;
		tab: (title: string) => By;
		actions: By;
		globalActions: By;
		action: (label: string) => By;
		closeAction: By;
		openTabElement: (title: string) => By;
	};
	BottomBarViews: {
		actionsContainer: (label: string) => By;
		channelOption: By;
		channelCombo: By;
		channelText: By;
		channelRow: By;
		textArea: By;
		clearText: By;
	};
	ProblemsView: {
		constructor: By;
		markersFilter: By;
		input: By;
		collapseAll: By;
		markerRow: By;
		rowLabel: string;
		label: By;
		markerTwistie: By;
		changeCount: By;
	};
	TerminalView: {
		constructor: By;
		actionsLabel: string;
		textArea: By;
		activeTextArea: By;
		wrapper: By;
		promptDecoration: By;
		finishedCommandDecoration: By;
		killTerminal: By;
		newTerminal: By;
		tabList: By;
		singleTab: By;
		selectedRow: By;
		row: By;
		newCommand: string;
		focusCommand: string;
	};
	DebugConsoleView: {
		constructor: By;
	};
	OutputView: {
		constructor: By;
		actionsLabel: string;
		optionByName: (name: string) => By;
		currentChannelAttribute: string;
	};
	WebviewView: {
		iframe: By;
	};

	// Editors
	EditorView: {
		constructor: By;
		editorGroup: By;
		settingsEditor: By;
		webView: By;
		diffEditor: By;
		tab: By;
		closeTab: By;
		tabTitle: string;
		tabSeparator: string;
		tabLabel: string;
		actionContainer: By;
		actionItem: By;
		attribute: string;
		dropdown: string;
	};
	Editor: {
		constructor: By;
		inputArea: By;
		title: By;
		tabLabelElement: By;
		tabHoverContents: By;
	};
	TextEditor: {
		activeTab: By;
		breakpoint: {
			pauseSelector: By;
			generalSelector: By;
			properties: {
				enabled: WebElementFunction<WebElement, boolean>;
				line: {
					selector: By;
					number: WebElementFunction<WebElement, number>;
				};
				paused: WebElementFunction<WebElement, boolean>;
			};
		};
		editorContainer: By;
		dataUri: string;
		formatDoc: string;
		marginArea: By;
		lineNumber: (line: number) => By;
		lineOverlay: (line: number) => By;
		debugHint: By;
		selection: By;
		findWidget: By;
		shadowRootHost: By;
		monacoMenuContainer: By;
		glyphMarginWidget: By;
		lineElement: (styleTopAttr: string) => By;
		contentWidgets: By;
		contentWidgetsElements: By;
		elementLevelBack: By;
	};
	FindWidget: {
		toggleReplace: By;
		replacePart: By;
		findPart: By;
		matchCount: By;
		input: By;
		content: By;
		button: (title: string) => By;
		checkbox: (title: string) => By;
		nextMatch: string;
		previousMatch: string;
	};
	CodeActionMenu: {
		constructor: By;
		row: By;
		item: By;
		label: By;
	};
	ContentAssist: {
		constructor: By;
		message: By;
		itemRows: By;
		itemRow: By;
		itemLabel: By;
		itemText: By;
		itemList: By;
		firstItem: By;
	};
	SettingsEditor: {
		title: string;
		itemRow: By;
		header: By;
		tabs: By;
		actions: By;
		action: (label: string) => By;
		settingConstructor: (title: string, category: string) => By;
		settingDescription: By;
		settingLabel: By;
		settingCategory: By;
		comboSetting: By;
		comboOption: By;
		comboValue: string;
		textSetting: By;
		checkboxSetting: By;
		checkboxChecked: string;
		linkButton: By;
		itemCount: By;
		arraySetting: By;
		arrayRoot: By;
		arrayRow: By;
		arrayRowValue: By;
		arrayNewRow: By;
		arrayEditRow: By;
		arrayBtnConstructor: (label: string) => By;
		arraySettingItem: {
			btnConstructor: (label: string) => By;
		};
		button: By;
	};
	DiffEditor: {
		originalEditor: By;
		modifiedEditor: By;
	};
	WebView: {
		iframe: By;
		activeFrame: By;
	};
	ExtensionEditorView: {
		constructor: By;
		name: By;
		version: By;
		publisher: By;
		description: By;
		count: By;
		navbar: By;
		tab: By;
		activeTab: By;
		specificTab: (tabname: string) => By;
	};
	ExtensionEditorDetailsSection: {
		categoriesContainer: By;
		category: By;
		resourcesContainer: By;
		resource: By;
		moreInfoContainer: By;
		moreInfo: By;
		moreInfoElements: By;
		readmeContent: By;
	};
	EditorAction: {
		shadowRootHost: By;
		monacoMenuContainer: By;
	};

	// Menus
	ContextMenu: {
		contextView: By;
		constructor: By;
		itemConstructor: (label: string) => By;
		itemElement: By;
		itemLabel: By;
		itemText: string;
		itemNesting: By;
		viewBlock: By;
		shadowRootHost: By;
	};
	TitleBar: {
		constructor: By;
		itemConstructor: (label: string) => By;
		itemElement: By;
		itemLabel: string;
		title: By;
		/** the "More" (...) button that holds the menus which do not fit a narrow title bar */
		overflowButton: By;
	};
	WindowControls: {
		constructor: By;
		minimize: By;
		maximize: By;
		restore: By;
		close: By;
	};

	// Side Bar
	SideBarView: {
		constructor: By;
	};
	ViewTitlePart: {
		constructor: By;
		title: By;
		action: By;
		actionLabel: string;
		actionConstructor: (title: string) => By;
	};
	ViewContent: {
		constructor: By;
		progress: By;
		section: By;
		defaultView: By;
		extensionsView: By;
	};
	ViewSection: {
		title: By;
		titleText: string;
		header: By;
		headerExpanded: string;
		headerCollapseExpandButton: By;
		actions: By;
		actionConstructor: (label: string) => By;
		button: By;
		buttonLabel: string;
		level: string;
		index: string;
		welcomeContent: By;
		shadowRootHost: By;
		monacoMenuContainer: By;
	};
	TreeItem: {
		actions: By;
		actionLabel: By;
		actionTitle: string;
		twistie: By;
		twistieLoading: string;
	};
	DefaultTreeSection: {
		itemRow: By;
		itemLabel: string;
		rowContainer: By;
		rowWithLabel: (label: string) => By;
		lastRow: By;
		type: {
			default: LocatorAwareWebElementFunction<boolean>;
			marketplace: {
				extension: LocatorAwareWebElementFunction<boolean>;
			};
		};
	};
	DefaultTreeItem: {
		ctor: (label: string) => By;
		twistie: By;
		tooltip: By;
		labelAttribute: string;
	};
	CustomTreeSection: {
		itemRow: By;
		itemLabel: By;
		rowContainer: By;
		rowWithLabel: (label: string) => By;
	};
	CustomTreeItem: {
		constructor: (label: string) => By;
		expandedAttr: string;
		expandedValue: string;
		tooltipAttribute: string;
		tooltipElement: By;
		description: By;
	};
	DebugBreakpointSection: {
		predicate: WebElementFunction<ViewSection, boolean>;
	};
	BreakpointSectionItem: {
		breakpoint: {
			constructor: By;
		};
		breakpointCheckbox: {
			constructor: By;
			value: WebElementFunction<WebElement, boolean>;
		};
		label: {
			constructor: By;
			value: WebElementFunction<WebElement, string>;
		};
		filePath: {
			constructor: By;
			value: WebElementFunction<WebElement, string>;
		};
		lineNumber: {
			constructor: By;
			value: WebElementFunction<WebElement, string>;
		};
	};
	DebugVariableSection: {
		predicate: WebElementFunction<ViewSection, boolean>;
	};
	VariableSectionItem: {
		label: WebElementFunction<WebElement, string>;
		name: {
			constructor: By;
			value: WebElementFunction<WebElement, string>;
			tooltip: WebElementFunction<WebElement, string>;
		};
		value: {
			constructor: By;
			value: WebElementFunction<WebElement, string>;
			tooltip: WebElementFunction<WebElement, string>;
		};
	};
	DebugCallStackSection: {
		predicate: WebElementFunction<ViewSection, boolean>;
	};
	CallStackItem: {
		label: By;
		text: By;
	};
	WatchSection: {
		predicate: WebElementFunction<ViewSection, boolean>;
		input: By;
		addExpression: string;
		refresh: string;
		removeAll: string;
		collapseAll: string;
	};
	WatchSectionItem: {
		label: By;
		value: By;
		remove: string;
	};
	ExtensionsViewSection: {
		items: By;
		itemRow: By;
		itemTitle: By;
		searchBox: By;
		textContainer: By;
		textField: By;
	};
	ExtensionsViewItem: {
		version: By;
		author: By;
		description: By;
		install: By;
		manage: By;
	};
	ScmView: {
		providerHeader: By;
		providerRelative: By;
		initButton: By;
		providerTitle: By;
		providerType: By;
		action: By;
		actionConstructor: (title: string) => By;
		actionLabel: string;
		inputField: By;
		changeItem: By;
		changeName: By;
		changeCount: By;
		changeLabel: By;
		changeDesc: By;
		resource: By;
		changes: By;
		stagedChanges: By;
		expand: By;
		more: By;
		multiMore: By;
		multiScmProvider: By;
		singleScmProvider: By;
		multiProviderItem: By;
		itemLevel: (level: number) => By;
		itemIndex: (index: number) => By;
		shadowRootHost: By;
		monacoMenuContainer: By;
		sourceControlSection: By;
	};
	DebugView: {
		launchCombo: By;
		launchSelect: By;
		launchSelectAttribute: string;
		launchOption: By;
		optionByName: (name: string) => By;
		startButton: By;
	};
	DebugToolbar: {
		ctor: By;
		button: (title: string) => By;
	};

	// Status Bar
	StatusBar: {
		constructor: By;
		language: By;
		lines: By;
		encoding: By;
		indent: By;
		selection: By;
		notifications: By;
		bell: By;
		item: By;
		itemTitle: string;
		aTag: By;
	};

	// Workbench
	Workbench: {
		constructor: By;
		notificationContainer: By;
		notificationItem: By;
	};
	Notification: {
		message: By;
		icon: By;
		source: By;
		progress: By;
		dismiss: By;
		expand: By;
		actions: By;
		action: By;
		actionLabel: {
			value: WebElementFunction<WebElement, string>;
		};
		standalone: (id: string) => By;
		standaloneContainer: By;
		center: (index: number) => By;
		buttonConstructor: (title: string) => By;
	};
	NotificationsCenter: {
		constructor: By;
		close: By;
		clear: By;
		row: By;
	};

	// Inputs
	Input: {
		inputBox: By;
		input: By;
		quickPickIndex: (index: number) => By;
		quickPickPosition: (index: number) => By;
		quickPickLabel: By;
		quickPickDescription: By;
		quickPickDetail: By;
		quickPickSelectAll: By;
		quickPickIsSelected: string;
		titleBar: By;
		title: By;
		backButton: By;
		titleBarButtons: By;
		multiSelectIndex: (index: number) => By;
		button: By;
		buttonLabel: string;
	};
	InputBox: {
		constructor: By;
		message: By;
		progress: By;
		quickList: By;
		rows: By;
		row: By;
	};
	QuickOpenBox: {
		constructor: By;
		progress: By;
		quickList: By;
		row: By;
	};

	// Dialogs
	Dialog: {
		constructor: By;
		message: By;
		details: By;
		buttonContainer: By;
		button: By;
		closeButton: By;
		buttonLabel: {
			value: WebElementFunction<WebElement, string>;
		};
	};

	WelcomeContent: {
		button: By;
		text: By;
		buttonOrText: By;
	};
}

/**
 * Definition for locator diff object
 */
export interface LocatorDiff {
	locators: PartialDeep<Locators> & Record<string, Record<string, unknown>>;
	extras?: object;
}

export function hasAttribute(attr: string, value?: string, locator?: By): (el: WebElement) => Promise<boolean> {
	return async (el: WebElement) => {
		el = locator ? await el.findElement(locator) : el;
		const attrValue = await el.getAttribute(attr);
		if (value === undefined) {
			return attrValue !== null;
		}
		return attrValue === value;
	};
}

export function hasClass(classOrPredicate: string | ((klass: string) => boolean), locator?: By): (el: WebElement) => Promise<boolean> {
	return async (el: WebElement) => {
		el = locator ? await el.findElement(locator) : el;
		const klasses = await el.getAttribute('class');
		const segments = klasses?.split(/\s+/g);
		const predicate = typeof classOrPredicate === 'string' ? (klass: string) => klass === classOrPredicate : classOrPredicate;
		return segments?.find(predicate) !== undefined;
	};
}

export function hasNotClass(klass: string, locator?: By): (el: WebElement) => Promise<boolean> {
	return async (el: WebElement) => {
		el = locator ? await el.findElement(locator) : el;
		return !(await hasClass(klass).call(undefined, el));
	};
}

export function hasElement(locatorSelector: (l: Locators) => By): (el: WebElement, locators: Locators) => Promise<boolean> {
	return async (el: WebElement, locators: Locators) => {
		return (await el.findElements(locatorSelector(locators))).length > 0;
	};
}

export function fromAttribute(attribute: string, locator?: By): (el: WebElement) => Promise<string> {
	return async (el: WebElement) => {
		el = locator ? await el.findElement(locator) : el;
		return (await el.getAttribute(attribute))!;
	};
}

export function fromText(locator?: By): (el: WebElement) => Promise<string> {
	return async (el: WebElement) => {
		el = locator ? await el.findElement(locator) : el;
		return await el.getText();
	};
}

/**
 * Turn a string into an XPath 1.0 string literal that matches it exactly, quotes included.
 * Use it for every value put into an XPath expression: a label such as "Don't Show Again"
 * written between single quotes ends the literal early and makes the expression invalid.
 *
 * @param value the string to match
 * @returns the value in single quotes, in double quotes when it contains a single quote,
 * or a concat() expression when it contains both kinds of quote
 */
export function xpathLiteral(value: string): string {
	if (!value.includes("'")) {
		return `'${value}'`;
	}
	if (!value.includes('"')) {
		return `"${value}"`;
	}
	const parts = value.split("'").map((part) => `'${part}'`);
	const separator = `, "'", `;
	return `concat(${parts.join(separator)})`;
}

/**
 * Tell for each element whether it is rendered and not hidden by `visibility`, in one round trip.
 * When the check cannot run, no element is reported as displayed, so callers choose by geometry alone.
 */
async function getDisplayedFlags(elements: WebElement[]): Promise<boolean[]> {
	try {
		return await elements[0]
			.getDriver()
			.executeScript<boolean[]>(
				`return arguments[0].map((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');`,
				elements,
			);
	} catch {
		return elements.map(() => false);
	}
}

/**
 * Pick the element that overlaps the container the most.
 *
 * VS Code keeps the iframe of a webview created with `retainContextWhenHidden` in the DOM while the
 * webview is hidden. Its overlay only gets `visibility: hidden` and keeps its last position and size,
 * so a hidden webview overlaps its editor group or view container as much as the visible one does.
 * Displayed elements that overlap the container are therefore preferred over hidden ones. A hidden
 * element is still chosen when it is the only one in the container, e.g. while VS Code is showing it.
 *
 * @param container the rectangle of the container
 * @param testElements the candidate elements
 * @returns the best element, or undefined when none overlaps the container
 */
export async function findBestContainingElement(container: IRectangle, testElements: WebElement[]): Promise<WebElement | undefined> {
	if (testElements.length === 0) {
		return undefined;
	}

	// Short-circuit: single candidate needs no geometry.
	if (testElements.length === 1) {
		return testElements[0];
	}

	const [rects, displayed] = await Promise.all([Promise.all(testElements.map((el) => el.getRect())), getDisplayedFlags(testElements)]);

	// When the container has not been laid out yet its rect is {0,0,0,0}.
	// In that case overlap with any non-zero-position iframe would be negative
	// for all candidates, causing the function to incorrectly return undefined.
	// Fall back to picking a displayed element with the largest own area so that
	// the poll loop in switchToFrame can still make progress.
	const containerArea = container.width * container.height;
	if (containerArea === 0) {
		const ownAreas = rects.map((rect) => rect.width * rect.height);
		return testElements[pickBest(ownAreas, displayed)];
	}

	// Normal case: pick the iframe whose intersection with the container is largest.
	// Both spans must be non-negative, otherwise the element lies outside the container.
	const areas = rects.map((rect) => {
		const width = Math.min(container.x + container.width, rect.x + rect.width) - Math.max(container.x, rect.x);
		const height = Math.min(container.y + container.height, rect.y + rect.height) - Math.max(container.y, rect.y);
		return width < 0 || height < 0 ? -1 : width * height;
	});
	const bestIdx = pickBest(areas, displayed);
	return bestIdx === -1 ? undefined : testElements[bestIdx];
}

/**
 * Index of the largest non-negative area, preferring displayed elements with a positive area.
 * Returns -1 when every area is negative.
 */
function pickBest(areas: number[], displayed: boolean[]): number {
	const rank = (i: number) => (displayed[i] && areas[i] > 0 ? 1 : 0);
	let bestIdx = -1;
	for (let i = 0; i < areas.length; i++) {
		if (areas[i] < 0) {
			continue;
		}
		if (bestIdx === -1 || rank(i) > rank(bestIdx) || (rank(i) === rank(bestIdx) && areas[i] > areas[bestIdx])) {
			bestIdx = i;
		}
	}
	return bestIdx;
}
