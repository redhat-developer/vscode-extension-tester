# ExTester GitHub Action

Run [ExTester](https://github.com/redhat-developer/vscode-extension-tester) UI tests for a VS Code extension in one workflow step. The action:

- runs the tests under a virtual display (`xvfb-run`) on Linux, so the same step works on `ubuntu-latest`, `macos-latest` and `windows-latest`
- caches the VS Code and ChromeDriver downloads, keyed on the OS, architecture, release type and VS Code version, and saves the cache before the tests run, so a failing run still fills it
- runs `extest setup-and-run` with the inputs you give it
- when the tests fail, are cancelled or time out, uploads screenshots, [failure reports](https://redhat-developer.github.io/vscode-extension-tester/guides/failure-reports/), the ChromeDriver log and the VS Code logs as an artifact

## Usage

Install your dependencies and build your extension first; the action uses the `vscode-extension-tester` installed in your project, which must be 8.31.0 or newer.

```yaml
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

With an `extester.config.json` in the project, the step can be just `uses: redhat-developer/vscode-extension-tester/action@main`: test files, VS Code version, release type and storage folder are read from the config file.

`@main` follows the latest action. To pin it, use a commit SHA of this repository instead, for example `redhat-developer/vscode-extension-tester/action@<sha>`, and let Dependabot's `github-actions` ecosystem keep it current.

### Projects with their own test scripts

When a project sets up and runs its tests through its own `package.json` script, keep the script and pass it as `run`:

```yaml
- uses: redhat-developer/vscode-extension-tester/action@main
  with:
    run: npm run ui-test
    vscode-version: min
```

The action still resolves the VS Code version, restores or downloads VS Code and ChromeDriver, runs the command under the virtual display on Linux and uploads the artifacts on failure. It hands the storage folder and VS Code version to every `extest` call in the command through environment variables:

- `CODE_VERSION`, set to the action's `vscode-version` (default `max`). It overrides any `--code_version` in the script, so set `vscode-version` to the version you want to test.
- `CODE_TYPE`, set to the action's `vscode-type`. extest uses it when the script passes no `--type` and extester.config.json sets no `type`.
- `TEST_RESOURCES`, set to the action's storage folder. extest uses it when the script passes no `--storage` and extester.config.json sets no `storage`. If the script has its own `--storage`, set the action's `storage` input to the same folder, or the cache and artifacts look in the wrong place.

The command runs in `bash` on every OS. `test-files`, `extensions-dir`, `code-settings`, `mocha-config`, `install-dependencies` and `args` only apply to the built-in `extest setup-and-run` and are ignored with `run`. `config` still decides the VS Code version, release type and storage folder the action caches and exports, so pass the same file to your command with `--config`.

### Testing against several VS Code versions

```yaml
strategy:
  matrix:
    os: [ubuntu-latest, macos-latest, windows-latest]
    vscode: [min, max]
steps:
  # ...
  - uses: redhat-developer/vscode-extension-tester/action@main
    with:
      vscode-version: ${{ matrix.vscode }}
```

## Inputs

| Input                     | Default                                                             | Description                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run`                     |                                                                     | Your own command instead of `extest setup-and-run`, such as `npm run ui-test`. See [Projects with their own test scripts](#projects-with-their-own-test-scripts). |
| `test-files`              | config `run.testFiles`                                              | Test files or globs, one per line or separated by spaces. The globs are expanded by ExTester, not the shell.                                                      |
| `vscode-version`          | config, else `max` (insider: `latest`)                              | `max`, `min`, `latest` or a version such as `1.148.0`. `min`/`max` are the oldest/newest VS Code your installed ExTester supports.                                |
| `vscode-type`             | config, else `stable`                                               | `stable` or `insider`.                                                                                                                                            |
| `storage`                 | config, else `$TEST_RESOURCES`, else `<runner.temp>/test-resources` | Folder for VS Code, ChromeDriver, screenshots and reports. Keep it outside the extension folder so it is not packaged into the VSIX.                              |
| `extensions-dir`          |                                                                     | `--extensions_dir`                                                                                                                                                |
| `code-settings`           |                                                                     | `--code_settings`, a settings.json for the test instance                                                                                                          |
| `mocha-config`            |                                                                     | `--mocha_config`                                                                                                                                                  |
| `install-dependencies`    | `false`                                                             | `--install_dependencies`                                                                                                                                          |
| `config`                  | `extester.config.json`                                              | Path to the ExTester config file.                                                                                                                                 |
| `args`                    |                                                                     | More `extest setup-and-run` arguments, for example `--log_level Debug`.                                                                                           |
| `working-directory`       | `.`                                                                 | Folder of the extension under test.                                                                                                                               |
| `cache`                   | `true`                                                              | Cache the VS Code and ChromeDriver downloads.                                                                                                                     |
| `xvfb`                    | `true`                                                              | On Linux, run under `xvfb-run` when `DISPLAY` is not set. xvfb is installed with apt when it is missing.                                                          |
| `xvfb-screen`             | `1920x1080x24`                                                      | Virtual screen geometry.                                                                                                                                          |
| `upload-artifacts`        | `true`                                                              | Upload screenshots, failure reports and logs when the tests fail, are cancelled or time out.                                                                      |
| `artifact-name`           | built from job, OS, arch and VS Code version                        | Set it when a matrix runs the same job and VS Code version more than once (for example several Node versions), since artifact names must be unique in a run.      |
| `artifact-retention-days` | repository default                                                  | Days to keep the failure artifact.                                                                                                                                |

## Outputs

| Output           | Description                                                                     |
| ---------------- | ------------------------------------------------------------------------------- |
| `vscode-version` | The VS Code version the tests ran against (`max`, `min` and `latest` resolved). |
| `storage`        | The test resources folder.                                                      |
| `cache-hit`      | `true` when VS Code and ChromeDriver came from the cache.                       |
| `artifact-name`  | Name of the failure artifact, set even when nothing was uploaded.               |

## Notes

- The `CODE_VERSION` and `CODE_TYPE` environment variables work as they do for `extest`: `CODE_VERSION` overrides the VS Code version, and `CODE_TYPE` is the release type when neither the input nor the config sets one.
- Insider builds change daily under one version number, so their cache entry is refreshed every day.
- The action needs `vscode-extension-tester` 8.31.0 or newer installed in `working-directory`. It first runs that package's `extest resolve` (`node <package>/out/cli.js resolve`) to learn which VS Code version, release type and folders the run will use, so it follows the same options, environment variables and config file as `extest` itself. The downloads and tests then run with `npx --no-install extest`.
- With no `vscode-version` anywhere, stable defaults to `max` and insider to `latest` (`min` and `max` are stable version numbers).

## License

Apache-2.0
