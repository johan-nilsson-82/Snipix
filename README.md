# Snipix

Local-first screenshot and annotation tool built with Tauri 2, React and TypeScript.
Press a shortcut, then click a window or a part of it, or drag over any region: it is copied to the clipboard, saved at once under a name like `image12 2026-12-28 22.30.05.png` and opens in the editor. No account, no network, no telemetry.

**Status:** MVP, tested on Windows 11. The macOS version works on one Mac, and the Linux version has never been run.
See [docs/PROGRESS.md](docs/PROGRESS.md) for what has been tested.

## Install

Download the file for your system from [Releases](https://github.com/johan-nilsson-82/Snipix/releases). The files are not
signed by a known publisher, so Windows and macOS warn about them the first time.

- **Windows:** run the `.exe`. If Windows shows a blue warning, choose **More info** and then **Run anyway**.
- **macOS:** open the `.dmg` and drag Snipix to Applications. Open Snipix once and close the warning. Then go to
  **System Settings > Privacy & Security**, scroll down and choose **Open Anyway**. macOS also asks for permission to
  record the screen, which Snipix needs to take pictures.
- **Linux:** install the `.deb`, or make the `.AppImage` executable and run it.

## Use

| Action | How |
| --- | --- |
| Start a capture | `Ctrl+Shift+S` (change it in Settings), tray menu, or **Capture** |
| Capture a window or a part of it | Point at it and click. Scroll up (or `Page Up`) for a larger part up to the whole window, down for a smaller one. The box by the pointer names the program the window belongs to, which also tells where a pop-up comes from. Windows only |
| Capture any region | Drag over it |
| Cancel | `Esc`, right-click, or the shortcut again |
| Place the pointer exactly | Arrows move it one pixel, also while dragging |
| Adjust before saving | Turn on **Adjust the selection before saving** in Settings. Arrows move it, `Shift`+arrows move the right/bottom edge, `Alt`+arrows the left/top edge. Add `Ctrl` for 10 pixels |
| Select by keyboard | Arrows, `Space` to start, arrows, `Enter` |
| Magnifier zoom | `+` / `-` or `Ctrl`+wheel |
| Whole display | `Ctrl+A` |
| Take the same area as last time | `Ctrl+Shift+E` (change it in Settings), **Same area** or the tray menu. A box in the shape of a slide opens where you last used it. Drag it to move it, a corner to resize it, then press `Enter` or **Save**. Choose PowerPoint (16:9), 4:3 or any shape on the bar |
| Save the whole screen in a game | `Ctrl+Shift+F12` (change it in Settings). Nothing opens and the game keeps running; a sound tells you that it is saved, or another sound that it failed. The picture is in the gallery afterwards |
| Record a video | `Ctrl+Shift+R` (change it in Settings), **Record** or the tray menu, then choose a window, a part or a region. Windows only |
| Stop recording | **Stop** on the small bar, either shortcut, or the tray menu |
| Save changes | `Ctrl+S` updates the same file, `Ctrl+Alt+S` saves as a new one |

Text has a font, bold, italic and underline. **Bubble** puts it in a cartoon or square speech bubble;
drag the handle at the tip to point the tail. Its outline has the color of the text unless you choose
another one. With **Shadow** on, **Copy** adds a soft shadow around the
picture; saved files stay without it.

The highlighter is a freehand marker (hold Shift for a straight line) or a box; choose under **Style**.

**Hide** pixelates, blurs or blacks out a part of the picture, including annotations beneath it. Use
**Black out** for passwords and numbers: pixelated or blurred text can sometimes be guessed. A capture is
saved right away, so its file still shows everything until you save again.

**Copy text** reads the text you drag over, puts it on the clipboard and saves it in the gallery as
`text1`, `text2`… with the date and time. Tables open as a sheet with columns that you can correct, and paste into Excel
as cells. Other text keeps its paragraphs and indents. Check numbers: a sign can be read wrong or missed. Choose the language at the top;
more can be added in the Windows language settings. Windows only.

Arrows can have a different head at each end; choose them under **Start** and **End** at the top.

Click a number to select it, drag a corner to resize it, or right-click it to type another number.
**Number size** and **Number color** at the top change only the digits. **Style** gives the marker a soft shadow, a white
ring, a raised look, or keeps it flat. Right-clicking works on every annotation.

The strip at the bottom shows saved screenshots, newest first; click one to open it,
or drag it onto the open picture to insert it as a layer. **All** (or `G`) opens a gallery of every
saved picture by the day it was taken. `Ctrl`+wheel or the buttons at the top show months or years instead; click a
month or year to go into it. The red trash can on a picture, also in the strip, moves it to the Recycle Bin (Trash on a Mac). While you hold
`Shift` it is a ✕, which deletes the file for good. For several, tick them
(`Shift` for a range, `Ctrl+A` for all) and press **Delete**. Rename a picture with the pencil on it, a right-click or `F2`; the
file itself gets that name. The folder button shows the file in its folder. Whatever you insert or draw outside the
picture enlarges it, and the empty area is transparent.
Annotations become part of the picture when saved, so a reopened file cannot undo them.

Videos are saved next to the screenshots as `video1`, `video2`… with the date and time, 30 pictures a second, without sound.
The red frame and the bar are not in the video. A recording covers a fixed area of the screen: it does
not follow a window that is moved, and it shows whatever covers that area.

Screenshots go to `Pictures\Snipix`; change the folder in Settings.

Press `?` or `F1`, or the question mark at the top, for a list of all shortcuts.

In the editor: `V` select, `A` arrow, `L` line, `R` box, `T` text, `N` numbered step, `P` pen,
`H` highlight, `B` hide, `C` crop, `X` copy text. `Ctrl+V` pastes an image as a layer, `[` and `]` change layer order,
`Shift` snaps lines to 45° or temporarily switches the aspect lock, `Ctrl`+wheel zooms and
the middle mouse button pans. Snipix starts in the tray when you sign in, so the shortcut works in any
program (turn this off in Settings). Closing the window keeps it running with only its icon in the
tray (the menu bar on a Mac, without a Dock icon); quit from the tray menu.
A setting also keeps the open window out of the taskbar or the Dock; click the tray icon to bring it to the front.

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

## Release

1. Set the same version in `package.json` and `src-tauri/Cargo.toml`, and commit.
2. `git tag v0.1.0 && git push origin main v0.1.0`, with that version.
3. GitHub builds for Windows, macOS and Linux and makes a draft release with the files and their
   checksums. Check it under **Releases** and publish it.

**Actions > Release > Run workflow** builds the same files without making a release. Ordinary pushes only run the
checks, on Windows and Linux, because macOS runners use up the allowance of a private repository fastest.

Licensed under [Apache 2.0](LICENSE). The name still needs a conflict review before any public release.
