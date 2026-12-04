---
title: TerminalView
---

![term](../../../../assets/terminal-view.png)

## Lookup

```typescript
import { BottomBarPanel, TerminalView } from 'vscode-extension-tester';
...
const terminalView = await new BottomBarPanel().openTerminalView();
```

## Terminal Selection

```typescript
// get names of all available terminals
const names = await terminalView.getChannelNames();
// select a terminal from the drop box by name
await terminalView.selectChannel("Git");
```

## Execute Commands

```typescript
// wait up to 10 seconds for the command to finish
await terminalView.executeCommand("git status", 10000);
// wait for the command to finish with no time limit
await terminalView.executeCommand("npm install", 0);
// start a long-running command without waiting for it to finish
await terminalView.executeCommand("npm run watch");
```

The command is typed into the active terminal, the one shown in the panel (select another one with `selectChannel` first). With split terminals it goes to the active split, the same one `getText` and `killTerminal` work on.

- **With a timeout**, `executeCommand` resolves once the command has finished, and throws an error if it is still running when the timeout runs out. `0` means no limit.
- **Without a timeout**, it does not wait for the command to finish, so it works for servers and watchers that never exit.

Completion is detected through VS Code [shell integration](https://code.visualstudio.com/docs/terminal/shell-integration), which marks each prompt with a decoration: the method waits until the prompt the command was typed at is replaced by a new one. This also works for commands that clear the terminal or print more than it can show. Shell integration is on by default for bash, zsh, fish and PowerShell. If it is not active in the terminal (for example a shell it does not support, or `terminal.integrated.shellIntegration.enabled` turned off or `terminal.integrated.shellIntegration.decorationsEnabled` set to `never` in your settings), the method cannot tell when the command finishes and returns right after sending it, even with a timeout.

If the command closes the terminal (for example `exit`), the method returns once the terminal is gone.

The method waits for the current prompt of the terminal to be replaced. If an earlier command is still running when you call it, it resolves when that earlier command finishes. Right after a terminal opens, before shell integration has started, the method may also return without waiting.

## Get Text

Select all text and copy it to a variable. No formatting provided.

- This relies on `terminal.integrated.copyOnSelection: true`, which ExTester applies automatically as part of its default settings on every platform. It is only a concern if you override the framework defaults with your own settings file.

```typescript
const text = await terminalView.getText();
```

## Manage Terminals

Create a new terminal or kill the active one.

```typescript
// create a new terminal instance
await terminalView.newTerminal();
// kill the active terminal instance
await terminalView.killTerminal();
```
