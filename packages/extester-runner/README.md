<h1 align="center">ExTester Runner</h1>

<p align="center">Run and manage <a href="https://www.npmjs.com/package/vscode-extension-tester">ExTester</a> UI tests for your VS Code extension without leaving VS Code.</p>

<p align="center">
  <img alt="ExTester tests in the VS Code Testing view" width="95%" src="https://github.com/redhat-developer/vscode-extension-tester/blob/main/packages/extester-runner/resources/workbench.png?raw=true">
</p>

## Quick start

1. Install the extension from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=redhat.extester-runner) or the [Open VSX Registry](https://open-vsx.org/extension/redhat/extester-runner).
2. Open the extension project that contains your ExTester UI tests.
3. Open the Command Palette, run **Welcome: Open Walkthrough...** and pick **Get started with ExTester Runner**. The walkthrough shows where your tests are, sets the test file pattern and the source and output folders (or the choice to run TypeScript sources), and covers `extester.config.json`, building before a run and reading the results.
4. Open the **Testing** view, find a test under **ExTester** and press its play button (▶️).

## Requirements

- A VS Code extension project with UI tests written in TypeScript using [vscode-extension-tester](https://www.npmjs.com/package/vscode-extension-tester).
- Node.js 22 or newer, as required by ExTester.
- VS Code 1.100 or newer. The experimental [`hiddenWindow`](#hidden-window-experimental) setting needs VS Code 1.147 or newer in the tests.
- To run the TypeScript sources without compiling them (`runSources`): vscode-extension-tester 8.29.0 or newer and [`tsx`](https://redhat-developer.github.io/vscode-extension-tester/guides/typescript-tests/) installed where ExTester runs (see [Running TypeScript sources](#running-typescript-sources)).

## Features

### Your UI tests in the Testing view

- ExTester Runner lists the files matched by your test glob in VS Code's **Testing** view, as folders, files, suites and tests, under **ExTester**. It reads Mocha's BDD interface (`describe` and `it`) and its TDD interface (`suite` and `test`).
- Run everything, a folder, a file, a suite or a single test from the Testing view, or from the gutter buttons next to each suite and test in the editor.
- Each test shows whether it passed, failed or was skipped. A failure shows the error with a diff of expected and actual values, a clickable stack trace and a thumbnail of ExTester's screenshot that opens the full image. **Test Results** shows the output of the run and of each test.
- The **Screenshots**, **Reports** and **Logs** views sit in the Testing sidebar, below the test tree. **Reports** holds ExTester's JSON report of each failed test and hook.

### Runs

- Tests marked with `.only` or `.skip` show it next to their name, and files that contain `.only` say so. Filter them with `@extesterRunner:only` or `@extesterRunner:skip`.
- Stop, rerun, run history and the run of the tests in the current file come from the Testing view. One run starts at a time.
- **Debug** any test, file or folder from the Testing view or the gutter (right-click the gutter button, or use its Debug Test action). Debug runs the same command in a JavaScript Debug Terminal, so breakpoints in your tests stop them, and turns off Mocha's timeouts so a paused test does not fail. A test that sets its own timeout with `this.timeout()` keeps it. The debug run ends by itself when the test command ends.
- Each run calls `extest setup-and-run` with the VS Code version, release type and extra arguments from your settings, or your own [`runCommand`](#custom-run-command).
- Build before each run with [`preRunTask`](#settings), and pass environment variables to the tests with [`env`](#settings).
- Run the compiled JavaScript tests from your output folder, or the TypeScript sources with [`runSources`](#running-typescript-sources).
- Keep working while the tests run: the experimental [`hiddenWindow`](#hidden-window-experimental) setting runs them in a VS Code window that is never shown or focused.

The result of each test is read from a small hook that ExTester Runner preloads into the `extest` process with `NODE_OPTIONS`. It only listens to Mocha's events and copies the output; it does not change how the tests run.

### Always up to date

- The test tree refreshes when test files are added, removed or changed, and when the runner settings or `extester.config.json` change.
- The **Screenshots**, **Reports** and **Logs** views refresh when files are created, deleted or modified during a run.
- Clear, delete or reveal screenshots, reports and logs from the view toolbars and context menus.

## Settings

All settings live under the `extesterRunner` namespace in your workspace settings. To share them with your team, put them in [`extester.config.json`](#project-configuration) instead.

**View**

| Setting          | Default                   | Description                                              |
| ---------------- | ------------------------- | -------------------------------------------------------- |
| `testFileGlob`   | `**/ui-test/**/*.test.ts` | Glob pattern that locates test files.                    |
| `excludeGlob`    | `**/node_modules/**`      | Glob pattern for paths to leave out of the search.       |
| `ignorePathPart` | —                         | Path segment hidden from folder labels in the test tree. |

**Command line**

| Setting                    | Default            | Description                                                                                                                                                  |
| -------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `runSources`               | `false`            | Run the TypeScript test sources without compiling them. `rootFolder` and `outputFolder` are then ignored.                                                    |
| `rootFolder`               | —                  | Root of your TypeScript test sources. When set, this segment is dropped when mapping a source file to its compiled output.                                   |
| `outputFolder`             | `out`              | Directory with the compiled JavaScript test files.                                                                                                           |
| `tempFolder`               | system temp folder | Directory ExTester uses for the downloaded VS Code, ChromeDriver and other test resources.                                                                   |
| `visualStudioCode.Version` | `max`              | VS Code version to test with: `max`, `min`, `latest` or an exact version such as `1.97.1`.                                                                   |
| `visualStudioCode.Type`    | `stable`           | `stable` or `insider`.                                                                                                                                       |
| `additionalArgs`           | `[]`               | Extra arguments passed to `extest setup-and-run`.                                                                                                            |
| `configFile`               | —                  | Path of the ExTester configuration file, relative to the workspace folder. Default: `extester.config.json` in the folder.                                    |
| `env`                      | `{}`               | Environment variables for test runs, such as `{ "TEST_USER": "tester" }`. Only their names are logged.                                                       |
| `runCommand`               | —                  | Command that runs the tests instead of `npx extest setup-and-run`, such as `npm run ui-test -- ${target}`. See [Custom run command](#custom-run-command).    |
| `preRunTask`               | —                  | VS Code task to run before each test run, such as `npm: compile`. The tests start only when it succeeds.                                                     |
| `hiddenWindow`             | `false`            | **Experimental.** Run the tests in a VS Code window that is never shown or focused. See [Hidden window](#hidden-window-experimental).                        |
| `virtualDisplay`           | `false`            | Linux only. Run the tests on a virtual display (Xvfb) instead of your screen. See [Running tests on a virtual display](#running-tests-on-a-virtual-display). |
| `virtualDisplayScreen`     | `1920x1080x24`     | Screen size of the virtual display.                                                                                                                          |

**Logs**

| Setting               | Default | Description                             |
| --------------------- | ------- | --------------------------------------- |
| `hideEmptyLogFolders` | `true`  | Hide log folders that contain no files. |

## Project configuration

ExTester Runner also reads `extester.config.json`, the configuration file of the `extest` CLI, from the workspace folder. Put the Runner settings in its `runner` section. The VS Code version, type and storage folder come from the `setup` and `run` sections, so they are defined once for both tools:

```json
{
  "setup": { "vscodeVersion": "max", "type": "stable" },
  "runner": {
    "testFileGlob": "src/ui-test/**/*.test.ts",
    "rootFolder": "src",
    "outputFolder": "out"
  }
}
```

Paths in the file are relative to the file. Values from the file beat your user settings, and workspace settings beat the file. If the file is in a subfolder, point `extesterRunner.configFile` to it. See the [ExTester Runner guide](https://redhat-developer.github.io/vscode-extension-tester/guides/extester-runner/#project-configuration).

## Custom run command

Set `runCommand` to run the tests with your own command instead of `npx extest setup-and-run`, for example an npm script that also prepares the environment, or `extest run-tests` with VS Code already set up:

```json
{ "runner": { "runCommand": "npm run ui-test -- ${target}" } }
```

`${target}` is replaced by the quoted path or glob of the tests to run: the file, a glob of the files in the folder, or a glob of all test files. Without `${target}`, the target is appended. The command runs in the workspace folder and gets `env` and, when one test runs, `MOCHA_GREP`. The VS Code version, type, temp folder, `additionalArgs` and `configFile` are not added to it: put the options it needs in the command.

The Testing view still shows the result of each test when the command keeps the environment variables for the Node.js process that runs Mocha, as npm scripts and shell scripts do. A command that drops them, such as `docker run` without `-e`, still runs the tests, but they show as skipped and the results are only in the output.

## Hidden window (experimental)

Turn on `extesterRunner.hiddenWindow` to run the tests in a VS Code window that is never shown or focused, so a run does not take over your screen. The Runner sets `EXTESTER_HIDDEN_WINDOW=true` for `npx extest setup-and-run` and for a custom `runCommand`; a value of `EXTESTER_HIDDEN_WINDOW` in `env` wins over the setting. To turn it on for the whole team, set `run.hiddenWindow` in `extester.config.json` instead.

It needs an ExTester release with hidden window support and VS Code 1.147 or newer. VS Code then runs in extension test mode: dialogs are not shown and UI state is not kept between runs. See [Running With a Hidden Window](https://redhat-developer.github.io/vscode-extension-tester/guides/hidden-window/).

## Running tests on a virtual display

Set `virtualDisplay` to run the tests on a virtual X display instead of your screen. The VS Code window under test then does not cover your editor or take the keyboard focus, so you can keep working while the tests run:

```json
{ "extesterRunner.virtualDisplay": true }
```

- Linux only. The Runner starts `Xvfb` on the first run, keeps it for the next runs and stops it when VS Code closes or the setting is turned off. Install it first, for example `sudo apt install xvfb` (Debian, Ubuntu) or `sudo dnf install xorg-x11-server-Xvfb` (Fedora). If it cannot start, the run reports why in the Testing view. VS Code installed as a Flatpak or Snap cannot see the host's Xvfb, so the Runner reports it as missing there.
- Like `xvfb-run`, the Runner gives Xvfb a random cookie and passes it to the tests through `XAUTHORITY`, so other users of the machine cannot connect to the display.
- `virtualDisplayScreen` sets the screen size (default `1920x1080x24`), which is also the largest size of the window and its screenshots.
- In a Wayland session (`WAYLAND_DISPLAY` set or `XDG_SESSION_TYPE=wayland`) the test command runs without `WAYLAND_DISPLAY`, so VS Code uses the X display. The command still runs in the shell VS Code runs tasks in.
- It works with `runCommand` too. Do not wrap that command in `xvfb-run` then.
- A `DISPLAY` in `env` wins over the virtual display: the Runner then starts no Xvfb and runs the tests on that display. Use it to watch a run on a display you can see, such as an Xephyr or VNC server, for example `{ "DISPLAY": ":1" }`.
- These are VS Code settings, not `runner` keys of `extester.config.json`: whether the window may appear is your choice, not the project's.
- On macOS and Windows there is no Xvfb, and the setting is ignored with a warning. Use the experimental `hiddenWindow` setting there instead. On Linux prefer `virtualDisplay`: it keeps VS Code in its normal mode, while a hidden window runs in extension test mode and can start slowly under X11.

## Running TypeScript sources

By default, a run maps the selected test from `rootFolder` to `outputFolder` (for example `src/ui-test/a.test.ts` to `out/ui-test/a.test.js`), so the tests have to be compiled first. ExTester 8.29.0 and later load TypeScript tests with `tsx`, so you can skip that step:

```json
{
  "extesterRunner.testFileGlob": "packages/ui-tests/src/**/*.test.ts",
  "extesterRunner.runSources": true
}
```

With `runSources` enabled, running a file passes the `.ts` file to `extest setup-and-run`, running a folder the matching files in the folder (`<folder>/*.test.ts`) and running all tests the matching files below the folder that contains all tests (`<folder>/**/*.test.ts`).

ExTester resolves `tsx` from its working directory, and the runner starts `extest` in the workspace folder of the tests. In a monorepo, install `tsx` in the repository root or let your package manager hoist it there. If `tsx` is missing, ExTester reports it with install instructions before it downloads VS Code. See the [TypeScript tests guide](https://redhat-developer.github.io/vscode-extension-tester/guides/typescript-tests/).

## Logging

The **ExTester Runner** output channel records test execution status, file discovery, debug messages and errors.

## Documentation

- [ExTester Runner guide](https://redhat-developer.github.io/vscode-extension-tester/guides/extester-runner/)
- [ExTester documentation](https://redhat-developer.github.io/vscode-extension-tester/) — how to write and configure the tests the runner executes

## Feedback

- Bugs and feature requests: [open an issue](https://github.com/redhat-developer/vscode-extension-tester/issues/new/choose)
- Questions: [GitHub Discussions](https://github.com/redhat-developer/vscode-extension-tester/discussions)
- Source code and change history: [packages/extester-runner](https://github.com/redhat-developer/vscode-extension-tester/tree/main/packages/extester-runner)

## License

[Apache License 2.0](https://github.com/redhat-developer/vscode-extension-tester/blob/main/LICENSE)
