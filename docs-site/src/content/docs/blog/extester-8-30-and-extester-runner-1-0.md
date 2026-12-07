---
title: 'Your UI tests, now in the Testing view: ExTester 8.30 and ExTester Runner 1.0'
date: 2026-11-28
authors: djelinek
tags: [release, extester-runner, hidden-window]
excerpt: ExTester Runner 1.0 puts your ExTester UI tests into VS Code's native Testing view, and ExTester 8.30 can run them in a hidden window so they no longer take over your screen.
---

**TL;DR:** ExTester Runner 1.0 puts your ExTester UI tests into VS Code's native Testing view, with per-test results, failure screenshots and one-click debugging. ExTester 8.30 can run those tests in a hidden VS Code window, so they no longer take over your screen, and it is noticeably more reliable. Upgrade with `npm i -D vscode-extension-tester@8.30` and install [ExTester Runner](https://marketplace.visualstudio.com/items?itemName=redhat.extester-runner) from the Marketplace or [Open VSX](https://open-vsx.org/extension/redhat/extester-runner).

Most VS Code extensions are tested through the API: run a command, check what comes back. That catches a lot, but it can't tell you whether your tree view renders, your webview button works or your quick pick shows the right items. That's what [ExTester](https://github.com/redhat-developer/vscode-extension-tester) is for. It drives a real VS Code window with Selenium WebDriver and gives you typed page objects for the workbench: side bar, editors, notifications, quick picks, webviews and more.

UI tests have always had two pain points: they're awkward to run and debug from the editor, and while they run, your machine is theirs. This release goes after both.

## ExTester Runner 1.0: UI tests are first-class in the Testing view

ExTester Runner used to have its own "UI Tests" view. In 1.0 it is gone, replaced by VS Code's built-in **Testing** view, the same place you already run unit tests.

![ExTester tests in the VS Code Testing view](https://github.com/redhat-developer/vscode-extension-tester/blob/main/packages/extester-runner/resources/workbench.png?raw=true)

What you get:

- **Run anything:** everything, a folder, a file, a suite or a single test, from the Testing view or the gutter buttons next to `describe`/`it` (and `suite`/`test` if you use Mocha's TDD interface).
- **Real per-test results:** pass, fail or skip for every test. A failure shows the error with an expected/actual diff, a clickable stack trace and a thumbnail of ExTester's screenshot that opens the full image.
- **Debug in one click:** Debug runs the same command in a JavaScript Debug Terminal, so breakpoints in your tests stop, and Mocha's timeouts are switched off so a paused test doesn't fail.
- **`.only` and `.skip` at a glance:** marked tests are labelled, and you can filter with `@extesterRunner:only` or `@extesterRunner:skip`.
- **Fits your project:** build before every run with `preRunTask` (for example `npm: compile`), pass `env` variables, run TypeScript sources directly with `runSources`, or bring your own `runCommand` such as `npm run ui-test -- ${target}`. Team-wide settings can live in `extester.config.json`.
- **Screenshots and Logs views** sit right below the test tree in the Testing sidebar.

New to it? Open the Command Palette, run **Welcome: Open Walkthrough...** and pick **Get started with ExTester Runner**.

> **Upgrading from 0.x:** the UI Tests view, its activity bar icon, the CodeLens and the `extester-runner.run*` commands are removed. Use the Testing view and its commands (such as `testing.runAll`) instead.

## Keep working while your tests run

A local UI test run used to pop a VS Code window on top of your work and grab keyboard focus. Two new options fix that.

**Hidden window (experimental, VS Code 1.147+).** VS Code 1.147 added a `--hidden-window` flag. ExTester 8.30 uses it to start the test instance with a window that is never shown or focused, while Selenium still clicks, types and takes screenshots as usual.

```shell
npx extest setup-and-run './out/ui-test/*.test.js' --hidden_window
```

Or set `"run": { "hiddenWindow": true }` in `extester.config.json`, `EXTESTER_HIDDEN_WINDOW=true` in the environment, or `extesterRunner.hiddenWindow` in the Runner. It's experimental because it relies on VS Code's extension test mode, which changes a few workbench behaviours. The [hidden window guide](/vscode-extension-tester/guides/hidden-window/) lists them. If your tests reload the window, use the new `VSBrowser.reloadWindow()`, which also works with a hidden window.

**Virtual display on Linux.** In the Runner, turn on `extesterRunner.virtualDisplay` and your tests run on their own Xvfb display, started and reused for you, including under Wayland. Set `virtualDisplayScreen` if you need a different resolution.

## More reliable tests, easier failures

UI tests are only useful if you trust them. A big part of this cycle went into making ExTester's own test suite pass on every OS, every time, and those fixes landed in the page objects you use:

- Status bar, editor, input box, notifications, settings editor, SCM and view toolbars now wait for late UI updates and recover from re-rendered elements instead of failing with stale element errors.
- **Screenshots for failed hooks:** when a `before`, `beforeEach`, `after` or `afterEach` hook fails, you get a screenshot, not only for failed tests. Mocha's TDD interface is supported too.
- **Global setup and teardown:** ExTester now starts the workbench before your Mocha `globalSetup` fixtures and shuts it down after `globalTeardown`, so you can prepare shared state with the workbench available. See the [guide](/vscode-extension-tester/guides/global-setup-and-teardown/).
- **Clearer launch failures:** if VS Code exits during launch, or the user data directory is already in use, ExTester tells you why. `openResources` now also works on Linux machines without a usable Chromium sandbox.

## ExTester or @vscode/test-cli?

A question we hear a lot. The short answer: both. `@vscode/test-cli` runs tests inside the extension host against the API. It is fast and should hold most of your tests. ExTester drives the real UI for the flows your users actually click through, and checks that the packaged VSIX installs and activates. The new [comparison guide](/vscode-extension-tester/getting-started/extester-and-vscode-test-cli/) has a side-by-side table.

## Upgrading

ExTester 8.30 has a few breaking changes:

- The `mocha` peer dependency is now `>=8.2.0` (the first version with global fixtures).
- Callbacks passed to ExTester's `before`/`beforeEach`/`after`/`afterEach` must be Mocha hook callbacks. If you typed them as `Function`, use `Mocha.Func` or `Mocha.AsyncFunc`.
- On Windows, `TextEditor.getFilePath()` returns an upper-case drive letter, so it matches paths built with `path.join` or `__dirname`.

## Try it

```shell
npm i -D vscode-extension-tester@8.30
```

- Docs: [redhat-developer.github.io/vscode-extension-tester](/vscode-extension-tester/)
- Example project: https://github.com/redhat-developer/vscode-extension-tester-example
- ExTester Runner: [Marketplace](https://marketplace.visualstudio.com/items?itemName=redhat.extester-runner) · [Open VSX](https://open-vsx.org/extension/redhat/extester-runner)
- Issues and ideas: https://github.com/redhat-developer/vscode-extension-tester/issues

Thanks to everyone who reported issues, reviewed pull requests and tried the pre-releases. If ExTester helps you, a GitHub star and a note about how you use it go a long way.
