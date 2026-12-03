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

/* eslint-disable no-redeclare */
import { IRectangle, Locator, WebElement, error } from 'selenium-webdriver';
import { AbstractElement } from '../AbstractElement';
import WebviewMixin from '../WebviewMixin';
import { findBestContainingElement, preferDisplayedElements } from '../../locators/locators';

/**
 * Page object representing a user-contributed panel implemented using a Webview.
 */
class WebviewViewBase extends AbstractElement {
	constructor(base: Locator | WebElement = WebviewViewBase.locators.Workbench.constructor, enclosingItem?: WebElement | Locator) {
		super(base, enclosingItem);
		// When built on another page object, e.g. `new WebviewView(new SideBarView())`,
		// keep that object's locator so the container can be looked up again once
		// its DOM reference goes stale.
		if (!this.locatorInfo && base instanceof AbstractElement) {
			this.locatorInfo = base.getLocatorInfo();
		}
	}

	async getViewToSwitchTo(): Promise<WebElement | undefined> {
		// Hidden webviews that retain their context stay in the DOM with their last
		// geometry, so drop them before choosing by geometry.
		const frames = await preferDisplayedElements(await this.getDriver().findElements(WebviewViewBase.locators.WebView.iframe));
		if (frames.length <= 1) {
			// Nothing to choose between, so the container's geometry is not needed.
			return frames[0];
		}
		return findBestContainingElement(await this.getContainerRect(), frames);
	}

	/**
	 * Get the rectangle of the container (side bar, panel, ...) that hosts the webview.
	 * A reference that went stale, e.g. because the page object was created before
	 * the view was opened, is located again from its locator instead of failing
	 * on every poll of switchToFrame.
	 */
	private async getContainerRect(): Promise<IRectangle> {
		try {
			return await this.getRect();
		} catch (e) {
			if (!(e instanceof error.StaleElementReferenceError || e instanceof error.NoSuchElementError) || !this.canAutoRecover()) {
				throw e;
			}
			let fresh: this;
			try {
				fresh = await this.reinitialize();
			} catch {
				// The container is not back in the DOM yet: let switchToFrame poll again.
				throw e;
			}
			return await fresh.getRect();
		}
	}
}

export const WebviewView = WebviewMixin(WebviewViewBase);
export type WebviewView = InstanceType<typeof WebviewView>;
