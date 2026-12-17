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

import { ElementWithContextMenu } from '../ElementWithContextMenu';
import { AbstractElement } from '../AbstractElement';
import { WebElement, By, error } from 'selenium-webdriver';
import { NullAttributeError } from '../../errors/NullAttributeError';

/**
 * Arbitrary item in the side bar view
 */
export abstract class ViewItem extends ElementWithContextMenu {
	/**
	 * Select the item in the view.
	 * Note that selecting the item will toggle its expand state when applicable.
	 * @returns Promise resolving when the item has been clicked
	 */
	async select(): Promise<void> {
		await this.click();
	}
}

/**
 * Abstract representation of a row in the tree inside a view content section
 */
export abstract class TreeItem extends ViewItem {
	private static _childrenLoadTimeout: number = 30_000;

	/**
	 * How long `getChildren`, `findChildItem` and `hasChildren` wait for VS Code to finish loading
	 * the children of an item, in milliseconds (30 s by default). Raise it for trees backed by a slow remote service.
	 */
	static get childrenLoadTimeout(): number {
		return TreeItem._childrenLoadTimeout;
	}

	static set childrenLoadTimeout(timeout: number) {
		if (!Number.isFinite(timeout) || timeout < 0) {
			throw new RangeError(`childrenLoadTimeout must be a non-negative number of milliseconds, got ${timeout}`);
		}
		TreeItem._childrenLoadTimeout = timeout;
	}

	/**
	 * Retrieves the label of this view item
	 */
	abstract getLabel(): Promise<string>;

	/**
	 * Retrieves the tooltip of this TreeItem.
	 * @returns A promise resolving to the tooltip or undefined if the TreeItem has no tooltip.
	 */
	async getTooltip(): Promise<string | undefined> {
		return undefined;
	}

	/**
	 * Retrieves the description of this TreeItem.
	 * @returns A promise resolving to the tooltip or undefined if the TreeItem has no description.
	 */
	async getDescription(): Promise<string | undefined> {
		return undefined;
	}

	/**
	 * Finds if the item has children by actually counting the child items
	 * Note that this will expand the item if it was collapsed
	 * @returns Promise resolving to true/false
	 */
	async hasChildren(): Promise<boolean> {
		const children = await this.getChildren();
		return children && children.length > 0;
	}

	/**
	 * Finds whether the item is expanded. Always returns false if item has no children.
	 * @returns Promise resolving to true/false
	 */
	abstract isExpanded(): Promise<boolean>;

	/**
	 * Find children of an item, will try to expand the item in the process
	 * @returns Promise resolving to array of TreeItem objects, empty array if item has no children
	 */
	abstract getChildren(): Promise<TreeItem[]>;

	/**
	 * Finds if the item is expandable/collapsible
	 * @returns Promise resolving to true/false
	 */
	abstract isExpandable(): Promise<boolean>;

	/**
	 * Finds whether VS Code is still loading the children of this item, i.e. its twistie shows
	 * the loading spinner. A tree data provider with a slow `getChildren` (for example one that
	 * asks a remote server) leaves an expanded item in this state, with no child rows yet.
	 * @returns Promise resolving to true/false
	 */
	async isLoading(): Promise<boolean> {
		try {
			const classes = (await (await this.findTwistie()).getAttribute('class')) ?? '';
			return classes.split(/\s+/).includes(TreeItem.locators.TreeItem.twistieLoading);
		} catch (e) {
			if (e instanceof error.NoSuchElementError || e instanceof error.StaleElementReferenceError) {
				return false;
			}
			throw e;
		}
	}

	/**
	 * Expands the current item, if it can be expanded and is collapsed.
	 */
	async expand(): Promise<void> {
		if ((await this.isExpandable()) && !(await this.isExpanded())) {
			await (await this.findTwistie()).click();
			await this.getDriver().wait(() => this.isExpanded(), 5000, 'Tree item did not expand within 5s');
		}
	}

	/**
	 * Find a child item with the given name
	 * @returns Promise resolving to TreeItem object if the child item exists, undefined otherwise
	 */
	async findChildItem(name: string): Promise<TreeItem | undefined> {
		const children = await this.getChildren();
		for (const item of children) {
			if ((await item.getLabel()) === name) {
				return item;
			}
		}
	}

	/**
	 * Collapse the item if expanded
	 */
	async collapse(): Promise<void> {
		if ((await this.isExpandable()) && (await this.isExpanded())) {
			await (await this.findTwistie()).click();
		}
	}

	/**
	 * Find all action buttons bound to the view item
	 *
	 * @returns array of ViewItemAction objects, empty array if item has no
	 * actions associated
	 */
	async getActionButtons(): Promise<ViewItemAction[]> {
		await this.getDriver().actions().move({ origin: this }).perform();

		let container: WebElement;
		try {
			container = await this.findElement(TreeItem.locators.TreeItem.actions);
		} catch (e) {
			if (e instanceof error.NoSuchElementError) {
				return [];
			}
			throw e;
		}

		const actions: ViewItemAction[] = [];
		const items = await container.findElements(TreeItem.locators.TreeItem.actionLabel);

		for (const item of items) {
			const label = await item.getAttribute(TreeItem.locators.TreeItem.actionTitle);

			if (label === '' || label === null) {
				// unknown, skip the item
				continue;
			}

			try {
				actions.push(new ViewItemAction(ViewItemAction.locators.ViewSection.actionConstructor(label), this));
			} catch (e) {
				// the item was destroyed in meantime
				if (e instanceof error.NoSuchElementError) {
					continue;
				}

				if (e instanceof error.StaleElementReferenceError) {
					console.warn('ViewItem has become stale');
				}

				throw e;
			}
		}

		return actions;
	}

	/**
	 * Find action button for view item by label
	 * @param label label of the button to search by
	 *
	 * @returns ViewItemAction object if such button exists, undefined otherwise
	 */
	async getActionButton(label: string): Promise<ViewItemAction | undefined> {
		const actions = await this.getActionButtons();

		for (const action of actions) {
			try {
				if ((await action.getLabel()).includes(label)) {
					return action;
				}
			} catch (e) {
				if (e instanceof NullAttributeError || e instanceof error.StaleElementReferenceError) {
					continue;
				}
				throw e;
			}
		}

		return undefined;
	}

	/**
	 * Find all child elements of a tree item
	 * @param locator locator of a given type of tree item
	 */
	protected async getChildItems(locator: By): Promise<WebElement[]> {
		const expandable = await this.isExpandable();
		const wasExpanded = expandable && (await this.isExpanded());
		await this.expand();

		if (!expandable || wasExpanded) {
			// a slow tree data provider keeps the item expanded but without child rows while it loads
			await this.waitForChildrenLoaded();
			return await this.findChildRows(locator);
		}
		// The item reports itself expanded before VS Code renders its children, so give the rows a moment
		// to appear and settle. An expandable item can legitimately have no children, hence the short wait.
		// A slow provider shows no rows but a loading spinner, which VS Code only adds 800 ms after it
		// started asking for the children, so wait for either and then for the loading to end.
		const wait = this.getWaitHelper();
		await wait
			.forCondition(async () => (await this.findChildRows(locator)).length > 0 || (await this.isLoading()), {
				timeout: 1500,
				pollInterval: 50,
			})
			.catch(() => {
				/* no children rendered, the item may have none */
			});
		await this.waitForChildrenLoaded();
		await wait
			.forCountStable(async () => (await this.findChildRows(locator)).length, { timeout: 2000, stableChecks: 2, stabilityInterval: 100 })
			.catch(() => {
				/* keep whatever is rendered */
			});
		return await this.findChildRows(locator);
	}

	private async findChildRows(locator: By): Promise<WebElement[]> {
		const rows = await this.enclosingItem.findElements(locator);
		const baseIndex = +(await this.getAttribute(TreeItem.locators.ViewSection.index))!;
		const baseLevel = +(await this.getAttribute(TreeItem.locators.ViewSection.level))!;
		const positions = await Promise.all(
			rows.map(async (row) => ({
				level: +(await row.getAttribute(TreeItem.locators.ViewSection.level))!,
				index: +(await row.getAttribute(TreeItem.locators.ViewSection.index))!,
			})),
		);

		const items: WebElement[] = [];
		for (let i = 0; i < rows.length; i++) {
			const { level, index } = positions[i];
			if (index <= baseIndex || level > baseLevel + 1) {
				continue;
			}
			if (level <= baseLevel) {
				break;
			}
			items.push(rows[i]);
		}
		return items;
	}

	/**
	 * Wait while VS Code loads the children of this item (see {@link TreeItem.isLoading}),
	 * so that a slow tree data provider does not look like an item without children.
	 * Gives up quietly after the timeout and lets the caller read whatever rows exist.
	 * @param timeout maximum time to wait in milliseconds
	 */
	protected async waitForChildrenLoaded(timeout: number = TreeItem.childrenLoadTimeout): Promise<void> {
		try {
			await this.getDriver().wait(async () => !(await this.isLoading()), timeout);
		} catch (e) {
			if (!(e instanceof error.TimeoutError)) {
				throw e;
			}
		}
	}

	protected async findTwistie(): Promise<WebElement> {
		return await this.findElement(TreeItem.locators.TreeItem.twistie);
	}
}

/**
 * Action button bound to a view item
 */
export class ViewItemAction extends AbstractElement {
	constructor(actionConstructor: By, viewItem: TreeItem) {
		super(actionConstructor, viewItem);
	}

	/**
	 * Get label of the action button
	 */
	async getLabel(): Promise<string> {
		const value = await this.getAttribute(ViewItemAction.locators.ViewSection.buttonLabel);

		if (value === null) {
			throw new NullAttributeError(`${this.constructor.name}.getLabel returned null`);
		}

		return value;
	}
}
