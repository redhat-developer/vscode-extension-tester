---
title: Window Size
description: Resize the VS Code window in UI tests with VSBrowser.setSize and getSize.
---

VS Code starts maximized in ExTester tests. To run tests at other window sizes, for example to check how your extension's views behave in a small window, resize the window with `VSBrowser.instance.setSize(width, height)`:

```typescript
import { expect } from "chai";
import { ActivityBar, VSBrowser, WindowSize } from "vscode-extension-tester";

describe("My view in a small window", function () {
  let original: WindowSize;

  before(async function () {
    original = await VSBrowser.instance.getSize();
    await VSBrowser.instance.setSize(800, 600);
  });

  after(async function () {
    await VSBrowser.instance.setSize(original.width, original.height);
  });

  it("still shows the Explorer", async function () {
    expect(await new ActivityBar().getViewControl("Explorer")).not.to.be.undefined;
  });
});
```

`setSize` resolves once VS Code has laid out the workbench at the new size, so page objects see the resized UI right away. It returns the size the window ended up with, and `getSize()` returns the current one. Both are the outer size of the window in CSS pixels. To start all tests at one size, call `setSize` in a root `before` hook or a [global setup](/vscode-extension-tester/guides/global-setup-and-teardown/).

Resizing works well with [screenshots](/vscode-extension-tester/guides/taking-screenshots/) when you want to keep a picture of the UI at each size:

```typescript
for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
  [800, 600],
]) {
  await VSBrowser.instance.setSize(width, height);
  await VSBrowser.instance.takeScreenshot(`my-view-${width}x${height}`);
}
```

## Maximize and restore

`VSBrowser.instance.maximize()` makes the window fill the screen's work area (the screen without the taskbar, Dock or menu bar), and `restore()` gives it back the size it had before. When VS Code started maximized, `restore()` uses VS Code's default window size, 1200x800, or 80% of the work area when that is smaller. `isMaximized()` tells whether the window fills the work area.

```typescript
await VSBrowser.instance.restore();
expect(await VSBrowser.instance.isMaximized()).to.be.false;
// ... test the view in the restored window
await VSBrowser.instance.maximize();
```

VS Code offers no way to use the OS maximize from a test, so `maximize()` moves and resizes the window to the work area: it looks like a maximized window, but the OS does not mark it as maximized. Both methods resolve once the workbench has been laid out at the new size and return the size the window ended up with.

## Things to know

- **Limits.** The window cannot get smaller than VS Code's minimum of 400x270, and the OS may keep it from getting larger than the screen. `setSize` then returns the size the window stopped at and prints a warning. Pick sizes that fit the screen of every machine the tests run on: GitHub's Windows runners have a 1024x768 screen, and on Linux CI the screen is the Xvfb one, 1280x1024 with `xvfb-run` unless you set it, for example `xvfb-run --server-args='-screen 0 1920x1080x24'`.
- **Zoom.** VS Code's zoom (`window.zoomLevel`) does not change the window size, only how much fits in it: zoomed out, `innerWidth` and the other sizes the page reports in CSS pixels are larger than the window.
- **Maximized window.** VS Code starts maximized (ExTester sets `window.newWindowDimensions` to `maximized`). `setSize` resizes a maximized window too. The window keeps its size when a folder opens or the window reloads, and with the experimental [hidden window](/vscode-extension-tester/guides/hidden-window/) ExTester applies it again after VS Code restarts. To go back, call `maximize()`, or `setSize` with the size `getSize()` returned before.
- **Webviews.** Like `reloadWindow`, `setSize` and `getSize` switch WebDriver back to the top document, so call them outside a `WebView` frame, or switch into the frame again afterwards.
- **Selenium's window API.** `driver.manage().window().setRect()`, `getRect()` and `maximize()` fail against VS Code with `unknown command: 'Browser.getWindowForTarget' wasn't found`: ChromeDriver needs that DevTools command and VS Code's Electron does not provide it. Use `setSize` and `getSize` instead.
