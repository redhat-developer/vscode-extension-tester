---
title: CodeActionMenu
---

## Open the menu

`CodeActionMenu` represents the editor widget shared by Quick Fix, Refactor,
Source Action, and the lightbulb. `TextEditor.openQuickFix()` opens it through
Quick Fix. For the other entry points, wrap the widget element after opening it
with the corresponding VS Code command or UI control.

Place the cursor where a code action is available. Wait for the extension to
finish providing diagnostics if it needs them to offer a fix.

```typescript
import { TextEditor } from 'vscode-extension-tester';

const editor = new TextEditor();
await editor.moveCursor(1, 1);
const menu = await editor.openQuickFix(5000);
```

`openQuickFix()` uses the default Quick Fix shortcut, Ctrl+. on Windows and Linux
or Cmd+. on macOS. It rejects an already focused action menu to avoid accepting
its selection. The timeout must be a positive, finite number of milliseconds.
If no enabled actions appear, the call times out after 5 seconds by default.

## Find and apply an action

```typescript
try {
  const fix = await menu.getItem('Add missing import');
  if (!fix) {
    throw new Error('Expected an import fix');
  }
  await fix.select();
} finally {
  await menu.close();
}
```

`getItem(title)` matches the exact displayed title. If the title is missing from
the rendered rows, it advances keyboard focus through a long list to reveal more
actions. It returns `undefined` when the lookup completes without a match.
If focus leaves the menu during navigation, it throws
`Code action menu lost focus during lookup`. If the list fails to advance after
a navigation key, it times out with `Code action list did not advance`.
Lookup can change focus.
Use `isFocused()` to check which action has focus. If scrolling hides the focused
row, lookup resumes by moving keyboard focus within the menu.

`isFocused()`, `click()` and `select()` reject stale or reused rows. Use `click()`
for a direct click or `select()` to also wait for the popup to close. Wait separately for the expected change to the
document or any follow-up prompt. Use `close()` to dismiss the popup without
selecting anything. Calling it again after the popup closes is safe.

## Inspect the rendered actions

```typescript
const items = await menu.getItems();
const titles = items.map((item) => item.getLabel());
```

`getItems()` returns enabled actions currently rendered by VS Code. It skips
headings and disabled entries. VS Code can reuse rows when scrolling, so look
up an item again after navigating the list.
