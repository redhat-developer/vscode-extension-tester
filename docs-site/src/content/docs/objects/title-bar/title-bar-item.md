---
title: TitleBarItem
---

![titleBarItem](../../../../assets/title-bar-item.png)

## Lookup

```typescript
import { TitleBar } from "vscode-extension-tester";

// get an item from the title bar
const item = await new TitleBar().getItem("File");
```

## Select the Item

```typescript
const contextMenu = await item.select();
```

## Menus in the More Menu

In a narrow window, menus that do not fit the title bar are shown in the **More** (`...`) menu. For such an item, `select()` opens the More menu and then the item's submenu, and returns that submenu. If the menu fits the title bar again by the time you call `select()` (for example, the window was resized), it opens the menu from the title bar instead.

```typescript
// true when the menu is reached through the More menu
const overflowed = item.isOverflowed();
```

The rest of the functionality is exactly the same as other menu items, like [ContextMenuItem](/vscode-extension-tester/objects/menu/context-menu-item/).
