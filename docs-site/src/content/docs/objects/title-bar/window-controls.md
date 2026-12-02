---
title: WindowControls
---

![window controls](../../../../assets/window-controls.png)

Controls to the whole window. Use at your own risk.

VS Code draws these buttons in the page only on Windows and Linux, and only with `"window.controlsStyle": "custom"`, which ExTester sets by default. On macOS the window controls are native and cannot be used from a test. To resize, maximize or restore the window on every platform, use [`VSBrowser`'s window size methods](/vscode-extension-tester/guides/window-size/).

## Lookup

```typescript
import { TitleBar } from 'vscode-extension-tester';
...
const controls = new TitleBar().getWindowControls();
```

## Manipulate Window

```typescript
// minimize
await controls.minimize();
// maximize: true when the maximize button was pressed
await controls.maximize();
// restore: true when the restore button was pressed
await controls.restore();
// whether the OS has the window maximized (the restore button is shown)
await controls.isMaximized();
// close... if you dare
await controls.close();
```

`controls.isMaximized()` tells whether the OS has the window maximized. `VSBrowser.instance.isMaximized()` tells whether the window fills the screen's work area. The two differ when `VSBrowser.instance.maximize()` had to resize the window instead of maximizing it (macOS, Xvfb without a window manager, a hidden window): the window then fills the screen, but the OS does not count it as maximized.
