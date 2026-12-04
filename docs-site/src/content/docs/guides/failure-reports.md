---
title: Failure Reports
description: The machine-readable JSON report ExTester writes for each failed test and hook, for CI tooling and AI agents.
---

For each failed test and failed hook, ExTester writes a machine-readable JSON report of the failure. CI tooling and AI agents can diagnose a failure from the report alone, without someone copying the console log and screenshots by hand. Reports are always written; there is nothing to turn on.

## Where reports are written

Reports are saved to `<test-storage>/reports/<run-timestamp>/`, next to the `screenshots` folder of the same run. The default test storage folder is `$TMPDIR/test-resources`; override it with the `TEST_RESOURCES` environment variable. A report has the name of the failure's [screenshot](/vscode-extension-tester/guides/taking-screenshots/), such as `Editor saves file.json` for `Editor saves file.png`. A long title is cut to fit in a file name, and when two failures have the same title, the second screenshot and report get `-2`, and so on.

When a run has failures, ExTester also writes `failures.json` to the same folder, listing each failure with its title, file, error message, report and screenshot, and prints its path after the run:

```text
INFO: Screenshots of failures can be found in: /tmp/test-resources/screenshots/20261204T104445

INFO: Machine-readable reports of failures are listed in: /tmp/test-resources/reports/20261204T104445/failures.json
```

## What a report holds

- `type` (`test`, `hook`, `globalSetup` or `globalTeardown`), `title`, `titlePath`, `fullTitle` and `file` of the test or hook, and for a hook its name in `hook` (for example `"before each" hook: open file`) and the test it ran for in `hookTest`
- `error`: `name`, `message` and `stack`, and the `expected` and `actual` values of an assertion
- `pageObject`: the innermost page object method in the stack of the error, or of the errors in its `cause`, such as `EditorView.openEditor`, and its file, line and column. Selenium creates the error of a wait that timed out (`Waiting for element to be located By(...)`) in a timer, so its stack does not lead back to the page object that waited, and `pageObject` is then left out unless the page object wrapped that error.
- `locator`: the locator of the element that could not be found, when Selenium's error names one, such as `{ "using": "css selector", "value": ".tab" }`
- `screenshot`: the path of the screenshot
- `dom`: the outer HTML of the area the test was working in, without styles, scripts, SVG content and inline `style` attributes, cut at 20,000 characters. An element that its inline style hid (`display: none` or `visibility: hidden`) gets a `data-hidden` attribute. The area is an open overlay (dialog, quick pick, context menu, hover or suggestions) when there is one, otherwise the editor group, view or workbench part around the focused element, otherwise the whole workbench. Context menus live in a shadow root: `root` then starts with `shadow-root >`, and the content of a shadow root inside the area is kept in a `<template shadowrootmode="open">`. Inside a webview the driver is switched to, it is the webview's document, and `inFrame` is `true`.
- `environment`: the VS Code version and type, the ExTester version, the platform and architecture, and the versions of Node.js and Chromium

## When a failure is captured

The screenshot and the DOM snippet are taken inside the failed test or hook, at the moment it fails, before Mocha runs any `afterEach` hook that could close editors or dialogs. A test that runs past its timeout is captured after the `afterEach` hooks of its suites instead, because Mocha reports a timeout while the test is still running. A capture may take up to 10 seconds; after that it is given up, and the report has no `dom` (and no `screenshot` when the screenshot itself was not taken in time). An attempt that Mocha runs again because of `retries` gets no screenshot and no report: only the last attempt counts.

A failed hook that gets no screenshot, such as a hook that runs past its timeout, still gets a report, without `screenshot` and `dom`. With Mocha's `failHookAffectedTests` option, each test that a failed hook skipped is reported as failed too, and gets a report of its own without `screenshot` and `dom`. A failure of the global setup (VS Code does not start) or of the global teardown gets a report with `type` `globalSetup` or `globalTeardown`. `failures.json` lists every failure, also one whose report could not be written; its `report` is then left out.

## Types

 The fields of a report are described by the `FailureReport` and `FailureSummary` types exported from `vscode-extension-tester`; `schemaVersion` changes when a field changes its meaning or is removed.

## Example

```json
{
  "schemaVersion": 1,
  "type": "test",
  "title": "opens the file",
  "titlePath": ["Editor", "opens the file"],
  "fullTitle": "Editor opens the file",
  "file": "/project/out/ui-test/editor.test.js",
  "time": "2026-12-04T10:44:51.120Z",
  "error": {
    "name": "NoSuchElementError",
    "message": "no such element: Unable to locate element: {\"method\":\"css selector\",\"selector\":\".tab[data-resource-name=\\\"a.ts\\\"]\"}",
    "stack": "NoSuchElementError: no such element: ...\n    at async EditorView.openEditor (.../page-objects/out/components/editor/EditorView.js:62:9)\n    ..."
  },
  "pageObject": {
    "method": "EditorView.openEditor",
    "location": "/project/node_modules/@redhat-developer/page-objects/out/components/editor/EditorView.js:62:9"
  },
  "locator": { "using": "css selector", "value": ".tab[data-resource-name=\"a.ts\"]" },
  "screenshot": "/tmp/test-resources/screenshots/20261204T104445/Editor opens the file.png",
  "dom": {
    "root": "div.editor-group-container.active",
    "inFrame": false,
    "html": "<div class=\"editor-group-container active\">...</div>",
    "truncated": false
  },
  "environment": {
    "vscodeVersion": "1.107.0",
    "vscodeType": "stable",
    "extesterVersion": "8.30.0",
    "platform": "darwin",
    "arch": "arm64",
    "nodeVersion": "v22.21.0",
    "chromiumVersion": "142.0.7444.175"
  }
}
```

## In CI

Upload the reports folder with the screenshots when a run fails, for example with GitHub Actions:

```yaml
- uses: actions/upload-artifact@v7
  if: failure()
  with:
    name: ui-test-failures
    path: |
      ${{ runner.temp }}/test-resources/screenshots/**/*.png
      ${{ runner.temp }}/test-resources/reports/**/*.json
```

The [ExTester Runner](/vscode-extension-tester/guides/extester-runner/) lists the reports of each run in its **Reports** view.
