---
title: Code Coverage
---

To generate a code coverage report using the [c8](https://github.com/bcoe/c8) tool, include the `-C` (or `--coverage`)
option when running tests via a CLI command
[`extest run-tests`](/vscode-extension-tester/guides/test-setup/#run-tests) or
[`extest setup-and-run`](/vscode-extension-tester/guides/test-setup/#set-up-and-run-tests).

Coverage can also be enabled with `"run": { "coverage": true }` in `extester.config.json` — see [Using a Config File](/vscode-extension-tester/guides/test-setup/#using-a-config-file).

## How coverage is collected

ExTester does not instrument your code. When coverage is enabled, the framework points Node's built-in [`NODE_V8_COVERAGE`](https://nodejs.org/api/cli.html#node_v8_coveragedir) at a temporary directory before VS Code starts, and every Node process launched from there — including the extension host that runs your extension — writes its raw V8 coverage into that directory when it exits. After the browser is closed, c8 converts those files into the report.

A few consequences follow from this:

- **Tests do not have to pass.** Coverage data is written at process exit regardless of the Mocha result, so failing tests still count for the code they ran.
- **Your extension has to activate.** Files that were never loaded do not appear in the report by default (`all: false`). If the report is empty or unexpectedly small, check that the tests trigger one of your `activationEvents`.
- **VS Code runs as an Extension Development Host**, with `--extensionDevelopmentPath` pointing at the directory you invoke `extest` from. The window title gets an `[Extension Development Host]` suffix, and when a VSIX is also installed (`-u`), the development copy takes precedence over it.
- **Source maps are needed** for the report to show your TypeScript sources; without them c8 reports the compiled JavaScript.

## Bundled extensions (webpack, esbuild)

Coverage is measured on the file VS Code loads, which for a bundled extension is the bundle in `main` (for example `dist/extension.js`). ExTester maps it back to your sources through the bundle's source map:

- The `webpack://<name>/./src/...` paths webpack writes into source maps by default (the `yo code` template's `devtool: 'nosources-source-map'` included) are resolved against the folder you run `extest` from, so the report lists `src/extension.ts` and not the bundle.
- A bundle built with `devtool: 'hidden-source-map'` has no `sourceMappingURL` comment; ExTester picks up the `.map` file next to it anyway. A `.map` file an earlier build left behind is not used: when the map has mappings for more lines than the bundle has, or the bundle's comment names another source map, the report shows the bundle instead. This happens, for example, with the `yo code` esbuild template, which writes a source map in development builds only.
- Webpack's own runtime modules (`webpack/bootstrap`, `external "vscode"`) and bundled `node_modules` are left out of the report, because include and exclude are applied to the mapped sources (`excludeAfterRemap: true`).

Two things still need care:

- **Use a devtool that writes a source map** (`source-map`, `nosources-source-map`, `hidden-source-map` and their `cheap-` variants). The `eval` devtools that webpack's `development` mode uses by default run each module through `eval()` with no source map file, so the report cannot be mapped back to your sources; set `devtool` explicitly when you build in `development` mode.
- **`-u` rebuilds the bundle.** Packaging the VSIX runs your `vscode:prepublish` script, which usually rebuilds `dist/` in `production` mode, and VS Code then loads that build. The report is still mapped back to your sources when that build has a source map, but a minified build maps less precisely, so leave out `-u` unless your tests need the installed VSIX.

## Configuration Options

A configuration file can change the default behaviors of the c8 tool. The framework searches for c8 JSON configuration files named `.c8rc`, `.c8rc.json`, `.nycrc`, or `.nycrc.json`, starting from the directory you invoke `extest` from (`process.cwd()`), walking upwards. You can check out what options are supported in the [c8 documentation](https://github.com/bcoe/c8?tab=readme-ov-file#cli-options--configuration).

If no c8 JSON configuration file is provided, the following default
values will be used:

```typescript
const reportOptions: any = {
  reporter: ["text", "html"],
  all: false,
  excludeNodeModules: true,
  include: [],
  exclude: [
    "coverage/**",
    "packages/*/test{,s}/**",
    "**/*.d.ts",
    "test{,s}/**",
    "test{,-*}.{js,cjs,mjs,ts,tsx,jsx}",
    "**/*{.,-}test.{js,cjs,mjs,ts,tsx,jsx}",
    "**/__tests__/**",
    "**/{ava,babel,nyc}.config.{js,cjs,mjs}",
    "**/jest.config.{js,cjs,mjs,ts}",
    "**/{karma,rollup,webpack}.config.js",
    "**/.{eslint,mocha}rc.{js,cjs}",
  ],
  extension: [".js", ".cjs", ".mjs", ".ts", ".tsx", ".jsx"],
  excludeAfterRemap: true,
  skipFull: false,
  tempDirectory: this.targetDir,
  resolve: "",
  omitRelative: true,
  allowExternal: false,
};
```

where `this.targetDir` is a uniquely-named `vsc-coverage-<uuid>` directory created inside the system temp directory (`TMPDIR` on macOS/Linux, `TEMP`/`TMP` on Windows) and coverage reports are saved under `./coverage`, where the `c8` tool stores outputs by default.

## Notes on loading source files when code coverage is enabled

With code coverage enabled, there's no need to build a vsix
file as sources will be loaded directly from your
project directory during testing. By default the framework does not build or install a vsix file when code coverage enabled by the CLI `-C` (or `--coverage`) option.

However, in special situations where you need to load a vsix file in your test, for example, when you need to test the Extensions SideBar for installed extensions, add the `-u` (or `--uninstall_extension`) option.

When `-u` option is specified, the framework will build and install a vsix file prior to executing tests. After completing the test run, the framework uninstall the vsix file.
Keep in mind that even when using the `-u` option, source codes will still be sourced directly from your
project directory with code coverage enabled.

## Coverage of ExTester itself

If you are contributing to ExTester, the framework's own coverage is collected differently, as a byproduct of the Main CI test matrix, and is described in [CONTRIBUTING.md](https://github.com/redhat-developer/vscode-extension-tester/blob/main/CONTRIBUTING.md#coverage).
