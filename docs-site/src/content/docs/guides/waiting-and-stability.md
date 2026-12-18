---
title: Waiting and Test Stability
description: Wait for VS Code UI conditions instead of sleeping, with the WaitHelper, element waits, retries and the error classes ExTester ships.
---

VS Code renders its UI asynchronously: views load their content after they open, lists fill in batches, editors and webviews animate into place, and hovers can cover the element you want to click. A test that reads the UI before it settles fails now and then, and a test that sleeps for a fixed time is slow and still fails on a slower machine. Wait for a condition instead.

ExTester ships the helpers it uses in its own page objects and tests. All of them are exported from `vscode-extension-tester`.

| Helper | Use it to |
| --- | --- |
| [`WaitHelper`](#waithelper) | wait for any condition, element state, text, count or layout, and retry flaky actions |
| [`element.wait()` and `element.waitForStable()`](#waiting-on-a-page-object) | wait until a page object is visible or has stopped moving |
| [`withRecovery()` and the `safe*` methods](#recovering-from-stale-elements) | relocate a page object that VS Code re-rendered and try again |
| [`VSBrowser.instance.waitForWorkbench()`](#waiting-for-the-workbench) | wait until the workbench is loaded, for example after opening a folder |
| [`waitForAttributeValue()`](#selenium-conditions) | build a condition for Selenium's `driver.wait()` |
| [`ExTesterError` and its subclasses](#errors-from-page-objects) | tell why a page object failed |

## WaitHelper

`WaitHelper` polls a condition until it holds or a timeout passes. It retries when the condition throws an error that only means the UI is not ready yet (`StaleElementReferenceError`, `NoSuchElementError` or a Selenium `TimeoutError`) and fails at once on any other error. When the timeout passes, it throws an `Error` with your message and the last of those errors.

Create one for the test's driver:

```typescript
import { VSBrowser, WaitHelper } from "vscode-extension-tester";

const wait = new WaitHelper(VSBrowser.instance.driver);
// or with other defaults for every wait: 10 s timeout, poll every 200 ms
const slowWait = new WaitHelper(VSBrowser.instance.driver, 10_000, 200);
```

`createWaitHelper(driver, defaultTimeout?)` does the same. Without arguments, a wait gives up after 5 seconds and checks every 100 milliseconds.

:::note
Create the helper after VS Code has started, for example in a `before` hook, not at the top of a test file. If a test replaces the driver session, create a new helper.
:::

### Options

Each method takes an options object as its last argument, which overrides the defaults for that call:

```typescript
await wait.forCondition(async () => (await view.getContent()) !== undefined, {
  timeout: 15_000, // ms before giving up
  pollInterval: 250, // ms between checks
  message: "My view did not load", // error message on timeout
});
```

`forStable()` and `forCountStable()` also take `stableChecks` (how many checks in a row must see the same value, default 3) and `stabilityInterval` (ms between those checks, default 100).

### Waiting for a condition

`forCondition(condition, options?)` returns the first truthy value of `condition`, so it can find something and wait for it in one call:

```typescript
import { SideBarView } from "vscode-extension-tester";

const item = await wait.forCondition(async () => {
  const section = await new SideBarView().getContent().getSection("My Tree");
  return await section.findItem("Loaded item");
}, { timeout: 10_000, message: "Tree item did not load" });
```

`forAnyCondition(conditions, options?)` waits until one of several conditions holds and returns the index of the first one that did, for example to tell a success notification from an error dialog.

### Waiting for an element

| Method | Waits until |
| --- | --- |
| `forVisible(element)` / `forNotVisible(element)` | the element is displayed / hidden |
| `forEnabled(element)` | the element is enabled |
| `forClickable(element)` | the element is displayed and enabled |
| `forElementLocated(parent, locator)` | at least one element matches `locator` under `parent` (an element or the driver); returns the first |
| `forElementCount(parent, locator, count)` | exactly `count` elements match; returns them |
| `forNoElement(parent, locator)` | no element matches |
| `forElementRemoved(element)` | the element is gone from the DOM |

```typescript
import { By, VSBrowser } from "vscode-extension-tester";

// wait until no progress bar is running
await wait.forNoElement(VSBrowser.instance.driver, By.css(".monaco-progress-container.active"));
```

### Waiting for text and attributes

| Method | Waits until |
| --- | --- |
| `forTextPresent(element, text)` | the element's text contains `text` |
| `forTextContent(element, expected)` | the element's text equals `expected`, or matches it when it is a `RegExp` |
| `forAttributeValue(element, name, value)` | the attribute equals `value` |
| `forAttributeContains(element, name, value)` | the attribute contains `value` |
| `forClass(element, className)` / `forNoClass(element, className)` | the element has / no longer has the CSS class |

```typescript
import { StatusBar } from "vscode-extension-tester";

const statusItem = await new StatusBar().getItem("My Extension");
await wait.forTextContent(statusItem!, /Ready/);
```

### Waiting for the UI to settle

`forStable(element)` waits until the element's position and size stop changing, for example after a widget slides in. An element that is removed while it waits counts as settled.

`forCountStable(getCount)` waits until a number stops changing and returns it, for example the number of items in a list that loads in batches:

```typescript
const content = new SideBarView().getContent();
const count = await wait.forCountStable(async () => (await content.getSections()).length);
```

### Retrying an action

`withRetry(fn, options?)` runs `fn` again when it throws a `StaleElementReferenceError` or an `ElementNotInteractableError`, by default up to 3 more times, 500 ms apart. Its options are `maxRetries`, `retryDelay`, `backoffMultiplier` (for example `2` doubles the delay after each attempt) and `isRetryable(error)` to choose which errors to retry:

```typescript
const label = await wait.withRetry(() => item.getLabel(), {
  maxRetries: 5,
  retryDelay: 200,
  backoffMultiplier: 2,
});
```

### Hovers and intercepted clicks

A WebDriver session has no real mouse: the pointer stays where the last action left it, and a VS Code hover that opens there stays open and can cover the next element a test clicks. Page object clicks already recover from this. For your own elements:

- `parkPointer()` moves the pointer to an empty spot in the title bar, which closes an open hover.
- `clickThroughInterception(element)` clicks the element and, when another element intercepts the click, parks the pointer and tries again. After 3 attempts it falls back to a JavaScript click and logs a warning. It never clicks through a modal dialog.

`sleep(ms)` is there too, for the rare case where no condition can be checked. Prefer a condition.

## Waiting on a page object

Every page object extends `AbstractElement`, which has two waits that return the page object itself, so they chain:

```typescript
const input = await InputBox.create();
await input.wait(); // until it is visible, 5 s by default
await input.waitForStable(3_000); // until it stops moving, 2 s by default
```

Many page object methods take a timeout of their own, such as `InputBox.create(timeout)` and `ViewSection.expand(timeout)`. See the page of each [page object](/vscode-extension-tester/objects/).

## Recovering from stale elements

VS Code often replaces a part of the DOM, for example when a tree refreshes or an editor reloads. A page object that still points at the old element then throws `StaleElementReferenceError`. A page object that was found with a locator can find itself again:

- `withRecovery(fn, maxRetries = 1)` runs `fn` with the page object and, when it throws a stale or not-interactable error, finds the element again and runs `fn` with the new one.
- `safeClick()`, `safeSendKeys(...keys)`, `safeGetText()` and `safeGetAttribute(name)` are `click()`, `sendKeys()`, `getText()` and `getAttribute()` with that recovery.
- `canAutoRecover()` tells whether the page object can be found again.

```typescript
const text = await editor.withRecovery(async (self) => await self.getText());
await button.safeClick();
```

When recovery fails, the error is an [`ElementRecoveryError`](#errors-from-page-objects).

## Waiting for the workbench

`VSBrowser.instance.waitForWorkbench(timeout = 30_000, waitForFn?)` waits until the VS Code workbench is shown and has stayed shown for half a second, so a test does not grab elements of a window that is about to reload. ExTester calls it after VS Code starts and after `openResources()` and `reloadWindow()`. Call it yourself after anything else that reloads the window, such as a command of your extension. `waitForFn` runs after the workbench is back, for example to wait until your extension's view is there:

```typescript
await new Workbench().executeCommand("myExtension.switchProfile");
await VSBrowser.instance.waitForWorkbench(30_000, async () => {
  await wait.forElementLocated(VSBrowser.instance.driver, By.id("my-view"));
});
```

`openResources()` and `reloadWindow()` take the same kind of callback. See [Opening Files and Folders](/vscode-extension-tester/getting-started/opening-files-and-folders/).

## Selenium conditions

ExTester exports all of `selenium-webdriver`, so `driver.wait()` with Selenium's `until` conditions works as usual:

```typescript
import { By, until, VSBrowser } from "vscode-extension-tester";

const driver = VSBrowser.instance.driver;
const el = await driver.wait(until.elementLocated(By.css(".my-view")), 5_000);
```

`waitForAttributeValue(element, attribute, value)` adds a condition that holds when the attribute has the value:

```typescript
import { waitForAttributeValue } from "vscode-extension-tester";

await driver.wait(waitForAttributeValue(header, "aria-expanded", "true"), 5_000);
```

## Errors from page objects

When `withRecovery()` or a `safe*` method gives up, it throws an `ExTesterError` subclass instead of the raw Selenium error. Each has a `context` with the page object (`component`), the `action`, the VS Code version, the `locator` and the original error (`cause`), and `toDetailedString()` prints all of it:

| Class | Thrown for |
| --- | --- |
| `ElementNotFoundError` | `NoSuchElementError` |
| `ElementNotVisibleError` | `ElementNotVisibleError` |
| `ElementNotInteractableError` | `ElementNotInteractableError`, `ElementClickInterceptedError` |
| `StaleElementError` | `StaleElementReferenceError` (its `name` stays `StaleElementReferenceError`) |
| `ElementRecoveryError` | a page object that could not be found again |
| `TimeoutError` | a Selenium `TimeoutError`; has `timeoutMs` |
| `LocatorError`, `PlatformNotSupportedError`, `VersionNotSupportedError` | a missing locator, or a feature that this OS or VS Code version lacks |

```typescript
import { ExTesterError } from "vscode-extension-tester";

try {
  await item.safeClick();
} catch (e) {
  if (e instanceof ExTesterError) {
    console.error(e.toDetailedString());
  }
  throw e;
}
```

`wrapError(error, context)` turns a Selenium error into the matching class, which is useful in [custom page objects](/vscode-extension-tester/guides/custom-page-objects/). A failed test also gets a [failure report](/vscode-extension-tester/guides/failure-reports/) with the page object, locator and DOM around the failure.

## Timeout constants

`TimeoutConstants` lists suggested timeouts for common VS Code operations, in milliseconds, such as `QUICK_OPEN` (10,000), `CONTENT_ASSIST` (10,000), `EDITOR_LOAD` (5,000), `NOTIFICATION` (2,000) and `EXTENSION_INSTALL` (300,000). Use them in your own waits to keep timeouts consistent across a test suite:

```typescript
import { TimeoutConstants } from "vscode-extension-tester";

await wait.forVisible(widget, { timeout: TimeoutConstants.CONTENT_ASSIST });
```

The built-in page objects keep their own defaults, so changing a value in `TimeoutConstants` does not change how long they wait.

## Tips for stable tests

- Wait for the state the test checks, not for time. A `forCondition()` that ends as soon as the UI is ready is faster than a sleep and does not fail on a slow CI machine.
- Find elements again after an action that re-renders them, or use `withRecovery()`.
- Give waits a `message`. "My view did not load" in a CI log says more than "Condition not met within 5000ms".
- Raise the Mocha timeout of a test that waits a long time, for example `this.timeout(60_000)`, so the wait fails before the test does.
- Use Mocha's `retries` only for failures that do not come from your extension, and look at the [failure reports](/vscode-extension-tester/guides/failure-reports/) of a test that needed them.
