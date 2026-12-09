---
title: Testing in an Installed Editor
sidebar:
  badge:
    text: New
    variant: tip
---

ExTester downloads VS Code for each test run by default. You can point it at an editor that is already installed instead: a VS Code you have, or an editor built on VS Code. ExTester then uses that editor and downloads only ChromeDriver.

## Pick the editor

Use one of these options. They work with every command that sets up or runs tests: `get-vscode`, `get-chromedriver`, `install-vsix`, `install-from-marketplace`, `setup-tests`, `run-tests`, `setup-and-run` and `resolve`.

- `--code_path <path>`: where the editor is installed. On macOS this is the `.app` bundle. On Linux and Windows it is the folder with the executable. A path inside the installation also works, such as the executable or the `bin/<name>` launcher that `/usr/bin/<name>` links to.
- `--editor <id>`: find the editor in its default install location. `vscode` is the only id for now; more editors will follow.

```shell
# the VS Code in /Applications, /usr/share/code or %LOCALAPPDATA%\Programs\Microsoft VS Code
npx extest setup-and-run './out/ui-test/*.test.js' --editor vscode

# any installation
npx extest setup-and-run './out/ui-test/*.test.js' --code_path '/Applications/Visual Studio Code.app'
```

You can also use the `codePath` and `editor` fields in the `setup` and `run` sections of [extester.config.json](/vscode-extension-tester/guides/test-setup/#config-file-reference), or the `EXTESTER_CODE_PATH` and `EXTESTER_EDITOR` environment variables. The CLI wins over the config, and the config wins over the environment. Path and editor go together: the first of these that names either one decides both, so `--editor vscode` searches the default locations even when the config or the environment sets a path.

Set both in one place to describe the installation at a path with a given profile, for example `--code_path ./my-build --editor vscode`. Every command reads both config sections, its own first, so `setup-tests` and `run-tests` always agree on the editor.

To see which editor a run would use, run `extest resolve`. It shows the editor under `editor`:

```json
{
  "vscodeVersion": "1.149.0",
  "codeFolder": "/Applications/Visual Studio Code.app",
  "editor": {
    "profileId": "vscode",
    "displayName": "Visual Studio Code",
    "executablePath": "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
    "editorVersion": "1.149.0",
    "baseVersion": "1.149.0",
    "quality": "stable",
    "gallery": "Visual Studio Marketplace"
  }
}
```

The real output also includes the editor's `root`, `cliPath` and `product` fields.

## What changes

- **Only ChromeDriver is downloaded.** ExTester reads the Chromium version from the editor's binary and downloads the ChromeDriver that matches it.
- **The installed version is the version that is tested.** ExTester picks locators and default settings for the VS Code version the editor is built on, which it reads from the editor's `product.json` and `package.json`. `--code_version` is ignored, and you get a warning when it names another version. See [Set the VS Code version](#set-the-vs-code-version) for editors that don't record it.
- **Your own setup is left alone.** Settings live in the storage folder as usual. Extensions go to `<storage>/extensions` unless you set `--extensions_dir`, so a test run installs nothing into the editor you work in.
- **Extensions installed by ID come from the editor's gallery.** `install-from-marketplace` and `--install_dependencies` use the gallery named in the editor's `product.json`.

ExTester supports the [three latest VS Code releases](/vscode-extension-tester/getting-started/supported-versions/), and it warns you when an editor is built on an older one. Most page objects still work there, because locators go back to old releases, but parts of the workbench that changed since then may not match.

An editor that ExTester has no profile for also works with `--code_path`, as long as it keeps VS Code's layout (`resources/app/product.json` and `out/cli.js`).

## Set the VS Code version

ExTester takes the VS Code version an editor is built on from `vscodeVersion` in its `product.json`, then from `version` there, then from its `package.json`. Some editors built on VS Code record only their own version, or none at all. Tell ExTester the VS Code version with `--code_base_version`:

```shell
npx extest setup-and-run './out/ui-test/*.test.js' --code_path /opt/my-editor --code_base_version 1.126.0
```

It must be a release version such as `1.126.0`, and it wins over what the editor says. In [extester.config.json](/vscode-extension-tester/guides/test-setup/#config-file-reference) the field is `codeBaseVersion`, and the environment variable is `EXTESTER_CODE_BASE_VERSION`.

The version belongs to the editor it describes. `--code_base_version` applies to the editor wherever it is named: on the CLI, in the config or in the environment. A `codeBaseVersion` in the config applies to the editor of its section, or to one named only by the environment, and is dropped when the CLI names another editor. In an `extends` chain, a file that names another editor (`codePath` or `editor`) drops the base file's `codeBaseVersion` too. `EXTESTER_CODE_BASE_VERSION` applies only to an editor named by `EXTESTER_CODE_PATH` or `EXTESTER_EDITOR`. A base version with no installed editor named at all is ignored with a warning.

The base version picks the locators and default settings ExTester uses. ChromeDriver is matched to the Chromium in the editor's binary when ExTester can read it. Otherwise it is matched to the Chromium of the VS Code release the base version names, so a wrong base version can then pick the wrong ChromeDriver.
