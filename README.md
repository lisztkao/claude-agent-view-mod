# Agent View — a Claude Code mod

A pane that lists every Claude Code session on this machine, grouped by what it needs from you:

| Group | When |
|---|---|
| ● 執行中 (running) | `busy`, or `idle` while a shell it started is still running in the background (shown as 「背景處理中」) |
| ◆ 等你回覆 (waiting for you) | `waiting` — a permission prompt, a question, a dialog |
| ✓ 已完成 (done) | `idle`, or a background session that finished |

- Refreshes every 5 seconds from `claude agents --json --all`.
- A toast pops up when another session starts waiting on you.
- In the Claude desktop app (Windows), click a session's name (marked `↗`) to switch to it.
- Minimized to a widget, it shows just the three counts.
- `/agent-view` reopens the pane.
- `/agent-view-app` (or right-click → 開啟 Agent View 浮動視窗) opens the floating app in `app/`.

## Install

At the prompt of a terminal session:

```
/plugin install agent-view --marketplace lisztkao/claude-agent-view-mod
```

Answer `y` to add the marketplace, then pick a scope (user scope loads it in every session).

From a shell:

```
claude plugin install agent-view --marketplace lisztkao/claude-agent-view-mod
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `lisztkao/claude-agent-view-mod`, then **Add plugin**.

## How it works

- **Session list:** `claude agents --json --all`, which lists interactive and background sessions with `busy` / `waiting` / `idle`.
- **Background work:** an `idle` session whose process still has a shell child (`bash`, `powershell`, `cmd`, …) counts as running. On Windows this reads `Win32_Process`; elsewhere `ps`.
- **Switching sessions (desktop app, Windows):** the app keeps a `local_*.json` per session under `%LOCALAPPDATA%\Claude-Data\…\claude-code-sessions\`, naming the CLI session id beside the app's own id. The mod maps one to the other and opens `claude://claude.ai/epitaxy/<id>` through the OS URL handler.

Limits: sessions started outside the desktop app cannot be switched to from the pane; a long-lived shell (a log watcher) keeps a session in "running" until it ends.

## Load from a local folder (no install)

To run the mod straight from a clone (handy while editing it), add both variables to the `env` block of `~/.claude/settings.json`:

```json
{
  "env": {
    "CLAUDE_CODE_PLUGIN_DIRS": "C:\\path\\to\\claude-agent-view-mod",
    "CLAUDE_CODE_PLUGIN_DIR_WATCH": "1"
  }
}
```

- `CLAUDE_CODE_PLUGIN_DIRS` loads the folder in every session, including the ones the desktop app starts. Separate several folders with `;` on Windows, `:` elsewhere.
- `CLAUDE_CODE_PLUGIN_DIR_WATCH=1` makes desktop-app sessions reload the mod when its files change; without it only terminal sessions do.

Only sessions whose Claude Code process starts after the change pick it up. Restarting the desktop app does not restart the processes of sessions already open, so open a new session to see the pane.

## Floating app (`app/`)

`app/index.html` is the same board as a stand-alone Windows app that floats over everything and does not depend on which session is open:

- Frameless window, always on top (toggle with ⊤), placed top right on first open.
- Global hotkey to show / hide, picked in the footer or the tray menu: `Alt+Shift+A` by default, also `Alt+Shift+S`, `Alt+Shift+F12`, `Ctrl+Shift+Space`, `Ctrl+Shift+F12`. The `Ctrl+Shift` ones make the Claude desktop app badge its sessions with numbers while held, so `Alt+Shift` comes first.
- Follows the Claude app (on by default, tray item 只在使用 Claude 時顯示): shown while Claude or the board itself is in front, put away when you switch to another program or minimize Claude, and back as it was when you return. A small PowerShell loop reports the foreground window's process every 0.3 s.
- System tray icon with show, hide, always-on-top, follow-Claude, hotkey and refresh.
- A Windows notification when a session starts waiting for you; click a session to switch to it.

It is a Claude artifact that uses the `desktop` capability, so it runs only once installed from the Claude desktop app:

1. Ask Claude (desktop app, Code tab) to publish `app/index.html` as an artifact and declare `capabilities: {"desktop": {}}` on it.
2. Open the artifact in the desktop app's own Artifacts pane (not a browser or a pop-out window) and press **Install as app**.
3. Open Agent View from the Start menu, press **啟用 Agent View** and allow the permissions it asks for (run local commands, floating window, shortcuts, tray icon, notifications).

Keep it running by hiding it (hotkey or –) rather than closing the window: the hotkey and tray icon go away when the window closes.

Forgot the hotkey? With the mod installed too, open the app from any session: right-click in the conversation and pick **開啟 Agent View 浮動視窗**, or type `/agent-view-app`. Both open the Start-menu shortcut the install made (`Claude Apps\Agent View.lnk`), starting the app if it is closed. The tray menu's first item and the app's footer also show the current hotkey.

## Develop

```
claude plugin validate .
claude plugin test .
```

## License

MIT
