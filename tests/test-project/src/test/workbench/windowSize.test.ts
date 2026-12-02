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

import { expect } from 'chai';
import { ActivityBar, VSBrowser, WindowSize } from 'vscode-extension-tester';

/**
 * Puts the window back as the suite found it: maximized again when it was (as VS Code starts),
 * so the following tests run in the same window as the rest of CI.
 */
async function putBack(original: WindowSize, wasMaximized: boolean): Promise<void> {
	if (wasMaximized) {
		await VSBrowser.instance.maximize();
	} else {
		await VSBrowser.instance.setSize(original.width, original.height);
	}
}

describe('VSBrowser.setSize', function () {
	this.timeout(60000);
	let original: WindowSize;

	let wasMaximized: boolean;

	before(async function () {
		original = await VSBrowser.instance.getSize();
		wasMaximized = await VSBrowser.instance.isMaximized();
	});

	after(async function () {
		await putBack(original, wasMaximized);
	});

	// small enough for every CI screen (GitHub's Windows runners have a 1024x768 screen)
	for (const [width, height] of [
		[800, 600],
		[640, 480],
	]) {
		it(`resizes the window to ${width}x${height}`, async function () {
			const driver = VSBrowser.instance.driver;
			expect(await VSBrowser.instance.setSize(width, height)).to.deep.equal({ width, height });
			expect(await VSBrowser.instance.getSize()).to.deep.equal({ width, height });

			// the workbench has been laid out to fill the resized window. The test project zooms
			// out (window.zoomLevel), so the viewport is larger in CSS pixels than the window and
			// rounded: compare with 1px of tolerance.
			const layout = await driver.executeScript<{ inner: number[]; workbench: number[] }>(`
				const rect = document.querySelector('.monaco-workbench').getBoundingClientRect();
				return { inner: [innerWidth, innerHeight], workbench: [rect.width, rect.height] };`);
			expect(layout.workbench[0]).to.be.closeTo(layout.inner[0], 1);
			expect(layout.workbench[1]).to.be.closeTo(layout.inner[1], 1);

			// page objects keep working at the new size
			expect(await new ActivityBar().getViewControl('Explorer')).not.to.be.undefined;
		});
	}

	it('rejects a size that is not a positive integer', async function () {
		let error: unknown;
		try {
			await VSBrowser.instance.setSize(0, 600);
		} catch (err) {
			error = err;
		}
		expect(error).to.be.instanceOf(RangeError);
	});
});

describe('VSBrowser.maximize and restore', function () {
	this.timeout(60000);
	let original: WindowSize;

	async function workArea(): Promise<{ width: number; height: number }> {
		return VSBrowser.instance.driver.executeScript('return { width: screen.availWidth, height: screen.availHeight };');
	}

	// Xvfb keeps a window that fills its screen 1px short
	function expectToFill(size: WindowSize, area: { width: number; height: number }): void {
		expect(size.width).to.be.closeTo(area.width, 2);
		expect(size.height).to.be.closeTo(area.height, 2);
	}

	let wasMaximized: boolean;

	before(async function () {
		original = await VSBrowser.instance.getSize();
		wasMaximized = await VSBrowser.instance.isMaximized();
	});

	after(async function () {
		await putBack(original, wasMaximized);
	});

	it('restores a maximized window to a smaller size', async function () {
		const area = await workArea();
		expectToFill(await VSBrowser.instance.maximize(), area);
		expect(await VSBrowser.instance.isMaximized()).to.be.true;

		const restored = await VSBrowser.instance.restore();
		expect(restored.width).to.be.below(area.width);
		expect(restored.height).to.be.below(area.height);
		expect(await VSBrowser.instance.getSize()).to.deep.equal(restored);
		expect(await VSBrowser.instance.isMaximized()).to.be.false;
	});

	it('maximizes a window and restores the size it had before', async function () {
		await VSBrowser.instance.setSize(800, 600);
		expect(await VSBrowser.instance.isMaximized()).to.be.false;

		expectToFill(await VSBrowser.instance.maximize(), await workArea());
		expect(await VSBrowser.instance.isMaximized()).to.be.true;
		// page objects keep working at the new size
		expect(await new ActivityBar().getViewControl('Explorer')).not.to.be.undefined;

		expect(await VSBrowser.instance.restore()).to.deep.equal({ width: 800, height: 600 });
		expect(await VSBrowser.instance.isMaximized()).to.be.false;
	});

	it('does nothing when the window is already in the requested state', async function () {
		await VSBrowser.instance.setSize(800, 600);
		expect(await VSBrowser.instance.restore()).to.deep.equal({ width: 800, height: 600 });
		const area = await workArea();
		await VSBrowser.instance.maximize();
		expectToFill(await VSBrowser.instance.maximize(), area);
	});
});
