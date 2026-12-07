---
title: TitleBar
---

![titleBar](../../../../assets/title-bar.png)

Page object for the title bar. Requires the custom title bar (`window.titleBarStyle: custom`), which ExTester sets by default (along with `window.menuStyle: custom` on VS Code 1.101+), so it works out of the box unless you override the framework's default settings. Native title bar is not supported.

## Lookup

```typescript
import { TitleBar } from 'vscode-extension-tester';
...
const titleBar = new TitleBar();
```

## Item Retrieval

```typescript
// find if an item with title exists
const exists = await titleBar.hasItem("File");
// get a handle for an item
const item = await titleBar.getItem("File");
// get all items
const items = await titleBar.getItems();
```

When the window is too narrow for the whole menu bar, VS Code moves the menus that do not fit into a **More** (`...`) menu. `hasItem`, `getItem`, `getItems` and `select` still find those menus by name: selecting one opens the More menu and then the menu of that name, so `titleBar.select('Help', 'Show All Commands')` works at any window width. The More button itself is not returned as an item.

## Get Displayed Title

```typescript
const title = await titleBar.getTitle();
```

## Get Window Controls Handle

```typescript
const controls = titleBar.getWindowControls();
```
