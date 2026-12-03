---
title: Mocha Configuration
---

Since this framework is using Mocha programmatically, we lose certain ways to configure the test runner. We do however support using mocha configuration files, with roughly the same functionality as described in [mochajs documentation](https://mochajs.org/#configuring-mocha-nodejs).

## Configuration Options

ExTester supports these formats of mocha config files:

- JavaScript (`.js`, `.cjs`, `.mjs`)
- TypeScript (`.ts`, `.cts`, `.mts`), see [TypeScript configuration files](#typescript-configuration-files)
- JSON (`.json`) and JSON with comments (`.jsonc`)
- YAML (`.yml`, `.yaml`)

When using a JavaScript file, export the options object as demonstrated [here](https://github.com/mochajs/mocha/blob/master/example/config/.mocharc.js). A default export (`export default { ... }`) works too. `.mjs` files need Node.js 22.12 or newer, which can `require()` ES modules.

You can check out what options are supported in the [Mocha API documentation](https://mochajs.org/api/mocha). Invalid option keys are ignored by Mocha. A config file passed explicitly with `-m` that cannot be parsed, or has an unsupported extension, fails the run with an error; an auto-discovered `.mocharc.*` file that cannot be parsed is skipped with a warning.

## Loading your Config File

By default, the framework is going to scan the root of your project for files named `.mocharc` with one of the supported extensions (as does Mocha). If multiple files are present, the first one in this order is used: `.mocharc.cjs`, `.mocharc.js`, `.mocharc.mjs`, `.mocharc.cts`, `.mocharc.ts`, `.mocharc.mts`, `.mocharc.yaml`, `.mocharc.yml`, `.mocharc.jsonc`, `.mocharc.json`. The names Mocha itself supports keep Mocha's order, so the Mocha CLI and ExTester pick the same file. JavaScript comes before TypeScript, so a `.mocharc.js` compiled from a `.mocharc.ts` is the one that runs.

> **Note:** a `.mocharc.*` file that you keep for unit tests run with the Mocha CLI is picked up by ExTester too when you don't pass `-m`. Pass `-m` (or set `run.mochaConfig`) to use a different file for your UI tests.

Alternatively, you may use the `-m` flag with the command that runs your tests to specify a different path to your config file. For example

```sh
extest setup-and-run <test-files> -m <path/to/my/config.js>
```

The mocha config path can also be set via `run.mochaConfig` in `extester.config.json` — see [Using a Config File](/vscode-extension-tester/guides/test-setup/#using-a-config-file). Note that paths inside a config file resolve relative to the config file's directory, not the current working directory.

## TypeScript Configuration Files

To have your configuration type-checked, write it in TypeScript using the `MochaOptions` interface and name it `.mocharc.ts` (or pass it with `-m`). ExTester compiles it on the fly with [tsx](https://tsx.is), the same optional dependency it uses for [TypeScript tests](/vscode-extension-tester/guides/typescript-tests/), so install it in the package with your tests:

```sh
npm install --save-dev tsx
```

If a require hook for `.ts` files is already installed (for example `NODE_OPTIONS="--require ts-node/register"`), ExTester uses it for a `.mocharc.ts` and `tsx` is not needed. Such hooks don't handle `.cts` and `.mts`, so those always need `tsx`.

The loader stays registered for the whole run, so `globalSetup` and `globalTeardown` fixtures defined in a TypeScript config can load other TypeScript files.

An example `.mocharc.ts` file might look like this:

```typescript
import { MochaOptions } from "vscode-extension-tester";

const options: MochaOptions = {
  reporter: "spec",
  slow: 75,
  timeout: 2000,
  ui: "bdd",
};

export default options;
```

Both `export default options` and `export = options` work. You can still compile the file yourself and point `-m` to the compiled `.js` file instead.

## ENV variables for Mocha options

We are supporting only `MOCHA_GREP` and `MOCHA_INVERT` variables at the moment. It allows simpler overriding that options without need of modifying the Mocha config files.

```shell
# Run the test case whose name is "ExtensionsView"
MOCHA_GREP="ExtensionsView" npm run test

# Run the test cases whose name is NOT "ExtensionsView"
MOCHA_GREP="ExtensionsView" MOCHA_INVERT=true npm run test
```
