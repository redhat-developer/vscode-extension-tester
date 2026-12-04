---
title: Running Tests on GitHub Actions
description: Run ExTester UI tests in a GitHub Actions workflow with the ExTester action - virtual display, cached downloads and failure artifacts in one step.
---

The [ExTester action](https://github.com/redhat-developer/vscode-extension-tester/tree/main/action) runs your UI tests in one workflow step on Linux, macOS and Windows runners. It:

- runs the tests under a virtual display (`xvfb-run`) on Linux
- caches the VS Code and ChromeDriver downloads in the test storage folder, keyed on the OS, architecture, release type and VS Code version
- runs `extest setup-and-run` with the inputs you give it
- uploads screenshots, [failure reports](/vscode-extension-tester/guides/failure-reports/), the ChromeDriver log and the VS Code logs as an artifact when the tests fail, are cancelled or time out

## Workflow

Install your dependencies and build your extension before the action; it uses the `vscode-extension-tester` installed in your project, which must be 8.31.0 or newer (the action relies on [`extest resolve`](/vscode-extension-tester/guides/test-setup/#print-the-resolved-setup)).

```yaml
name: UI tests

on: [push, pull_request]

jobs:
  ui-test:
    runs-on: ${{ matrix.os }}
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, macos-latest, windows-latest]
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-node@v7
        with:
          node-version: lts/*
          cache: npm
      - run: npm ci
      - run: npm run compile
      - uses: redhat-developer/vscode-extension-tester/action@main
        with:
          test-files: ./out/ui-test/*.test.js
          vscode-version: max
```

With an [`extester.config.json`](/vscode-extension-tester/guides/test-setup/) in the project, `test-files`, `vscode-version`, the release type and the storage folder can be left out: the action reads them from the config file.

`@main` follows the latest action; to pin it, use a commit SHA of the repository instead of `main`.

To test against the oldest and newest VS Code that your ExTester supports, add a `vscode: [min, max]` matrix dimension and pass `vscode-version: ${{ matrix.vscode }}`.

## Projects with their own test scripts

If your tests run through a `package.json` script, keep it and pass it as `run`:

```yaml
- uses: redhat-developer/vscode-extension-tester/action@main
  with:
    run: npm run ui-test
```

The action still adds the cache, the virtual display and the failure artifacts. It passes its settings to extest through environment variables:

- `CODE_VERSION`, the VS Code version. It overrides `--code_version` in the script.
- `CODE_TYPE`, the release type. extest uses it when the script passes no `--type` and the config sets no `type`.
- `TEST_RESOURCES`, the storage folder. extest uses it when the script passes no `--storage`. If your script does set `--storage`, give the action the same folder in `storage`.

## Inputs and outputs

The full list of inputs and outputs is in the [action's README](https://github.com/redhat-developer/vscode-extension-tester/tree/main/action#inputs). The ones used most:

- `test-files`, `vscode-version` (default: config, else `max`, or `latest` for insider) and `vscode-type`
- `run`, your own test command instead of `extest setup-and-run`
- `working-directory`, when the extension is not at the repository root
- `artifact-name`, when a matrix runs the same job and VS Code version more than once

## Without the action

The action wraps steps you can also write yourself:

```yaml
- name: Set TEST_RESOURCES path
  shell: bash
  run: echo "TEST_RESOURCES=${{ runner.temp }}/test-resources" >> "$GITHUB_ENV"
- name: UI tests (Linux)
  if: runner.os == 'Linux'
  run: xvfb-run --auto-servernum --server-args='-screen 0 1920x1080x24' npx extest setup-and-run './out/ui-test/*.test.js'
- name: UI tests (macOS, Windows)
  if: runner.os != 'Linux'
  run: npx extest setup-and-run './out/ui-test/*.test.js'
- name: Upload screenshots and failure reports
  if: failure()
  uses: actions/upload-artifact@v7
  with:
    name: ui-test-${{ runner.os }}
    path: |
      ${{ runner.temp }}/test-resources/screenshots/**
      ${{ runner.temp }}/test-resources/reports/**
```
