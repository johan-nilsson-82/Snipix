# Snipix

Local-first screenshot and annotation tool built with Tauri 2, React and TypeScript.
Press a shortcut, select a region, annotate, then copy or save. No account, no network, no telemetry.

**Status:** MVP, tested on Windows 11 only. The macOS and Linux code has never been compiled or run.
See [docs/PROGRESS.md](docs/PROGRESS.md) for what has been tested.

## Use

| Action | How |
| --- | --- |
| Capture a region | `Ctrl+Shift+1` (change it in Settings), tray menu, or **Capture region** |
| Cancel | `Esc`, right-click, or the shortcut again |
| Adjust the selection | Arrows move it, `Shift`+arrows move the right/bottom edge, `Alt`+arrows the left/top edge. Add `Ctrl` for 10 pixels |
| Select by keyboard | Arrows, `Space` to start, arrows, `Enter` |
| Magnifier zoom | Scroll wheel or `+` / `-` |
| Finish | `Enter` or double-click to edit, `Ctrl+C` to copy, `Ctrl+S` to save |

In the editor: `V` select, `A` arrow, `L` line, `R` box, `T` text, `N` numbered step, `P` pen,
`H` highlight, `C` crop. `Ctrl+V` pastes an image as a layer, `[` and `]` change layer order,
`Shift` snaps lines to 45° or temporarily switches the aspect lock, `Ctrl`+wheel zooms and
the middle mouse button pans. Closing the window keeps Snipix in the tray; quit from the tray menu.

## Develop

Needs [Bun](https://bun.sh), [Rust](https://rustup.rs) and the
[Tauri system packages](https://tauri.app/start/prerequisites/). On Windows those are the Visual
Studio C++ build tools and WebView2. People who install Snipix need none of the build tools.

```sh
bun install
bun run app         # run with live reload
bun run test
bun run lint
bun run typecheck
cd src-tauri && cargo test && cd ..
bun run package     # installer in src-tauri/target/release/bundle
```

[docs/DECISIONS.md](docs/DECISIONS.md) explains the design. The plan is in
[personal-runbooks](https://github.com/johan-nilsson-82/personal-runbooks/tree/main/screenshot-tool).

No license has been chosen, and the name still needs a conflict review before any public release.
