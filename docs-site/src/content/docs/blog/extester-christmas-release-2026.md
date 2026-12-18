---
title: 'Unwrapping December: the ExTester Christmas release'
date: 2026-12-19
authors: djelinek
tags: [release, page-objects, github-actions, installed-editors]
excerpt: Three ExTester releases in one December. A GitHub Action, tests in an installed editor, window resizing, JSON failure reports for CI and AI agents, Quick Fix menus and a pile of fixes, wrapped up in ExTester 8.33.
---

**TL;DR:** ExTester 8.33 is our last release of 2026, and it closes out a busy December. Since [8.30 and ExTester Runner 1.0](/vscode-extension-tester/blog/extester-8-30-and-extester-runner-1-0/) you got a [GitHub Action](/vscode-extension-tester/guides/github-actions/) for running UI tests in one step, [tests in an installed editor](/vscode-extension-tester/guides/installed-editors/), [window resizing](/vscode-extension-tester/guides/window-size/), [JSON failure reports](/vscode-extension-tester/guides/failure-reports/) that CI tools and AI agents can read, page objects for Quick Fix menus and editor tab tooltips, and a long list of reliability fixes. Upgrade with `npm i -D vscode-extension-tester@8.33`.

December brought three releases: 8.31 on December 5, 8.32 on December 10 and now 8.33, plus ExTester Runner 1.1. Here are the presents, grouped by what they help you do rather than by version.

## Run UI tests in CI with one step

UI tests on GitHub Actions used to need a handful of steps: a virtual display on Linux, a cache for the VS Code download, and an artifact upload so you can see what went wrong. The new [ExTester action](https://github.com/redhat-developer/vscode-extension-tester/tree/main/action) does all of that in one:

```yaml
- run: npm ci
- run: npm run compile
- uses: redhat-developer/vscode-extension-tester/action@main
  with:
    test-files: ./out/ui-test/*.test.js
    vscode-version: max
```

It runs on Linux, macOS and Windows runners, caches VS Code and ChromeDriver, and uploads screenshots, failure reports and logs when tests fail. Already have an `npm run ui-test` script? Pass it as `run:` and keep it. With an `extester.config.json`, most inputs can be left out. The [GitHub Actions guide](/vscode-extension-tester/guides/github-actions/) has the details.

The action is built on a new command you can use in your own scripts too: `extest resolve` prints the VS Code version, folders and settings a run would use, as JSON, without downloading anything.

## Failures that explain themselves

When a test fails in CI, someone usually has to dig through a console log and a screenshot to find out why. Since 8.31, ExTester writes a [JSON report](/vscode-extension-tester/guides/failure-reports/) for each failed test and hook, next to its screenshot. It holds the error with expected and actual values, the page object method that failed, the locator that could not be found, a trimmed snippet of the DOM around the failure and the environment it ran in. A `failures.json` per run lists them all.

That's enough for a CI bot, or an AI coding agent, to diagnose a failure without anyone copying logs by hand. Reports are always on; there is nothing to configure. In ExTester Runner 1.1, they show up in a new **Reports** view in the Testing sidebar, next to Screenshots and Logs.

## Test in the editor you already have

ExTester downloads VS Code for each run by default. Since 8.32 you can point it at an installed one instead, and ExTester downloads only the matching ChromeDriver:

```shell
# the VS Code in its default install location
npx extest setup-and-run './out/ui-test/*.test.js' --editor vscode

# any installation, including editors built on VS Code
npx extest setup-and-run './out/ui-test/*.test.js' --code_path /opt/my-editor --code_base_version 1.150.0
```

ExTester reads the VS Code version the editor is built on from its `product.json` and picks locators to match. `--code_base_version` covers editors that don't record it. Your own settings and extensions stay untouched: test runs still use their own storage folder. See [Testing in an Installed Editor](/vscode-extension-tester/guides/installed-editors/).

## Check your UI at any window size

Does your view still work in a small window? `VSBrowser.setSize` resizes VS Code and waits until the workbench has been laid out again, and `maximize()` and `restore()` do what they say:

```typescript
const original = await VSBrowser.instance.getSize();
await VSBrowser.instance.setSize(800, 600);
// ... test your view in a small window
await VSBrowser.instance.setSize(original.width, original.height);
```

Selenium's own window API fails against VS Code's Electron, so this is the way to do it. The [Window Size guide](/vscode-extension-tester/guides/window-size/) covers the OS differences. And when the window gets narrow, `TitleBar` now finds menus that VS Code moved into the **More (...)** menu.

## New page objects

Thanks to [Hayden Barefoot](https://github.com/haydenbarefoot), the Christmas release brings three additions for editor and quick pick tests:

- **[CodeActionMenu](/vscode-extension-tester/objects/editor/code-action-menu/):** open Quick Fix with `TextEditor.openQuickFix()`, find an action by its title, even in a long list, and apply it.

  ```typescript
  const menu = await new TextEditor().openQuickFix();
  try {
    const fix = await menu.getItem('Add missing import');
    await fix?.select();
  } finally {
    await menu.close();
  }
  ```

- **`EditorTab.getTooltip()`** reads a tab's tooltip, which usually holds the full file path, without selecting the tab.
- **`QuickPickItem.getDetail()`** returns the second line of a quick pick item.

## Fewer flaky tests

A lot of December went into tests that should have passed but didn't:

- **Tree items:** `findChildItem` waits for children that a slow tree data provider is still loading, instead of reporting a visible item as missing.
- **Webviews:** with `retainContextWhenHidden`, ExTester switches to the webview you can see, not a hidden one, and a webview view in the side bar no longer fails with a stale element error.
- **Terminal:** `executeCommand` types into the visible terminal, also with several terminals open, and with a timeout it waits for the command to actually finish, using VS Code's shell integration.
- **Keyboard:** modifier keys are released after keyboard shortcuts, so a Ctrl doesn't leak into the next test.
- **Settings:** `Workbench.openSettings()` waits for the Settings tab to be ready.
- **Test order:** the test files of a glob pattern load in alphabetical order on every OS.
- **Setup:** `.mocharc.ts`, `.cjs`, `.mjs` and `.jsonc` config files work; the `EXTENSIONS_FOLDER` environment variable is honoured; an inherited `VSCODE_PORTABLE` no longer moves VS Code off its test data; each macOS run gets its own VS Code link, so cleanup no longer fails with `EPERM`; and Linux on ARM gets a ChromeDriver that runs.
- **Coverage:** `--coverage` maps webpack-bundled extensions back to their sources, so the report shows your files, not `dist/extension.js`.

## Upgrading

ExTester 8.33 supports VS Code 1.149.1 to 1.151.0. Two changes from this month may need a look:

- **`TerminalView.executeCommand(command)` without a timeout no longer waits.** It sends the command and returns, so it works for servers and watchers that never exit. To wait for a command to finish, pass a timeout, such as `executeCommand('npm install', 60000)`, or `0` for no limit.
- **Custom window controls by default.** ExTester now sets `"window.controlsStyle": "custom"`, so on Windows and Linux the title bar draws VS Code's own minimize, maximize and close buttons. That's what makes resizing work. If your settings switch it back to `native`, a maximized window keeps its size.

## Try it

```shell
npm i -D vscode-extension-tester@8.33
```

- Docs: [redhat-developer.github.io/vscode-extension-tester](/vscode-extension-tester/), now also as [llms.txt](/vscode-extension-tester/llms.txt) for your AI assistant
- ExTester Runner: [Marketplace](https://marketplace.visualstudio.com/items?itemName=redhat.extester-runner) · [Open VSX](https://open-vsx.org/extension/redhat/extester-runner)
- Example project: https://github.com/redhat-developer/vscode-extension-tester-example
- Issues and ideas: https://github.com/redhat-developer/vscode-extension-tester/issues

Thank you to everyone who reported issues, sent pull requests and reviewed them this year, and a special thanks to Hayden for the new page objects. Happy holidays, and see you in 2027! 🎄
