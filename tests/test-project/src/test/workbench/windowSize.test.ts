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

describe('VSBrowser.setSize', function () {
	this.timeout(60000);
	let original: WindowSize;

	before(async function () {
		original = await VSBrowser.instance.getSize();
	});

	after(async function () {
		await VSBrowser.instance.setSize(original.width, original.height);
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

	before(async function () {
		original = await VSBrowser.instance.getSize();
	});

	after(async function () {
		await VSBrowser.instance.setSize(original.width, original.height);
	});

	it('restores a maximized window to a smaller size', async function () {
		const area = await workArea();
		expect(await VSBrowser.instance.maximize()).to.deep.equal(area);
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

		expect(await VSBrowser.instance.maximize()).to.deep.equal(await workArea());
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
		expect(await VSBrowser.instance.maximize()).to.deep.equal(area);
	});
});
