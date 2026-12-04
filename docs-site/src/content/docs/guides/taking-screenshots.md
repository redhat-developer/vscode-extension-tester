---
title: Taking Screenshots
---

It is possible to take screenshots when testing Visual Studio Code extensions.
Screenshot can be captured by calling:

```typescript
await VSBrowser.instance.takeScreenshot(basename: string)
```

Captured screenshots will be saved to `<test-storage>/screenshots/<run-timestamp>/`, where `<run-timestamp>` is a `YYYYMMDDTHHMMSS` stamp for the current run. The default test storage folder is `$TMPDIR/test-resources`; override it with the `TEST_RESOURCES` environment variable.
File name will be generated from given basename in the following format: `${basename}.png`.

To capture the UI at several window sizes, resize the window with [`VSBrowser.instance.setSize`](/vscode-extension-tester/guides/window-size/) before each screenshot. A screenshot holds the window contents in device pixels: on a display with a scale factor of 2 (Retina, HiDPI), an 800x600 window gives a 1600x1200 PNG.

## Mocha integration

Tester takes screenshots on all failed test cases, at the moment the test fails, before the `afterEach` hooks of its suites run, so that a hook that closes editors or dialogs does not hide what failed. A test that runs past its timeout is captured after those hooks. Screenshot name is
determined by calling `this.currentTest.fullTitle()` — characters that are invalid in file names (such as `/` or `:` in test titles) are stripped, a long title is cut to fit in a file name, and a second failure with the same title gets `-2`. An attempt that Mocha runs again because of `retries` takes no screenshot.

It also takes a screenshot when a hook fails, before Mocha goes on, named after the titles of the hook's suites and the hook, for example `Editor.before each hook open file for saves.png`. This works for every hook of your test files, with Mocha's own hook functions and nothing to import: `before`, `beforeEach`, `afterEach` and `after` with Mocha's default BDD interface, `suiteSetup`, `setup`, `teardown` and `suiteTeardown` with its TDD interface (`ui: "tdd"`), and the hooks of the other interfaces. A hook that skips its tests with `this.skip()` takes no screenshot.

Mocha waits for the screenshot, up to 10 seconds, even when that goes past the hook's timeout, and then reports the hook's own error. Two kinds of hook failures get no screenshot, because Mocha reports them while the hook's code is still running: a hook that runs past its timeout, and an error thrown later outside the hook, such as in a `setTimeout` callback of a hook that takes `done`.

ExTester 8.29.0 and older take a screenshot of a failed hook only for the hooks imported from `vscode-extension-tester`:

```typescript
// Supported hooks: before, beforeEach, after and afterEach
import { before } from "vscode-extension-tester";
```

These imports keep working and are no longer needed. They now also work with the TDD interface, where they register Mocha's `suiteSetup`, `setup`, `suiteTeardown` and `teardown`; in 8.29.0 and older they fail there with `ReferenceError: before is not defined`. Their callbacks have the types of Mocha's hook callbacks, so `this` is Mocha's context without a `this: Mocha.Context` annotation, and a callback can take Mocha's `done`. In 8.29.0 and older they accepted any `Function`. A callback typed as `Function`, or with a `this` type other than Mocha's context, no longer compiles: type it as `Mocha.Func` or `Mocha.AsyncFunc`, and add the properties you use on `this` to Mocha's `Context` interface:

```typescript
declare module "mocha" {
  interface Context {
    editor: TextEditor;
  }
}
```

ExTester also writes a machine-readable JSON report of each failed test and hook. See [Failure Reports](/vscode-extension-tester/guides/failure-reports/).
