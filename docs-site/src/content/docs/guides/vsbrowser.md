---
title: VSBrowser API
description: Reference of VSBrowser, the handle on the running VS Code instance - the WebDriver, waiting, opening resources, window size, screenshots and reports.
---

`VSBrowser` is the handle on the VS Code instance that ExTester starts for a test run. ExTester creates it before your tests run, so tests only read it through `VSBrowser.instance`:

```typescript
import { VSBrowser, WebDriver } from "vscode-extension-tester";

describe("My suite", function () {
  let browser: VSBrowser;
  let driver: WebDriver;

  before(function () {
    browser = VSBrowser.instance;
    driver = browser.driver;
  });
});
```

## Properties

| Member | Returns |
| --- | --- |
| `VSBrowser.instance` | the `VSBrowser` of the running test session |
| `driver` | the Selenium `WebDriver` connected to VS Code, for `driver.wait()`, `findElement()`, `actions()` and `executeScript()` |
| `version` | the version of the VS Code under test, such as `1.151.0`, to skip or adapt tests for a version |
| `isHiddenWindow` | whether VS Code runs with a [hidden window](/vscode-extension-tester/guides/hidden-window/), where dialogs never show, so dialog tests can skip themselves |

```typescript
import * as semver from "semver";

it("uses the new API", function () {
  if (semver.lt(VSBrowser.instance.version, "1.150.0")) {
    this.skip();
  }
  // ...
});
```

## Waiting for the workbench

`waitForWorkbench(timeout = 30_000, waitForFn?)` waits until the workbench is loaded and stays loaded, then runs `waitForFn`. Call it after anything that reloads the window. See [Waiting and Test Stability](/vscode-extension-tester/guides/waiting-and-stability/#waiting-for-the-workbench), which also covers the `WaitHelper` that waits for anything else.

## Opening files and folders

| Method | Does |
| --- | --- |
| `openResources(...paths, waitForFn?)` | opens files, folders or a `.code-workspace` in the running window, then waits for the workbench and runs `waitForFn` |
| `reloadWindow(waitForFn?)` | reloads the window ("Developer: Reload Window") and waits for it |
| `VSBrowser.resourceToLaunchArg(path)` | turns a path into the VS Code CLI argument that opens it (`--folder-uri=...` or `--file-uri=...`) |

See [Opening Files and Folders](/vscode-extension-tester/getting-started/opening-files-and-folders/).

## Window size

| Method | Does |
| --- | --- |
| `setSize(width, height, timeout?)` | resizes the window and waits for the layout; returns the size it got |
| `getSize()` | the current outer size of the window, as a `WindowSize` (`{ width, height }`) |
| `maximize(timeout?)` / `restore(timeout?)` | maximizes the window / gives it back its size from before |
| `isMaximized()` | whether the window fills the screen's work area |

Use these instead of Selenium's `driver.manage().window().setRect()`, which does not work against VS Code. See [Window Size](/vscode-extension-tester/guides/window-size/).

## Screenshots and reports

| Method | Returns |
| --- | --- |
| `takeScreenshot(name)` | saves a PNG of the window as `<name>.png` in the screenshots folder of the run |
| `getScreenshotsDir()` | the screenshots folder of the run, `<test-storage>/screenshots/<run-timestamp>` |
| `getReportsDir()` | the [failure reports](/vscode-extension-tester/guides/failure-reports/) folder of the run, `<test-storage>/reports/<run-timestamp>` |

```typescript
import * as path from "path";

it("renders the chart", async function () {
  await VSBrowser.instance.takeScreenshot("chart");
  const file = path.join(VSBrowser.instance.getScreenshotsDir(), "chart.png");
  // compare the file with a baseline, or attach it to your own report
});
```

See [Taking Screenshots](/vscode-extension-tester/guides/taking-screenshots/).

## Mocha hooks with screenshots

`vscodeBefore`, `vscodeBeforeEach`, `vscodeAfter` and `vscodeAfterEach` register Mocha's hooks of the same name. They come from the time when only these hooks saved a screenshot when they failed. `extest` now does that for every hook, so Mocha's own `before`, `beforeEach`, `after` and `afterEach` are enough; the `vscode*` hooks remain so that existing tests keep working.
