---
title: Running Tests on GitHub Actions
description: Run ExTester UI tests in a GitHub Actions workflow with the ExTester action - virtual display, cached downloads and failure artifacts in one step.
---

The [ExTester action](https://github.com/redhat-developer/vscode-extension-tester/tree/main/action) runs your UI tests in one workflow step on Linux, macOS and Windows runners. It:

- runs the tests under a virtual display (`xvfb-run`) on Linux
- caches the VS Code and ChromeDriver downloads in the test storage folder, keyed on the OS, architecture, release type and VS Code version
- runs `extest setup-and-run` with the inputs you give it
- uploads screenshots, [failure reports](/vscode-extension-tester/guides/failure-reports/), the ChromeDriver log and the VS Code logs as an artifact when the tests fail

## Workflow

Install your dependencies and build your extension before the action; it uses the `vscode-extension-tester` installed in your project.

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

The action still adds the cache, the virtual display and the failure artifacts. It passes its VS Code version to extest as `CODE_VERSION`, which overrides `--code_version` in the script, and its storage folder as `TEST_RESOURCES`, which extest uses when the script sets no `--storage`. If your script does set `--storage`, give the action the same folder in `storage`.

## Inputs

| Input | Default | Description |
| --- | --- | --- |
| `run` | | Your own test command, such as `npm run ui-test`, instead of `extest setup-and-run`. |
| `test-files` | config `run.testFiles` | Test files or globs, separated by spaces or new lines. |
| `vscode-version` | config, else `max` | `max`, `min`, `latest` or a version such as `1.149.0`. |
| `vscode-type` | config, else `stable` | `stable` or `insider`. |
| `storage` | config, else `$TEST_RESOURCES`, else `<runner.temp>/test-resources` | Test resources folder. |
| `extensions-dir`, `code-settings`, `mocha-config`, `install-dependencies` | | The matching `extest setup-and-run` options. |
| `config` | `extester.config.json` | Path to the config file. |
| `args` | | More `extest setup-and-run` arguments. |
| `working-directory` | `.` | Folder of the extension under test. |
| `cache` | `true` | Cache the VS Code and ChromeDriver downloads. |
| `xvfb`, `xvfb-screen` | `true`, `1920x1080x24` | Virtual display on Linux. |
| `upload-artifacts`, `artifact-name`, `artifact-retention-days` | `true`, generated, repository default | Failure artifact. Set `artifact-name` when a matrix runs the same job and VS Code version more than once. |

The action sets the outputs `vscode-version` (with `min`, `max` and `latest` resolved), `storage`, `cache-hit` and `artifact-name`.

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
